// Shared Blockchain IQ x402 payment core (Solana rail).
//
// Builds a fetch wrapper that pays Blockchain IQ's x402 v2 "exact" charges in
// USDC on Solana, with a hard per-call price cap. The payer key comes only
// from the environment — never put a real key in this repository.
//
// Env vars:
//   SOLANA_KEYPAIR_PATH  path to a Solana keypair JSON file (array of 64 bytes)
//   SOLANA_SECRET_KEY    alternatively: the 64-byte secret as a JSON array
//                        string, base64, or base58
//   BIQ_MAX_PRICE_USD    optional per-call cap override (default 0.05)

import { readFileSync } from 'node:fs';
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from '@x402/fetch';
import { registerExactSvmScheme } from '@x402/svm/exact/client';
import { createKeyPairSignerFromBytes } from '@solana/kit';

// If the environment routes traffic through an HTTP(S) proxy (some sandboxes
// and corporate networks require one, and direct egress can stall), honour
// the standard proxy env vars for fetch. Uses the optional `undici` package
// (EnvHttpProxyAgent also respects NO_PROXY, so localhost stays direct);
// without it — or without proxy env vars — fetch connects directly.
if (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy) {
  try {
    const { EnvHttpProxyAgent, setGlobalDispatcher } = await import('undici');
    // Short idle keep-alive: on slow proxied networks an idle tunnel can be
    // dropped by the proxy while a payment payload is being created, and
    // reusing the dead socket then fails the paid retry. Discarding pooled
    // sockets after a few idle seconds makes the retry open a fresh tunnel.
    setGlobalDispatcher(new EnvHttpProxyAgent({ keepAliveTimeout: 10_000, keepAliveMaxTimeout: 30_000, headersTimeout: 900_000, bodyTimeout: 900_000 }));
  } catch {
    // undici not installed: continue with direct connections.
  }
}

export const BIQ_BASE = 'https://www.blockchainiq.co/api/x402/v1';
export const USDC_DECIMALS = 6;
export const SOLANA_NETWORK = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const DEFAULT_MAX_ATOMIC = 50_000n; // $0.05 — every endpoint we use costs <= $0.03

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Decode(text) {
  let value = 0n;
  for (const ch of text.trim()) {
    const digit = BASE58_ALPHABET.indexOf(ch);
    if (digit < 0) throw new Error(`Invalid base58 character: ${ch}`);
    value = value * 58n + BigInt(digit);
  }
  let hex = value.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const body = value === 0n ? new Uint8Array(0) : Uint8Array.from(Buffer.from(hex, 'hex'));
  let leading = 0;
  while (leading < text.length && text[leading] === '1') leading++;
  const out = new Uint8Array(leading + body.length);
  out.set(body, leading);
  return out;
}

export function parseSecretKeyBytes(raw) {
  const text = String(raw).trim();
  if (text.startsWith('[')) return Uint8Array.from(JSON.parse(text));
  if (/^[A-Za-z0-9+/=]+$/.test(text) && text.length % 4 === 0) {
    const bytes = Uint8Array.from(Buffer.from(text, 'base64'));
    if (bytes.length === 64 || bytes.length === 32) return bytes;
  }
  return base58Decode(text);
}

export async function loadSolanaSigner(env = process.env) {
  let bytes;
  if (env.SOLANA_KEYPAIR_PATH) {
    bytes = parseSecretKeyBytes(readFileSync(env.SOLANA_KEYPAIR_PATH, 'utf8'));
  } else if (env.SOLANA_SECRET_KEY) {
    bytes = parseSecretKeyBytes(env.SOLANA_SECRET_KEY);
  } else {
    throw new Error(
      'No payer wallet configured. Set SOLANA_KEYPAIR_PATH (path to a Solana keypair JSON file) ' +
        'or SOLANA_SECRET_KEY in your .env — see .env.example. Never commit a real key.',
    );
  }
  if (bytes.length !== 64 && bytes.length !== 32) {
    throw new Error(`Unexpected secret key length ${bytes.length}; expected 64 (full keypair) or 32 (seed) bytes.`);
  }
  return createKeyPairSignerFromBytes(bytes);
}

// Pure price-cap check, exported for unit tests. Throws when the server asks
// for more than the cap, a non-USDC asset we do not hold, or a foreign network.
export function assertWithinCap(requirements, maxAtomic = DEFAULT_MAX_ATOMIC) {
  const amount = BigInt(requirements.amount);
  if (amount > maxAtomic) {
    throw new Error(
      `Price guard: server asked for ${formatUsdc(amount)} USDC, above the per-call cap of ${formatUsdc(maxAtomic)} USDC. Refusing to pay.`,
    );
  }
  if (!String(requirements.network).startsWith('solana:')) {
    throw new Error(`Price guard: unexpected network ${requirements.network}; this client only pays on Solana.`);
  }
  if (requirements.asset !== SOLANA_USDC) {
    throw new Error(`Price guard: unexpected asset ${requirements.asset}; this client only pays Solana USDC (${SOLANA_USDC}).`);
  }
  return amount;
}

