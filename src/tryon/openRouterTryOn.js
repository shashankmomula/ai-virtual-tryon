/**
 * One try-on on OpenRouter, start to finish, as the worker runs it:
 *
 *   person photo -> photo check -> category -> route -> versioned prompt
 *   -> model attempts (the route's fallback order, within the job budget)
 *   -> crop back -> results/<jobId>/ with the generation record as metadata
 *
 * Returns the result's gs:// URI, which the worker stores as result_url, so
 * the backend's polling, signing and history work unchanged.
 *
 * Dependencies are passed in (defaults are the real modules) so every branch
 * is unit-tested without network, storage or a model.
 */

const { AppError } = require('../utils/errors');
const { detectCategory } = require('./categories');
const { routeTryOn } = require('./router');
const { buildTryOnPrompt } = require('./promptBuilder');
const { selectTryOnPromptVersion } = require('./prompts');
const generationRecord = require('./generationRecord');

/** A model attempt needs at least this long to be worth starting. */
const MIN_ATTEMPT_MS = 20_000;

/**
 * Facts used when the photo check cannot run at generation time. The photo was
 * already accepted at upload (/validate) and again before submit, so this only
 * loses routing detail: the default route, front image. Never a refusal.
 */
const FALLBACK_FACTS = Object.freeze({
  personFound: true,
  people: 1,
  target: null,
  facing: 'front',
  framing: 'full',
  visible: Object.freeze({ upper: true, legs: true, feet: true }),
  subjectTooSmall: false,
  tooDark: false,
  blurry: false,
  gender: Object.freeze({ value: 'unclear', confidence: 'low' }),
  apparentMinor: false,
  bwPhoto: false,
  topLength: null,
  longTopOverBottoms: false,
  outerLayers: Object.freeze([]),
  outerLayerClosed: false,
  lowestVisible: null,
  photoRotated: false,
  keepItems: Object.freeze([]),
});

const MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function defaultDeps() {
  return {
    config: require('../config'),
    logger: require('../utils/logger'),
    storage: require('../services/storage.service'),
    openrouter: require('../services/openrouter.service'),
    // Cached per photo: the preflight question already checked it.
    checkPhoto: require('../services/photoCheck.service').checkPhotoCached,
    imagePrep: require('./imagePrep'),
    now: Date.now,
  };
}

