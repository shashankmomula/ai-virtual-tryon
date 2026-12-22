/**
 * Prompt registry: every prompt version that has ever generated a result.
 *
 * Versions are append-only. A version's wording is pinned by golden files, so
 * a stored or logged version id always means the exact same words. To change
 * a prompt: copy the latest file to the next id, edit the copy, register it
 * below, add its golden files, then select it with config (PROMPT_VERSION, or
 * PROMPT_VERSION_CANARY for a share of jobs first). Old versions stay so their
 * results remain explainable and a rollback is a config change.
 *
 * This module reads no config, so config can validate version ids against it.
 */

const crypto = require('node:crypto');

const TRYON_PROMPTS = Object.freeze({
  'tryon-v1': require('./tryon-v1'),
  'tryon-v2': require('./tryon-v2'),
});

const PHOTO_CHECK_PROMPTS = Object.freeze({
  'photo-check-v1': require('./photo-check-v1'),
  'photo-check-v2': require('./photo-check-v2'),
});

const TRYON_PROMPT_IDS = Object.freeze(Object.keys(TRYON_PROMPTS));
const PHOTO_CHECK_PROMPT_IDS = Object.freeze(Object.keys(PHOTO_CHECK_PROMPTS));
// Defaults for config: the most recently registered version of each.
const LATEST_TRYON_PROMPT = TRYON_PROMPT_IDS[TRYON_PROMPT_IDS.length - 1];
const LATEST_PHOTO_CHECK_PROMPT = PHOTO_CHECK_PROMPT_IDS[PHOTO_CHECK_PROMPT_IDS.length - 1];

function lookup(registry, id, kind) {
  const version = registry[id];
  if (!version) throw new Error(`Unknown ${kind} prompt version: ${id}`);
  return version;
}

const getTryOnPrompt = (id) => lookup(TRYON_PROMPTS, id, 'try-on');
const getPhotoCheckPrompt = (id) => lookup(PHOTO_CHECK_PROMPTS, id, 'photo-check');

/** 0–99, stable for a given job id. */
function bucketOf(jobId) {
  return crypto.createHash('sha256').update(String(jobId)).digest().readUInt32BE(0) % 100;
}

/**
 * The try-on prompt version for one job: the active version, or the canary for
 * `canaryPercent` of jobs. Chosen from a hash of the job id, so a retried job
 * always gets the same version and its attempts stay comparable.
 *
 * @param {object} input
 * @param {string} input.jobId
 * @param {string} input.active
 * @param {string} [input.canary]
 * @param {number} [input.canaryPercent=0] 0–100
 * @returns {string}
 */
function selectTryOnPromptVersion({ jobId, active, canary, canaryPercent = 0 }) {
  if (canary && canary !== active && canaryPercent > 0 && bucketOf(jobId) < canaryPercent) return canary;
  return active;
}

/** Short, stable fingerprint of the exact text sent; identifies a prompt without logging it. */
function promptHash(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

module.exports = {
  TRYON_PROMPT_IDS,
  PHOTO_CHECK_PROMPT_IDS,
  LATEST_TRYON_PROMPT,
  LATEST_PHOTO_CHECK_PROMPT,
  getTryOnPrompt,
  getPhotoCheckPrompt,
  selectTryOnPromptVersion,
  promptHash,
};
