'use strict';

// Applies db/migrations/*.sql in name order, once each, recording them in
// schema_migrations. Safe to run on every start: finished files are skipped
// and an advisory lock stops two processes migrating at the same time.
//
// Use a direct (non-pooled) connection: DATABASE_URL_UNPOOLED on Neon.

const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { strictSsl } = require('./postgres');

const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'db', 'migrations');
const LOCK_ID = 7_243_119; // any constant, shared by every instance of this app

async function migrate(connectionString, { logger = console } = {}) {
  const client = new Client({ connectionString: strictSsl(connectionString) });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    const applied = [];
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${error.message}`);
      }
      applied.push(file);
      logger.log?.(`Applied database migration ${file}`);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    await client.end();
  }
}

module.exports = { migrate };

// `npm run db:migrate`
if (require.main === module) {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) {
    console.error('Set DATABASE_URL_UNPOOLED (or DATABASE_URL) first.');
    process.exit(1);
  }
  migrate(url)
    .then((applied) => console.log(applied.length ? `Done: ${applied.join(', ')}` : 'Database is up to date.'))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}
