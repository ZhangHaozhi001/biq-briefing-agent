// Zero-cost connectivity self-check: hits the FREE /sample endpoint with a
// plain fetch (no payment). Run this first to prove the environment can reach
// Blockchain IQ before spending a cent:  npm run check

import { BIQ_BASE } from './biq.js';

const res = await fetch(`${BIQ_BASE}/sample`, { signal: AbortSignal.timeout(30_000) });
if (!res.ok) {
  console.error(`Sample endpoint returned HTTP ${res.status}`);
  process.exit(1);
}
const body = await res.json();
console.log(`OK — reached Blockchain IQ sample endpoint (free). Top-level keys: ${Object.keys(body).join(', ')}`);
