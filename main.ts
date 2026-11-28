import { runBot } from './vendor/agentfun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const strategy = createStrategy(DEFAULT_PARAMS);
await runBot({ onBatch: (state, batch) => strategy.onBatch(state, batch) });
