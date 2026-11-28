// Offline tests for the x402 payment plumbing. A local mock server plays the
// Blockchain IQ role (402 + PAYMENT-REQUIRED, then 200 + PAYMENT-RESPONSE)
// and a fake scheme stands in for the Solana signer, so the full
// 402 → pay → retry → receipt flow is exercised without spending anything.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { x402Client } from '@x402/fetch';
import { createPaidFetch, paidGet, assertWithinCap } from '../src/biq.js';

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64');

function startMockServer(priceAtomic) {
  const state = { paidRequests: 0 };
  const server = createServer((req, res) => {
    const signature = req.headers['payment-signature'];
    if (!signature) {
      res.writeHead(402, {
        'Content-Type': 'application/json',
        'Payment-Required': b64({
          x402Version: 2,
          error: 'Payment Required',
          resource: { url: `http://127.0.0.1/paid`, mimeType: 'application/json' },
          accepts: [
            {
              scheme: 'exact',
              network: SOLANA,
              amount: String(priceAtomic),
              asset: USDC,
              payTo: '473o2o4QaubXvvAFr9jikTCEirA6xhpzMSBxJpbTocLf',
              maxTimeoutSeconds: 300,
              extra: { feePayer: 'BENrLoUbndxoNMUS5JXApGmYNykLjFXXizMtqDwTR9SP' },
            },
          ],
        }),
      });
      res.end(JSON.stringify({ error: 'Payment required' }));
      return;
    }
    state.paidRequests++;
    const payload = JSON.parse(Buffer.from(signature, 'base64').toString('utf8'));
    assert.equal(payload.payload.transaction, 'FAKE_TX');
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Payment-Response': b64({ success: true, transaction: 'MOCK_SETTLEMENT_TX', network: SOLANA, payer: 'MockPayer111' }),
    });
    res.end(JSON.stringify({ data: { hello: 'paid world' } }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, state, port: server.address().port }));
  });
}

function fakeClient() {
  const client = new x402Client();
  client.register(SOLANA, {
    scheme: 'exact',
    async createPaymentPayload(x402Version, requirements) {
      return { x402Version, accepted: requirements, payload: { transaction: 'FAKE_TX' } };
    },
  });
  return client;
}

test('402 → pay → retry returns data and the settlement receipt', async (t) => {
  const { server, state, port } = await startMockServer(10_000);
  t.after(() => server.close());
  const paid = createPaidFetch({ client: fakeClient() });
  const { data, payment } = await paidGet(paid, `http://127.0.0.1:${port}/paid`);
  assert.equal(data.data.hello, 'paid world');
  assert.equal(state.paidRequests, 1);
  assert.equal(payment.transaction, 'MOCK_SETTLEMENT_TX');
  assert.equal(payment.amountAtomic, '10000');
  assert.equal(payment.success, true);
});

test('price guard refuses a charge above the $0.05 cap before paying', async (t) => {
  const { server, state, port } = await startMockServer(100_000); // $0.10 > cap
  t.after(() => server.close());
  const paid = createPaidFetch({ client: fakeClient() });
  await assert.rejects(() => paidGet(paid, `http://127.0.0.1:${port}/paid`), /Price guard|payment/i);
  assert.equal(state.paidRequests, 0);
});

test('assertWithinCap: accepts in-cap Solana USDC, rejects over-cap and foreign networks', () => {
  assert.equal(assertWithinCap({ amount: '30000', network: SOLANA, asset: USDC }), 30_000n);
  assert.throws(() => assertWithinCap({ amount: '50001', network: SOLANA, asset: USDC }), /Price guard/);
  assert.throws(() => assertWithinCap({ amount: '10000', network: 'eip155:8453', asset: USDC }), /Price guard/);
});
