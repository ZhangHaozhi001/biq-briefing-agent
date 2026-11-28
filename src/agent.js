// Full AI SDK mode: a chat agent whose Blockchain IQ tools pay for themselves.
// Requires a model key in addition to the payer wallet:
//   OPENAI_API_KEY=...   (model selectable via BIQ_MODEL, default gpt-4o-mini)
// Usage: npm run agent -- "What is scheduled this week that could move BTC?"

import { generateText, stepCountIs } from 'ai';
import { openai } from '@ai-sdk/openai';
import { loadSolanaSigner, createPaidFetch, maxAtomicFromEnv } from './biq.js';
import { createBiqTools } from './tools.js';

const question =
  process.argv.slice(2).join(' ') ||
  "Give me today's market briefing, and flag anything scheduled in the next 48 hours that could move markets.";

const signer = await loadSolanaSigner();
const paid = createPaidFetch({ signer, maxAtomic: maxAtomicFromEnv() });
const tools = createBiqTools(paid);

const { text, steps } = await generateText({
  model: openai(process.env.BIQ_MODEL || 'gpt-4o-mini'),
  tools,
  stopWhen: stepCountIs(5),
  system:
    'You are a market briefing assistant. Use the Blockchain IQ tools to fetch paid data before answering; ' +
    'each tool call settles in USDC via x402, so only call a tool when the question needs that data. ' +
    'Cite figures exactly as returned, note the data timestamp, and end with the payment receipt line(s) from the tool results. ' +
    'This is market information, not investment advice.',
  prompt: question,
});

const toolCalls = steps.flatMap((s) => s.toolCalls ?? []);
if (toolCalls.length) {
  console.log(`Tools used: ${toolCalls.map((t) => t.toolName).join(', ')}\n`);
}
console.log(text);