async function gcsDataUrl(storage, uri) {
  const ext = (uri.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  const buffer = await storage.downloadFromGCS(uri);
  return `data:${MIME_BY_EXT[ext] || 'image/png'};base64,${buffer.toString('base64')}`;
}

/**
 * @param {object} input
 * @param {string} input.jobId
 * @param {string} input.personRef   gs:// URI of the person photo (job row)
 * @param {string} input.garmentRef  gs:// URI of the garment sent today (job row)
 * @param {import('./productExtras').ProductExtras|null} [input.product]  from the queue message
 * @param {{layerChoice?: 'keep'|'remove'|null}|null} [input.options]  the shopper's choices, from the queue message
 * @param {object} [deps]
 * @returns {Promise<{resultUrl: string}>}
 * @throws {AppError} with a stable code when no model produced an image
 */
async function runOpenRouterTryOn({ jobId, personRef, garmentRef, product = null, options = null }, deps = defaultDeps()) {
  const { config, logger, storage, openrouter, checkPhoto, imagePrep, now } = deps;
  const log = logger.child({ jobId, engine: 'openrouter' });
  const startedAt = now();
  const deadline = startedAt + config.openrouter.jobBudgetMs;

  // 1. The photo, and what is in it.
  const personBytes = await storage.downloadFromGCS(personRef);
  let check = null;
  try {
    check = await checkPhoto(personBytes);
  } catch (err) {
    log.warn({ code: err.code }, 'Photo check failed at generation; routing with default facts');
  }
  const facts = check?.facts ?? FALLBACK_FACTS;

  // 2. What is tried on, and how.
  const category = detectCategory(product?.context ?? {});
  const route = routeTryOn({
    category,
    facts,
    hasBackImage: Boolean(product?.backUri),
    layerChoice: options?.layerChoice ?? null,
  });
  if (route.decision !== 'generate') {
    log.warn({ rule: route.rule, decision: route.decision, category: category.id }, 'Try-on not generated');
    const code = {
      needs_full_body: 'route_needs_full_body',
      reject_photo: `route_${route.rule}`, // route_photo_rotated
    }[route.decision] || 'route_refused';
    throw new AppError(`Try-on not generated: ${route.rule}`, 422, code);
  }

  const version = selectTryOnPromptVersion({
    jobId,
    active: config.prompts.tryOn,
    canary: config.prompts.tryOnCanary,
    canaryPercent: config.prompts.tryOnCanaryPercent,
  });
  const prompt = buildTryOnPrompt({
    version,
    category,
    route,
    product: { fabric: product?.context?.fabric, fit: product?.context?.fit },
  });
  // The full prompt carries words read from the photo: debug level only.
  log.debug({ promptVersion: prompt.promptVersion, promptHash: prompt.promptHash, prompt: prompt.text }, 'Try-on prompt');

  // 3. Product images, in the order the prompt names them.
  const productUris = { front: product?.frontUri || garmentRef, back: product?.backUri };
  const productRefs = await Promise.all(route.images.map((side) => gcsDataUrl(storage, productUris[side])));

  // 4. Models in the route's order; the first image wins.
  let record = generationRecord.startGenerationRecord({
    jobId,
    prompt,
    route,
    categoryId: category.id,
    photoCheck: check,
    startedAt,
  });
  let image = null;
  let lastError = null;

  for (const modelRole of route.models) {
    const remaining = deadline - now();
    if (remaining < MIN_ATTEMPT_MS) {
      log.warn({ modelRole, remaining }, 'Job budget spent; not starting another model');
      break;
    }
    const model = config.openrouter.models[modelRole];
    const attemptStart = now();
    try {
      const sent = await imagePrep.preparePersonImage(personBytes, model);
      const generated = await openrouter.generateImage({
        model,
        prompt: prompt.text,
        references: [sent.dataUrl, ...productRefs],
        aspectRatio: sent.aspectRatio,
        timeoutMs: Math.min(config.openrouter.imageTimeoutMs, remaining),
      });
      image = { ...generated, buffer: await imagePrep.cropBack(generated.buffer, sent) };
      record = generationRecord.withAttempt(record, {
        modelRole, model, outcome: 'ok', durationMs: generated.durationMs, costUsd: generated.costUsd,
      });
      break;
    } catch (err) {
      lastError = err;
      record = generationRecord.withAttempt(record, {
        modelRole, model, outcome: err.code || 'internal_error', durationMs: now() - attemptStart,
      });
      log.warn({ modelRole, model, code: err.code }, 'Model attempt failed');
      // Out of credit is the key, not the model: every other model fails too.
      if (err.code === 'provider_billing') break;
    }
  }

  // 5. Store the result with its record, or fail with the last model's code.
  if (!image) {
    const code = lastError?.code || 'provider_unavailable';
    generationRecord.logGenerationRecord(log, generationRecord.finishGenerationRecord(record, {
      outcome: 'failed', errorCode: code, finishedAt: now(),
    }));
    throw new AppError(lastError?.message || 'No model produced a try-on', lastError?.statusCode || 502, code);
  }

  const finished = generationRecord.finishGenerationRecord(record, { outcome: 'completed', finishedAt: now() });
  const resultUrl = await storage.uploadResult({
    jobId,
    buffer: image.buffer,
    contentType: image.mediaType,
    metadata: generationRecord.toGcsMetadata(finished),
  });
  generationRecord.logGenerationRecord(log, finished);
  return { resultUrl };
}

module.exports = { runOpenRouterTryOn, FALLBACK_FACTS, MIN_ATTEMPT_MS };
