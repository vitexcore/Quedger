/**
 * Server entry point.
 *
 * Loads config (which reads .env), creates the Express app, and starts listening.
 * Handles graceful shutdown on SIGTERM/SIGINT to close DB connections cleanly.
 */

import { createApp } from './app.js';
import { config } from './config.js';
import { closePool, query } from './db/pool.js';
import { APP_NAME, APP_VERSION } from '@quedger/shared';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`[${APP_NAME} v${APP_VERSION}] ${config.env} server listening on port ${config.port}`);

  // Warm the connection pool immediately after the server starts listening.
  // Without this, the first auth request pays for the full Neon cold-start
  // latency (can be 1–3 s on the free plan) on top of Argon2id hashing.
  query('SELECT 1').then(() => {
    console.log('[db] connection pool warmed');
  }).catch((err: unknown) => {
    // Log but do not exit — the app can still serve requests; the pool will
    // reconnect automatically on the first real request.
    console.error('[db] pool warm-up failed:', err instanceof Error ? err.message : String(err));
  });
});

// Graceful shutdown
async function shutdown(signal: string): Promise<void> {
  console.log(`[server] ${signal} received — shutting down gracefully`);
  server.close(async () => {
    await closePool();
    console.log('[server] shutdown complete');
    process.exit(0);
  });

  // Force exit after 10 s if graceful shutdown stalls
  setTimeout(() => {
    console.error('[server] forced shutdown after timeout');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT',  () => { void shutdown('SIGINT'); });
