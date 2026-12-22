const sharp = require('sharp');
const config = require('../config');
const logger = require('../utils/logger');
const imageProcessing = require('./imageProcessing.service');
const openrouter = require('./openrouter.service');
const crypto = require('node:crypto');
const { photoFactsSchemaFor, normalizePhotoFacts } = require('../tryon/photoFacts');
const { getPhotoCheckPrompt } = require('../tryon/prompts');
const AGE_CHECK = require('../tryon/prompts/age-check-v1');

/**
 * Photo check: one vision call that reads a person photo and reports facts.
 *
 * It replaces the YOLO validator (layers L1–L7 and the Gemini L8 call) and is
 * the "photo check" the report v5 router needs. The verdict is built from the
 * facts in code (tryon/validatorResponse.js), never by the model.
 *
 * Fails closed: if the call fails, the caller gets the error and the photo is
 * not accepted, exactly as the backend treats a validator outage today.
 */

// 768 px on the long side is plenty to judge pose and clothing, and keeps the
// request small, which is what drives latency (the same choice as L8).
const MAX_SIDE_PX = 768;
const JPEG_QUALITY = 85;

/** Normalizes (HEIC, EXIF rotation, transparency) and downsizes the photo. */
async function toCheckImage(buffer) {
  const { buffer: normalized } = await imageProcessing.normalizeImage(buffer);
  const small = await sharp(normalized)
    .resize(MAX_SIDE_PX, MAX_SIDE_PX, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
  return `data:image/jpeg;base64,${small.toString('base64')}`;
}

/**
 * A second look when the photo check says the person may be under 18
 * (prompts/age-check-v1.js explains why). Only an explicit "adult" answer
 * clears it; a failed call keeps the under-18 answer, so the guard fails closed.
 *
 * @param {string} imageDataUrl
 * @returns {Promise<{minor: boolean, costUsd: number|null}>}
 */
async function confirmMinor(imageDataUrl) {
  const { model, timeoutMs } = config.photoCheck;
  try {
    const { json, costUsd } = await openrouter.describeImageAsJson({
      model,
      prompt: AGE_CHECK.text,
      imageDataUrl,
      schema: AGE_CHECK.schema,
      timeoutMs,
    });
    return { minor: json?.apparent_minor !== false, costUsd };
  } catch (err) {
    logger.warn({ code: err.code }, 'Age check failed; keeping the under-18 answer');
    return { minor: true, costUsd: null };
  }
}

/**
 * @param {Buffer} buffer raw bytes of the person photo, any accepted format
 * @returns {Promise<{facts: import('../tryon/photoFacts').PhotoFacts, model: string, promptVersion: string, ageCheckVersion: string|null, costUsd: number|null, durationMs: number}>}
 * @throws {AppError} bad_request for an unreadable image; a provider_* code when the check could not run
 */
async function checkPhoto(buffer) {
  imageProcessing.validateImage(buffer, 'personImage');
  const imageDataUrl = await toCheckImage(buffer);

  const { model, timeoutMs } = config.photoCheck;
  const prompt = getPhotoCheckPrompt(config.prompts.photoCheck);
  const { json, costUsd, durationMs } = await openrouter.describeImageAsJson({
    model,
    prompt: prompt.text,
    imageDataUrl,
    schema: photoFactsSchemaFor(prompt),
    timeoutMs,
  });

  let facts = normalizePhotoFacts(json);
  let totalCost = costUsd;
  let ageCheckVersion = null;
  if (facts.apparentMinor && config.photoCheck.confirmMinors) {
    const age = await confirmMinor(imageDataUrl);
    facts = { ...facts, apparentMinor: age.minor };
    ageCheckVersion = AGE_CHECK.id;
    if (age.costUsd != null) totalCost = (totalCost || 0) + age.costUsd;
  }
  // Facts only, never the image: enough to debug a verdict.
  logger.info(
    {
      model,
      promptVersion: prompt.id,
      durationMs,
      costUsd: totalCost,
      ageCheckVersion,
      apparentMinor: facts.apparentMinor,
      personFound: facts.personFound,
      people: facts.people,
      facing: facts.facing,
      framing: facts.framing,
      outerLayers: facts.outerLayers.length,
      outerLayerClosed: facts.outerLayerClosed,
      lowestVisible: facts.lowestVisible,
      photoRotated: facts.photoRotated,
    },
    'Photo check done'
  );
  return { facts, model, promptVersion: prompt.id, ageCheckVersion, costUsd: totalCost, durationMs };
}

/**
 * Where the facts for these exact bytes live: one object per photo, model and
 * prompt version, so a changed prompt or model never reads an old answer.
 */
function cacheKey(buffer) {
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const model = config.photoCheck.model.replace(/[^a-z0-9.-]+/gi, '_');
  return `photo-facts/${config.prompts.photoCheck}/${model}/${sha}.json`;
}

/**
 * checkPhoto, remembered per photo. The app asks the layer question before a
 * try-on (POST /api/tryon/preflight) and the worker routes the same photo a
 * few seconds later; both read one check, so the question and the route can
 * never disagree, and the job does not pay for a second call.
 *
 * The cache holds facts only (no image, no user id). It is best effort: a
 * cache that cannot be read or written just means one more check.
 *
 * @param {Buffer} buffer
 * @param {{storage?: object, check?: typeof checkPhoto}} [deps]
 */
async function checkPhotoCached(buffer, { storage = require('./storage.service'), check = checkPhoto } = {}) {
  const key = cacheKey(buffer);
  try {
    const cached = await storage.readUploadJson(key);
    // An under-18 answer cached before the age check existed is checked again.
    const unconfirmedMinor =
      cached?.facts?.apparentMinor !== false && config.photoCheck.confirmMinors && cached?.ageCheckVersion !== AGE_CHECK.id;
    if (cached?.facts && !unconfirmedMinor) return { ...cached, facts: normalizeCachedFacts(cached.facts), costUsd: 0, durationMs: 0, cached: true };
  } catch (err) {
    logger.warn({ code: err.code }, 'Photo-check cache unreadable; checking again');
  }
  const result = await check(buffer);
  storage
    .writeUploadJson(key, {
      facts: result.facts,
      model: result.model,
      promptVersion: result.promptVersion,
      ageCheckVersion: result.ageCheckVersion ?? null,
    })
    .catch((err) => logger.warn({ code: err.code }, 'Photo-check cache not written'));
  return result;
}

/** Cached facts went through normalizePhotoFacts once; re-check the shape cheaply. */
function normalizeCachedFacts(facts) {
  return { outerLayerClosed: false, lowestVisible: null, photoRotated: false, ...facts };
}

module.exports = { checkPhoto, checkPhotoCached, cacheKey, confirmMinor };
