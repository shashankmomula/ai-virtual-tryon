const { Pool } = require('pg');
const config = require('../config');
const logger = require('../utils/logger');

// Neon terminates TLS at the pooler with a cert that Node won't chain to a
// local root, so verification is relaxed for non-local hosts.
const isLocal = /@(localhost|127\.0\.0\.1|postgres)[:/]/.test(config.db.url);

const pool = new Pool({
  connectionString: config.db.url,
  max: config.db.poolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

pool.on('error', (err) => {
  logger.error({ err }, 'Idle Postgres client error');
});

/**
 * Runs a parameterised query. Always pass values as `params` — never
 * interpolate into the SQL string.
 */
async function query(text, params) {
  const start = Date.now();
  const result = await pool.query(text, params);
  logger.debug({ durationMs: Date.now() - start, rows: result.rowCount }, 'db query');
  return result;
}

/** Runs `fn` inside a transaction, rolling back on any thrown error. */
async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function close() {
  await pool.end();
}

module.exports = { pool, query, transaction, close };
