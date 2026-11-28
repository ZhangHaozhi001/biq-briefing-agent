// No-LLM demo path — the one judges run to reproduce a paid call:
//   cp .env.example .env   (fill in the payer wallet)
//   npm install
//   npm run demo
// Performs ONE real paid call (GET /brief, $0.01 USDC on Solana) through the
// exact same code the AI tools use, then prints the digest and the on-chain
// settlement transaction hash.

import { loadSolanaSigner, createPaidFetch, maxAtomicFromEnv } from './biq.js';
import { getMarketBrief } from './data.js';

const signer = await loadSolanaSigner();
console.log(`Payer wallet: ${signer.address}`);
const paid = createPaidFetch({ signer, maxAtomic: maxAtomicFromEnv() });

console.log('Calling Blockchain IQ /brief (x402, $0.01 USDC on Solana)…');
const { digest, payment } = await getMarketBrief(paid);

console.log(`\n=== Market brief (as of ${digest.asOf}) ===`);
for (const c of digest.coins) {
  console.log(
    `${c.symbol.padEnd(5)} $${c.price}  24h ${c.change24h}%  7d ${c.change7d}%  30d ${c.change30d}%  (rank ${c.marketCapRank}, source ${c.priceSource})`,
  );
}
if (digest.flags.length) {
  console.log('\nRisk flags:');
  for (const f of digest.flags) console.log(`  - ${f}`);
}
if (digest.nextEvents.length) {
  console.log('\nNext scheduled events:');
  for (const e of digest.nextEvents) console.log(`  - ${e.date} ${e.time ?? ''} ET · ${e.title} (${e.category}, importance ${e.importance})`);
}
console.log(`\nPayment: ${digest.payment}`);
if (payment?.transaction) {
  console.log(`Settlement tx: ${payment.transaction}`);
}
