// Data layer: turns Blockchain IQ paid payloads into compact, citable digests.
// Both the no-LLM demo and the AI SDK tools call these same functions, so the
// paid-call path the judges exercise is identical in both modes.

import { paidGet, formatUsdc } from './biq.js';

export const PRICES = { brief: '$0.01', calendar: '$0.03', network: '$0.03' };

function receiptLine(payment) {
  if (!payment) return 'no payment was required (free response)';
  const amount = payment.amountAtomic ? ` ${formatUsdc(payment.amountAtomic)} USDC` : '';
  return `paid${amount} on Solana — settlement tx ${payment.transaction} (https://solscan.io/tx/${payment.transaction})`;
}

// GET /brief — $0.01. Parameter-free daily market brief.
export async function getMarketBrief(paid) {
  const { data, payment } = await paidGet(paid, '/brief');
  const d = data.data ?? data;
  const coins = (d.coins ?? []).map((c) => ({
    symbol: String(c.symbol ?? '').toUpperCase(),
    price: c.price,
    change24h: c.change24h,
    change7d: c.change7d,
    change30d: c.change30d,
    marketCapRank: c.marketCapRank,
    priceSource: c.priceSource,
  }));
  const digest = {
    asOf: d.asOf,
    coins,
    flags: d.flags ?? [],
    nextEvents: (d.events ?? []).slice(0, 5),
    source: 'Blockchain IQ /api/x402/v1/brief',
    payment: receiptLine(payment),
  };
  return { digest, payment, raw: data };
}

// GET /calendar — $0.03. The endpoint returns the next 90 days in one call;
// days/category filtering happens here so callers pay once and slice locally.
export async function getEventCalendar(paid, { days = 7, category = null } = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw new Error('days must be an integer between 1 and 90.');
  }
  const { data, payment } = await paidGet(paid, '/calendar');
  const all = data.data ?? data;
  const today = new Date();
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const end = start + days * 86_400_000;
  const events = (Array.isArray(all) ? all : []).filter((e) => {
    const t = Date.parse(`${e.date}T00:00:00Z`);
    if (Number.isNaN(t) || t < start || t >= end) return false;
    return !category || e.category === category;
  });
  events.sort((a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`));
  const digest = {
    windowDays: days,
    category: category ?? 'all',
    count: events.length,
    events: events.map((e) => ({
      date: e.date,
      timeET: e.time ?? null,
      category: e.category,
      title: e.title,
      importance: e.importance,
      sourceUrl: e.sourceUrl,
    })),
    source: 'Blockchain IQ /api/x402/v1/calendar',
    payment: receiptLine(payment),
  };
  return { digest, payment, raw: data };
}
