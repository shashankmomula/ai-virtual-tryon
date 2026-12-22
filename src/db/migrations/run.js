const fs = require('node:fs');
const path = require('node:path');
const db = require('../client');
const logger = require('../../utils/logger');

/**
 * Applies every .sql file in this directory in filename order, once each.
 * Applied migrations are recorded in `schema_migrations`.
 */
async function migrate() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const { rows } = await db.query('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name));

  const files = fs
    .readdirSync(__dirname)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    if (applied.has(file)) {
      logger.debug({ file }, 'Migration already applied');
      continue;
    }
    const sql = fs.readFileSync(path.join(__dirname, file), 'utf8');
    await db.transaction(async (client) => {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    logger.info({ file }, 'Migration applied');
  }
}

if (require.main === module) {
  migrate()
    .then(() => db.close())
    .then(() => process.exit(0))
    .catch((err) => {
      logger.fatal({ err }, 'Migration failed');
      process.exit(1);
    });
}

module.exports = migrate;
