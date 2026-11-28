# BIQ Briefing Agent

A [Vercel AI SDK](https://ai-sdk.dev) agent whose tools **pay for their own data**.
Ask it about the market and it decides which Blockchain IQ dataset it needs,
settles the charge itself in USDC on Solana via the
[x402](https://www.x402.org) protocol (v2, `exact` scheme), and answers with
cited figures plus the on-chain payment receipt. There is no Blockchain IQ API
key — payment *is* the credential.

Built for the **Blockchain IQ Happy Holidays Build Contest — Slot 2 (Vercel AI SDK)**.

## Tools

| Tool | Endpoint | Price | What it returns |
|---|---|---|---|
| `get_market_brief` | `GET /api/x402/v1/brief` | **$0.01** | BTC/ETH/SOL/XRP prices with 24h/7d/30d moves and rank, events in the next 48h, risk flags |
| `get_event_calendar` | `GET /api/x402/v1/calendar` | **$0.03** | 90-day economic & crypto calendar (CPI, FOMC, ECB/BoJ, Treasury auctions, crypto/regulatory milestones), filtered by window and category |

Unlike a generic "browse the catalog and buy anything" wrapper, this agent has
exactly two purpose-built tools and turns their payloads into a briefing: a
structured digest with an as-of timestamp, per-coin moves, upcoming-event
flags, and the settlement transaction for every paid call.

## Quick start (judges start here)

```bash
cp .env.example .env   # fill in the payer wallet (see below)
npm install
npm run check          # free connectivity self-check (hits the free /sample endpoint, spends nothing)
npm run demo           # ONE real paid call: /brief for $0.01 — prints the digest + settlement tx hash
```

`npm run demo` needs **no LLM key**: it calls the same tool logic the chat
agent uses, so the paid-call path you reproduce is the production one.

Full chat mode (bring your own model key):

```bash
npm run agent -- "What is scheduled this week that could move BTC?"
```

## Payer wallet

Payments settle in **USDC on Solana**. Configure the wallet only via the
environment — this repository contains no keys, and `.env` is gitignored:

- `SOLANA_KEYPAIR_PATH` — path to a Solana keypair JSON file (64-byte array), or
- `SOLANA_SECRET_KEY` — the secret as a JSON array string, base64, or base58.

Fund the wallet with a small amount of Solana USDC (a full demo costs $0.01;
both tools together $0.04) plus a little SOL. The x402 facilitator pays the
transaction fee on the Solana rail.

## Safety rails

- **Per-call price cap** — before any payment is created, the client verifies
  the server's charge against a hard cap (default **$0.05**, override with
  `BIQ_MAX_PRICE_USD`), and also pins the network (Solana) and the asset
  (the canonical USDC mint). Anything else aborts the payment. A second,
  library-level spend control (`setSpendControls`) enforces the same limits.
- **Readable failures** — insufficient balance, rejected payments and price
  guard aborts surface as plain-language errors, not stack traces.
- **No secrets in the repo** — keys come from the environment only.

## Tests

```bash
npm test
```

Offline tests stand up a local mock x402 server and a fake payment scheme to
exercise the full 402 → pay → retry → receipt flow, the price guard's refusal
of an over-cap charge, and the cap/network/asset checks — no funds involved.

## Verified paid call (evidence)

Made with this exact code on 2026-11-28 (`npm run demo`):

- Endpoint: `GET /api/x402/v1/brief` — **$0.01 USDC**, Solana mainnet
- Settlement tx: [`3ETYkbrhNGZyYD2rRKxP9yoECN7YAW7PK6WpTTxoTvwhpKy65YhHJRLQ4VmhmvPA4nWkSmHNdf8iJg8cd16dapqB`](https://solscan.io/tx/3ETYkbrhNGZyYD2rRKxP9yoECN7YAW7PK6WpTTxoTvwhpKy65YhHJRLQ4VmhmvPA4nWkSmHNdf8iJg8cd16dapqB)
- Output digest included BTC $59,223 / ETH $1,648.58 / SOL $70.80 / XRP $0.9398
  with 24h/7d/30d moves, risk flags, and the next scheduled events.

## Layout

```
src/biq.js    x402 payment core: signer loading, price guard, paid GET + receipt decoding
src/data.js   brief/calendar payload → compact digest (shared by demo and tools)
src/tools.js  Vercel AI SDK tool() definitions wrapping the data layer
src/demo.js   no-LLM demo (judges' path)
src/agent.js  generateText chat agent (needs OPENAI_API_KEY)
src/check.js  free connectivity self-check
test/         offline mock-x402 tests
```

## Notes

- If your network requires an HTTP(S) proxy, set the standard
  `HTTPS_PROXY`/`HTTP_PROXY` env vars — the client honours them (via the
  optional `undici` dependency) and still keeps localhost direct.
- Market data is information, not investment advice.

## License

MIT — see [LICENSE](LICENSE).
