#!/usr/bin/env node
/**
 * Backend test runner.
 *
 * Provisions an isolated local PostgreSQL test database, applies the
 * project's migrations, then runs Jest with the environment pointed at it.
 *
 * Why: the backend integration suites boot the real Express app and hit the
 * database for every request. Running them against the remote Neon database
 * is too slow (hundreds of ms per query) for Jest's 5s per-test timeout, and
 * breaks whenever the remote endpoint or the network is degraded. A local
 * test database makes `pnpm test` deterministic.
 *
 * Behaviour:
 *   - Target database defaults to a Unix-socket connection to a local
 *     `quedger_test` database for the current OS user. Override with
 *     TEST_DATABASE_URL for CI or custom setups.
 *   - Creates the database if it does not exist (requires the connecting user
 *     to have CREATE DATABASE privileges; if creation fails because the
 *     database already exists or is pre-provisioned, it continues).
 *   - Applies all pending migrations, so the schema matches the app.
 *   - Runs Jest with DATABASE_URL pointed at the test database and the AI
 *     key cleared so assistant tests exercise the deterministic fallback
 *     path instead of making live OpenRouter calls.
 *
 * Security notes:
 *   - Uses the same embedded, versioned migrations as production; never
 *     accepts SQL from user input.
 *   - Test credentials never leave the local machine.
 *   - The Paystack test key from .env is kept so webhook/signature tests
 *     use the documented test-mode key.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');
const migrationsDir = path.join(backendRoot, 'src', 'db', 'migrations');

const testDatabaseName = process.env.TEST_DB_NAME || 'quedger_test';
const socketDir = process.env.TEST_DB_SOCKET || '/var/run/postgresql';
const dbUser = process.env.PGUSER || os.userInfo().username;

// Default: peer-authenticated local socket connection for the current user.
const testDbUrl =
  process.env.TEST_DATABASE_URL ||
  `postgresql://${encodeURIComponent(dbUser)}@${encodeURIComponent(socketDir)}/${testDatabaseName}`;

function parseUrl(url) {
  const parsed = new URL(url);
  const host = decodeURIComponent(parsed.hostname); // empty for socket URLs
  const isSocket = host === '';
  return {
    host: isSocket ? decodeURIComponent(parsed.pathname.split('/')[0] || socketDir) : host,
    port: Number(parsed.port || 5432),
    database: parsed.pathname.replace(/^\//, ''),
    user: decodeURIComponent(parsed.username) || dbUser,
    isSocket,
  };
}

const target = parseUrl(testDbUrl);

async function connectMaintenance() {
  const client = new pg.Client({
    host: target.isSocket ? target.host : target.host,
    port: target.port,
    user: target.user,
    database: 'postgres',
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  return client;
}

async function ensureDatabase() {
  let client;
  try {
    client = await connectMaintenance();
  } catch (err) {
    console.warn(
      `⚠ Could not connect to the local PostgreSQL maintenance database (${err.code ?? err.message}).`,
    );
    console.warn('  Assuming the test database is pre-provisioned and continuing.');
    return;
  }
  try {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      testDatabaseName,
    ]);
    if (exists.rowCount === 0) {
      // Identifier is a fixed local constant, never user input.
      await client.query(`CREATE DATABASE "${testDatabaseName}"`);
      console.log(`✓ Created test database ${testDatabaseName}`);
    }
  } finally {
    await client.end();
  }
}

async function applyMigrations() {
  const client = new pg.Client({ connectionString: testDbUrl, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id          SERIAL PRIMARY KEY,
        name        TEXT        NOT NULL UNIQUE,
        applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const applied = new Set(
      (await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
    );
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => f.endsWith('.up.sql'))
      .sort();
    let count = 0;
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await fs.readFile(path.join(migrationsDir, file), 'utf-8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`  → applied ${file}`);
        count++;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
    console.log(`✓ Migrations up to date (${count} applied this run).`);
  } finally {
    await client.end();
  }
}

async function resetTestData() {
  // Integration tests create stores/users/products per run. Clearing tables
  // between runs avoids unique-constraint clashes with earlier runs while
  // keeping schema_migrations intact. Order respects foreign keys.
  const client = new pg.Client({ connectionString: testDbUrl, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    const tables = (
      await client.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`,
      )
    ).rows.map((r) => r.tablename);
    if (tables.length > 0) {
      await client.query(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(', ')} CASCADE`);
    }
    console.log(`✓ Cleared test data (${tables.length} tables).`);
  } finally {
    await client.end();
  }
}

async function main() {
  console.log(`Provisioning test database: ${testDbUrl.replace(/:[^:@/]*@/, ':***@')}`);
  await ensureDatabase();
  await applyMigrations();
  await resetTestData();

  const jestBin = path.join(backendRoot, 'node_modules', 'jest', 'bin', 'jest.js');
  const env = {
    ...process.env,
    DATABASE_URL: testDbUrl,
    DATABASE_URL_UNPOOLED: testDbUrl,
    MIGRATION_DATABASE_URL: testDbUrl,
    DB_SSL: 'false',
    NODE_ENV: 'test',
    // Deterministic fallback path — no live AI provider calls during tests.
    AI_API_KEY: '',
    // Sessions in tests must not inherit a development cookie name/state.
    ...(process.env.SESSION_SECRET ? {} : { SESSION_SECRET: 'backend-test-session-secret-at-least-32-chars' }),
  };

  const result = spawnSync(
    process.execPath,
    ['--experimental-vm-modules', jestBin, '--config', 'jest.config.cjs', '--runInBand', ...process.argv.slice(2)],
    { stdio: 'inherit', cwd: backendRoot, env },
  );
  process.exit(result.status ?? 1);
}

main().catch((err) => {
  console.error('Test setup failed:', err.code ?? '', err.message);
  process.exit(1);
});
