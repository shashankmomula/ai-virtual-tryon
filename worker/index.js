// Worker-only entrypoint. Same image as the API, different command — used when
// the worker runs as its own ECS service.
const logger = require('../src/utils/logger');
const db = require('../src/db/client');
const queue = require('../src/queue/boss');
const { startWorker } = require('../src/queue/consumer');

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down worker');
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

(async () => {
  await queue.start();
  await startWorker();
  logger.info('Worker running');
})().catch((err) => {
  logger.fatal({ err }, 'Worker startup failed');
  process.exit(1);
});
