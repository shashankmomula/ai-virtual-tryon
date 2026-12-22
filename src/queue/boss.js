const { PgBoss } = require('pg-boss');
const config = require('../config');
const logger = require('../utils/logger');

const QUEUE_NAME = 'vton-tryon';

// pg-boss owns its own schema ("pgboss") in the same database, so there is no
// separate queue service to run. DATABASE_URL must be the DIRECT Neon string —
// pg-boss uses LISTEN/NOTIFY, which PgBouncer transaction pooling drops.
const boss = new PgBoss({
  connectionString: config.db.url,
  ssl: { rejectUnauthorized: false },
  schema: 'pgboss',
});

boss.on('error', (err) => logger.error({ err }, 'pg-boss error'));

let started = false;

/**
 * Starts pg-boss and ensures the try-on queue exists. Safe to call more than
 * once — both the API and the worker call it during boot.
 */
async function start() {
  if (started) return boss;
  await boss.start();
  await boss.createQueue(QUEUE_NAME, {
    retryLimit: config.queue.retryLimit,
    retryDelay: config.queue.retryDelay,
    retryBackoff: true,
  });
  started = true;
  logger.info({ queue: QUEUE_NAME }, 'pg-boss started');
  return boss;
}

async function stop() {
  if (!started) return;
  await boss.stop({ graceful: true });
  started = false;
  logger.info('pg-boss stopped');
}

module.exports = { boss, start, stop, QUEUE_NAME };
