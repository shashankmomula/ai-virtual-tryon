const { boss, QUEUE_NAME } = require('./boss');
const config = require('../config');
const logger = require('../utils/logger');
const jobRepository = require('../db/repositories/job.repository');
const storage = require('../services/storage.service');
const { runOpenRouterTryOn } = require('../tryon/openRouterTryOn');

/**
 * What a failed job stores as error_message. Never the provider's text: a
 * caller may show it. The full error is in the log line.
 */
const SAFE_ERROR_MESSAGES = {
  provider_safety_block: 'The try-on was blocked by the provider safety filter.',
  provider_quota: 'The try-on provider is busy. Try again in a minute.',
};
const DEFAULT_SAFE_ERROR = 'The try-on could not be completed.';

/**
 * Processes one try-on job on OpenRouter: queued -> processing -> completed | failed.
 *
 * A failed try-on is recorded on the job row and never re-queued: its retry is
 * the route's fallback model, inside a budget that settles before the backend
 * stops polling. Only an unexpected throw (the job row could not be updated)
 * reaches pg-boss, which then redelivers the message.
 */
async function processJob(job) {
  const { jobId, product = null, options = null } = job.data;
  const log = logger.child({ jobId, queueJobId: job.id, attempt: job.retryCount ?? 0 });

  const record = await jobRepository.findById(jobId);
  if (!record) {
    log.warn('Job row not found; dropping queue message');
    return;
  }

  await jobRepository.updateStatus(jobId, jobRepository.JOB_STATUS.PROCESSING);
  log.info('Job processing');

  const startedAt = Date.now();
  try {
    const { resultUrl } = await runOpenRouterTryOn({
      jobId,
      personRef: record.person_image_ref,
      garmentRef: record.garment_image_ref,
      product,
      options,
    });

    await jobRepository.updateStatus(jobId, jobRepository.JOB_STATUS.COMPLETED, { resultUrl });
    log.info({ resultUrl, durationMs: Date.now() - startedAt }, 'Job completed');
    await storage.deleteOwnPersonCopy(record.person_image_ref);
  } catch (err) {
    await jobRepository.updateStatus(jobId, jobRepository.JOB_STATUS.FAILED, {
      errorMessage: SAFE_ERROR_MESSAGES[err.code] || DEFAULT_SAFE_ERROR,
      errorCode: err.code || 'internal_error',
    });
    await storage.deleteOwnPersonCopy(record.person_image_ref);
    log.error({ err, code: err.code, durationMs: Date.now() - startedAt }, 'Try-on failed; marked failed');
  }
}

/**
 * Registers the try-on worker. `localConcurrency` spawns that many independent
 * workers on this node, so jobs process in parallel regardless of which user
 * submitted them — no per-user blocking.
 *
 * (pg-boss 12 replaced v9's teamSize/teamConcurrency with localConcurrency,
 * and handlers now receive a batch array rather than a single job.)
 */
async function startWorker() {
  await boss.work(
    QUEUE_NAME,
    { localConcurrency: config.queue.concurrency, includeMetadata: true },
    async (jobs) => {
      for (const job of jobs) {
        await processJob(job);
      }
    }
  );

  logger.info({ queue: QUEUE_NAME, concurrency: config.queue.concurrency }, 'Try-on worker ready');
}

module.exports = { startWorker, processJob };
