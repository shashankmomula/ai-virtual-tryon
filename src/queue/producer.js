const { boss, QUEUE_NAME } = require('./boss');
const config = require('../config');
const logger = require('../utils/logger');

/**
 * Publishes a try-on job. The job id travels through the queue — the person
 * and garment references live on the job row, the one source of truth for job
 * state. The optional product extras (OpenRouter router inputs) ride in the
 * message itself, which pg-boss stores as JSON, so they need no new column.
 *
 * @param {string} jobId - UUID of the vton_jobs row.
 * @param {import('../tryon/productExtras').ProductExtras|null} [product]
 * @param {import('../tryon/productExtras').TryOnOptions|null} [options] the shopper's choices
 * @returns {Promise<string>} pg-boss job id.
 */
async function enqueueTryOnJob(jobId, product = null, options = null) {
  const queueJobId = await boss.send(
    QUEUE_NAME,
    { jobId, ...(product ? { product } : {}), ...(options ? { options } : {}) },
    {
      retryLimit: config.queue.retryLimit,
      retryDelay: config.queue.retryDelay,
      retryBackoff: true,
    }
  );

  logger.info({ jobId, queueJobId }, 'Job enqueued');
  return queueJobId;
}

module.exports = { enqueueTryOnJob };
