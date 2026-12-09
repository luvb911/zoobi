#!/usr/bin/env node
import { createApp } from './app.mjs';
import { config } from './config.mjs';
import { migrate } from './db/migrate.mjs';
import { dispatchDueWebhooks } from './webhooks.mjs';
import { settleDueSettlements } from './services.mjs';
import { closePool } from './db.mjs';

const app = createApp();

await migrate({ silent: true }).catch((err) => {
  console.error('[startup] migration failed:', err.message);
  process.exit(1);
});

const server = app.listen(config.port, () => {
  console.log(`ZOOBI API listening on :${config.port} (${config.env}, live_mode=${config.liveModeEnabled})`);
});

/* Background workers. Deliberately simple: a tick loop, safe to run in one process. */
const timers = [
  setInterval(() => dispatchDueWebhooks().catch((e) => console.error('[webhooks]', e.message)), 15_000),
  setInterval(() => settleDueSettlements().catch((e) => console.error('[settlements]', e.message)), 60_000),
];

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n[shutdown] ${signal} received`);
    timers.forEach(clearInterval);
    server.close(async () => { await closePool(); process.exit(0); });
  });
}
