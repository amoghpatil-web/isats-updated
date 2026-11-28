import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, 'migrations');

if (!config.migrationPg.host || !config.migrationPg.user || !config.migrationPg.password) {
  throw new Error('Set MIGRATION_PGUSER and MIGRATION_PGPASSWORD only in the migration command environment.');
}
const migrationPool = new Pool(config.migrationPg);

async function runMigrations() {
  await migrationPool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = (await fs.readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
  for (const name of files) {
    const existing = await migrationPool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
    if (existing.rowCount) {
      console.log(`Skipping already applied migration: ${name}`);
      continue;
    }
    const sql = await fs.readFile(path.join(migrationsDir, name), 'utf8');
    const client = await migrationPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      await client.query('COMMIT');
      console.log(`Applied migration: ${name}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

try {
  await runMigrations();
} catch (error) {
  console.error('Database migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await migrationPool.end();
}
