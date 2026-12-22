/**
 * Generation record: what made one try-on result, so any image can be traced
 * back to its prompt version, routing rule and model, and versions can be
 * compared on real traffic.
 *
 * Kept without a database change, in two places:
 *   1. One structured log line per job ("Try-on generation record"), queryable
 *      in CloudWatch Logs Insights, e.g.
 *        filter msg = "Try-on generation record"
 *        | stats count(*) by generation.promptVersion, generation.outcome
 *   2. The result image's own GCS custom metadata (toGcsMetadata). It lives and
 *      dies with the image: no orphaned copy survives a deleted result, and
 *      account deletion needs no extra step.
 *
 * Only ids, codes, timings and cost are recorded. Never the prompt text or the
 * photo facts: both carry words read from the user's photo. The prompt is
 * identified by `promptHash` instead (and logged in full only at debug level
 * by the caller).
 */

const RECORD_SCHEMA = 1;

/**
 * @typedef {object} Attempt
 * @property {string} modelRole   router role, e.g. "gpt"
 * @property {string} model       OpenRouter id
 * @property {string} outcome     "ok" or an error code (provider_quota, ...)
 * @property {number} durationMs
 * @property {number|null} costUsd
 */

/**
 * Starts a record when a job is routed, before the first model call.
 *
 * @param {object} input
 * @param {string} input.jobId
 * @param {import('./promptBuilder').BuiltPrompt} input.prompt
 * @param {import('./router').Route} input.route
 * @param {string} input.categoryId
 * @param {{promptVersion: string, model: string}} [input.photoCheck]
 * @param {number} [input.startedAt]
 */
function startGenerationRecord({ jobId, prompt, route, categoryId, photoCheck, startedAt = Date.now() }) {
  return {
    schema: RECORD_SCHEMA,
    jobId,
    engine: 'openrouter',
    promptVersion: prompt.promptVersion,
    promptHash: prompt.promptHash,
    routerVersion: route.routerVersion,
    rule: route.rule,
    notice: route.notice ?? null,
    lines: route.lines.map((l) => l.key),
    images: [...route.images],
    categoryId,
    photoCheckPromptVersion: photoCheck?.promptVersion ?? null,
    photoCheckModel: photoCheck?.model ?? null,
    attempts: /** @type {Attempt[]} */ ([]),
    startedAt,
  };
}

/** Adds one model call to the record (returns a new record; the input is not changed). */
function withAttempt(record, { modelRole, model, outcome, durationMs, costUsd = null }) {
  return { ...record, attempts: [...record.attempts, { modelRole, model, outcome, durationMs, costUsd }] };
}

/**
 * Closes the record: the final outcome, the model that produced the result,
 * totals. This is what is logged and attached to the result.
 *
 * @param {object} record
 * @param {object} input
 * @param {'completed'|'failed'} input.outcome
 * @param {string} [input.errorCode]
 * @param {number} [input.finishedAt]
 */
function finishGenerationRecord(record, { outcome, errorCode = null, finishedAt = Date.now() }) {
  const winner = outcome === 'completed' ? record.attempts.findLast((a) => a.outcome === 'ok') : null;
  const costs = record.attempts.map((a) => a.costUsd).filter((c) => typeof c === 'number');
  const { startedAt, ...rest } = record;
  return Object.freeze({
    ...rest,
    outcome,
    errorCode: outcome === 'failed' ? errorCode || 'internal_error' : null,
    model: winner?.model ?? null,
    modelRole: winner?.modelRole ?? null,
    attemptCount: record.attempts.length,
    // null when no attempt reported a cost, rather than a misleading 0.
    totalCostUsd: costs.length ? Number(costs.reduce((a, b) => a + b, 0).toFixed(6)) : null,
    totalDurationMs: finishedAt - startedAt,
  });
}

/** One log line per job. */
function logGenerationRecord(logger, finished) {
  const level = finished.outcome === 'completed' ? 'info' : 'warn';
  logger[level]({ jobId: finished.jobId, generation: finished }, 'Try-on generation record');
}

/**
 * GCS custom metadata for the result image (string values only, as GCS
 * requires). Read back with `gsutil stat` or the storage API's getMetadata.
 */
function toGcsMetadata(finished) {
  const entries = {
    record_schema: String(finished.schema),
    engine: finished.engine,
    prompt_version: finished.promptVersion,
    prompt_hash: finished.promptHash,
    router_version: finished.routerVersion,
    route_rule: finished.rule,
    route_lines: finished.lines.join(','),
    route_notice: finished.notice,
    category: finished.categoryId,
    model: finished.model,
    model_role: finished.modelRole,
    attempts: String(finished.attemptCount),
    photo_check_prompt_version: finished.photoCheckPromptVersion,
    photo_check_model: finished.photoCheckModel,
  };
  return Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== null && v !== undefined && v !== ''));
}

module.exports = {
  RECORD_SCHEMA,
  startGenerationRecord,
  withAttempt,
  finishGenerationRecord,
  logGenerationRecord,
  toGcsMetadata,
};
