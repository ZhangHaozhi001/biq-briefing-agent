// Vercel AI SDK tools. Each tool pays for its own data via x402 inside
// execute(), so the model can decide what it needs and the wallet settles
// per call — no API key for Blockchain IQ exists or is needed.

import { tool } from 'ai';
import { z } from 'zod';
import { getMarketBrief, getEventCalendar, PRICES } from './data.js';

export function createBiqTools(paid) {
  return {
    get_market_brief: tool({
      description:
        `Fetch today's Blockchain IQ market brief (${PRICES.brief} USDC, paid automatically via x402): ` +
        'BTC, ETH, SOL and XRP prices with 24h/7d/30d moves and rank, events scheduled in the next 48h, and derived risk flags.',
      inputSchema: z.object({}),
      execute: async () => {
        const { digest } = await getMarketBrief(paid);
        return digest;
      },
    }),
    get_event_calendar: tool({
      description:
        `Fetch the Blockchain IQ economic & crypto calendar (${PRICES.calendar} USDC, paid automatically via x402): ` +
        'US data releases, FOMC/ECB/BoJ decisions, Treasury auctions and crypto/regulatory milestones, filtered to a window.',
      inputSchema: z.object({
        days: z.number().int().min(1).max(90).default(7).describe('How many days ahead to include (1-90).'),
        category: z
          .enum(['Macro', 'Monetary', 'Treasury', 'Regulatory', 'Crypto'])
          .optional()
          .describe('Optional category filter.'),
      }),
      execute: async ({ days, category }) => {
        const { digest } = await getEventCalendar(paid, { days, category });
        return digest;
      },
    }),
  };
}
