import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { seedIfEmpty } from './db/seed.js';
import { tenantManager } from './db/tenant-manager.js';
import { processPendingOutbox } from './services/sync-bus.service.js';

async function main() {
  console.log('Starting MediSense AI Multi-Hospital Platform...');
  const seedRes = await seedIfEmpty(false);
  console.log(`[DB] ${seedRes.message} (mode=${env.dbMode})`);

  // Recover any pending/failed outbox sync events across all hospitals after service restart
  const hospitals = await tenantManager.listAllHospitals();
  for (const h of hospitals) {
    if (h.status === 'offboarded') continue;
    const hdb = await tenantManager.getHospitalDb(h.id);
    const recovered = await processPendingOutbox(hdb).catch(() => ({ processed: 0, remaining: 0 }));
    if (recovered.processed > 0) {
      console.log(`[SYNC] Recovered ${recovered.processed} pending event(s) for ${h.code}`);
    }
  }

  const app = createApp();
  serve({ fetch: app.fetch, port: env.port, hostname: env.host }, (info) => {
    console.log(`[API] MediSense AI listening on http://localhost:${info.port}`);
    console.log(`[AI]  Mode: ${env.openRouterApiKey ? 'OpenRouter configured' : 'Synthetic DEMO mode (set OPENROUTER_API_KEY to enable live)'}`);
    console.log('[DEMO] Default password for all demo accounts: Demo@123');
  });

  // Continuous coordination loop. Persisted events are retried even after
  // temporary subscriber or database failures.
  const coordinationTimer = setInterval(async () => {
    for (const h of await tenantManager.listAllHospitals()) {
      if (h.status === 'offboarded') continue;
      try {
        const hdb = await tenantManager.getHospitalDb(h.id);
        await processPendingOutbox(hdb);
      } catch {
        // The next interval will retry; startup and mutations remain durable.
      }
    }
  }, 10_000);
  coordinationTimer.unref?.();

  const shutdown = async () => {
    await tenantManager.closeAll();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