export function maxAtomicFromEnv(env = process.env) {
  const usd = Number(env.BIQ_MAX_PRICE_USD);
  if (!usd || Number.isNaN(usd) || usd <= 0) return DEFAULT_MAX_ATOMIC;
  return BigInt(Math.round(usd * 1_000_000));
}

export function formatUsdc(atomic) {
  const value = BigInt(atomic);
  const whole = value / 1_000_000n;
  const frac = (value % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

// Creates { payFetch, lastPayment } — payFetch behaves like fetch but settles
// 402 challenges automatically; lastPayment() returns details of the most
// recent settled payment ({ amountAtomic, network, transaction, payer }).
export function createPaidFetch({ signer, maxAtomic = DEFAULT_MAX_ATOMIC, client: injectedClient } = {}) {
  let client = injectedClient;
  if (!client) {
    if (!signer) throw new Error('createPaidFetch requires a signer (see loadSolanaSigner).');
    client = new x402Client();
    registerExactSvmScheme(client, { signer });
  }
  // Second, library-level guardrail aligned with the hook below: only the
  // Solana USDC mint, never more than the cap in a single payment.
  client.setSpendControls({
    allowedAssets: [{ network: SOLANA_NETWORK, asset: SOLANA_USDC, maxAmountPerPayment: maxAtomic.toString() }],
  });

  let pending = null;
  let settled = null;
  client.onBeforePaymentCreation(async ({ selectedRequirements }) => {
    try {
      const amount = assertWithinCap(selectedRequirements, maxAtomic);
      pending = { amountAtomic: amount.toString(), network: selectedRequirements.network };
    } catch (err) {
      return { abort: true, reason: err.message };
    }
  });

  const payFetch = wrapFetchWithPayment(fetch, client);

  async function paidFetch(url, init) {
    pending = null;
    settled = null;
    const res = await payFetch(url, init);
    const header = res.headers.get('payment-response');
    if (header) {
      try {
        const receipt = decodePaymentResponseHeader(header);
        settled = {
          ...(pending ?? {}),
          transaction: receipt.transaction,
          network: receipt.network,
          payer: receipt.payer,
          success: receipt.success,
        };
      } catch {
        settled = pending;
      }
    }
    return res;
  }

  return { fetch: paidFetch, lastPayment: () => settled };
}

// Pre-warms the (possibly proxied) connection pools for the two hosts the
// payment flow talks to, so the time-critical payload-creation step does not
// pay full connection-setup latency per RPC call. Best-effort: failures are
// ignored — the real request that follows will surface any genuine problem.
export async function warmUpConnections() {
  const rpc = fetch('https://api.mainnet-beta.solana.com', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash' }),
    signal: AbortSignal.timeout(60_000),
  }).then((r) => r.text()).catch(() => {});
  const biq = fetch(`${BIQ_BASE}/sample`, { signal: AbortSignal.timeout(60_000) })
    .then((r) => r.text()).catch(() => {});
  await Promise.all([rpc, biq]);
}

// GET a Blockchain IQ endpoint through the paying fetch and return
// { data, payment } where payment is the settlement receipt (or null when the
// endpoint was free). Errors are rewritten into operator-readable messages.
let warmedUp = false;

export async function paidGet(paid, path) {
  const url = path.startsWith('http') ? path : `${BIQ_BASE}${path}`;
  // Opt-in (BIQ_WARMUP=1) connection pre-warming for slow proxied networks;
  // a no-op on healthy networks and in tests.
  if (!warmedUp && process.env.BIQ_WARMUP === '1') {
    warmedUp = true;
    await warmUpConnections();
  }
  let res;
  try {
    res = await paid.fetch(url, { signal: AbortSignal.timeout(600_000) });
  } catch (err) {
    const cause = err.cause?.message ?? err.cause;
    throw new Error(`Request to ${url} failed before a response: ${err.message}${cause ? ` (cause: ${cause})` : ''}`);
  }
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 300);
    if (res.status === 402) {
      // A 402 after a payment attempt means the server rejected the payment;
      // its PAYMENT-REQUIRED header usually carries the reason.
      const requiredHeader = res.headers.get('payment-required');
      if (requiredHeader) {
        try {
          const required = JSON.parse(Buffer.from(requiredHeader, 'base64').toString('utf8'));
          if (required.error) detail += ` | server error: ${required.error}`;
        } catch { /* keep the raw body detail */ }
      }
      detail += ' — payment was not accepted (check wallet USDC balance and that the price is within the cap).';
    }
    if (/insufficient|not enough|balance/i.test(detail)) {
      detail += ' — the payer wallet is out of USDC; top it up on Solana and retry.';
    }
    throw new Error(`Blockchain IQ ${path} returned HTTP ${res.status}: ${detail}`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Blockchain IQ ${path} returned non-JSON output: ${text.slice(0, 200)}`);
  }
  return { data, payment: paid.lastPayment() };
}
