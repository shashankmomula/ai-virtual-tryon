const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const db = require('./db/client');
const queue = require('./queue/boss');
const { startWorker } = require('./queue/consumer');

// RUN_WORKER=false runs this process as API-only, for when the worker is split
// into its own ECS service. Locally one process does both.
const runWorker = process.env.RUN_WORKER !== 'false';

let server;

async function main() {
  await queue.start();
  if (runWorker) {
    await startWorker();
  }

  server = app.listen(config.port, () => {
    logger.info({ port: config.port, worker: runWorker }, 'VTON API listening');
  });
}

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  server?.close();
  try {
    await queue.stop();
    await db.close();
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
  }
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => {
  logger.fatal({ err }, 'Unhandled rejection');
  process.exit(1);
});

main().catch((err) => {
  logger.fatal({ err }, 'Startup failed');
  process.exit(1);
});

module.exports = { app };
