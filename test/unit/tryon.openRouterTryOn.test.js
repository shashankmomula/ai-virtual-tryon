const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { runOpenRouterTryOn } = require('../../src/tryon/openRouterTryOn');
const { AppError } = require('../../src/utils/errors');
const { makeFacts } = require('../helpers/facts');

const MODELS = { seedream: 'sd-flash', gpt: 'gpt-image', seedreamFallback: 'sd-55' };
const TSHIRT = { productCategory: 'T-Shirts', productType: null, title: 'Graphic Tee', bodyPartTag: 'top', fabric: ['Cotton'], fit: null };

/**
 * Fake dependencies. `models` maps a model id to what its call does:
 * 'ok', or an error code to throw. `clock` advances by `step` ms per call.
 */
function harness({ facts = makeFacts(), checkFails = false, models = {}, budget = 150_000, step = 1_000 } = {}) {
  const calls = { generate: [], download: [], upload: null, logs: [] };
  let t = 0;
  const logger = {
    child: () => logger,
    info: (obj, msg) => calls.logs.push(['info', msg, obj]),
    warn: (obj, msg) => calls.logs.push(['warn', msg, obj]),
    debug: (obj, msg) => calls.logs.push(['debug', msg, obj]),
  };
  const deps = {
    config: {
      openrouter: { jobBudgetMs: budget, imageTimeoutMs: 120_000, models: MODELS },
      prompts: { tryOn: 'tryon-v1', tryOnCanary: '', tryOnCanaryPercent: 0 },
    },
    logger,
    now: () => (t += step),
    storage: {
      downloadFromGCS: async (uri) => {
        calls.download.push(uri);
        return Buffer.from(uri);
      },
      uploadResult: async (args) => {
        calls.upload = args;
        return `gs://bucket/results/${args.jobId}/tryon_0.png`;
      },
    },
    checkPhoto: async () => {
      if (checkFails) throw new AppError('down', 502, 'provider_unavailable');
      return { facts, promptVersion: 'photo-check-v1', model: 'gemini' };
    },
    imagePrep: {
      preparePersonImage: async () => ({ dataUrl: 'data:person', aspectRatio: '3:4', padding: null }),
      cropBack: async (buffer) => buffer,
    },
    openrouter: {
      generateImage: async (input) => {
        calls.generate.push(input);
        const outcome = models[input.model] ?? 'ok';
        if (outcome !== 'ok') throw new AppError(`${input.model} failed`, 502, outcome);
        return { buffer: Buffer.from('image'), mediaType: 'image/png', costUsd: 0.02, durationMs: 15_000 };
      },
    },
  };
  return { deps, calls };
}

const JOB = { jobId: 'job-1', personRef: 'gs://b/tryon/users/u/persons/p.jpg', garmentRef: 'gs://b/garments/front.png' };
const record = (calls) => calls.logs.find(([, msg]) => msg === 'Try-on generation record')?.[2].generation;

test('default route: Seedream with the front ghost, result stored with its record', async () => {
  const { deps, calls } = harness();
  const product = { frontUri: 'gs://b/garments/f.png', backUri: 'gs://b/garments/b.png', context: TSHIRT };
  const { resultUrl } = await runOpenRouterTryOn({ ...JOB, product }, deps);

  assert.equal(resultUrl, 'gs://bucket/results/job-1/tryon_0.png');
  assert.equal(calls.generate.length, 1);
  assert.equal(calls.generate[0].model, 'sd-flash');
  assert.equal(calls.generate[0].aspectRatio, '3:4');
  assert.equal(calls.generate[0].references.length, 2, 'person + front ghost');
  assert.ok(calls.download.includes('gs://b/garments/f.png'));
  assert.ok(!calls.download.includes('gs://b/garments/b.png'), 'a front photo never sends the back');

  assert.equal(calls.upload.metadata.prompt_version, 'tryon-v1');
  assert.equal(calls.upload.metadata.route_rule, 'default');
  assert.equal(calls.upload.metadata.model, 'sd-flash');
  assert.equal(record(calls).outcome, 'completed');
});

test('an open jacket goes to GPT; a refusal falls back to Seedream and both attempts are recorded', async () => {
  const { deps, calls } = harness({
    facts: makeFacts({ outerLayers: ['open denim jacket'] }),
    models: { 'gpt-image': 'provider_safety_block' },
  });
  await runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps);
  assert.deepEqual(calls.generate.map((c) => c.model), ['gpt-image', 'sd-flash']);
  assert.match(calls.generate[0].prompt, /Layer order from the body out/);
  const done = record(calls);
  assert.deepEqual(done.attempts.map((a) => a.outcome), ['provider_safety_block', 'ok']);
  assert.equal(done.model, 'sd-flash');
});

test('a back view sends front and back ghosts, in that order', async () => {
  const { deps, calls } = harness({ facts: makeFacts({ facing: 'back' }) });
  const product = { frontUri: 'gs://b/f.png', backUri: 'gs://b/b.png', context: TSHIRT };
  await runOpenRouterTryOn({ ...JOB, product }, deps);
  assert.deepEqual(calls.download.slice(1), ['gs://b/f.png', 'gs://b/b.png']);
  assert.equal(calls.generate[0].references.length, 3);
});

test('without product extras (an older backend), the job row\'s garment is used', async () => {
  const { deps, calls } = harness();
  await runOpenRouterTryOn({ ...JOB, product: null }, deps);
  assert.ok(calls.download.includes(JOB.garmentRef));
});

test('every model failing fails the job with the last model\'s code, record logged as failed', async () => {
  const { deps, calls } = harness({ models: { 'sd-flash': 'provider_unavailable', 'sd-55': 'provider_quota' } });
  await assert.rejects(runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps), (err) => err.code === 'provider_quota');
  assert.equal(calls.upload, null);
  const done = record(calls);
  assert.equal(done.outcome, 'failed');
  assert.equal(done.errorCode, 'provider_quota');
});

test('out of credit stops at once: other models share the same key', async () => {
  const { deps, calls } = harness({ models: { 'sd-flash': 'provider_billing' } });
  await assert.rejects(runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps), (err) => err.code === 'provider_billing');
  assert.equal(calls.generate.length, 1);
});

test('no model is started once the job budget is spent', async () => {
  // Each clock read moves 60 s: the first attempt starts, the fallback would not fit.
  const { deps, calls } = harness({ models: { 'sd-flash': 'provider_unavailable' }, budget: 150_000, step: 60_000 });
  await assert.rejects(runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps));
  assert.equal(calls.generate.length, 1);
  assert.ok(calls.generate[0].timeoutMs <= 120_000);
});

test('a refused route never calls a model', async () => {
  const { deps, calls } = harness({ facts: makeFacts({ visible: { upper: true, legs: false, feet: false }, framing: 'half' }) });
  const trousers = { ...TSHIRT, productCategory: 'Trousers', title: 'Chinos', bodyPartTag: 'bottom' };
  await assert.rejects(
    runOpenRouterTryOn({ ...JOB, product: { context: trousers } }, deps),
    (err) => err.code === 'route_needs_full_body'
  );
  assert.equal(calls.generate.length, 0);
});

test('if the photo check is down, the try-on still runs on the default route', async () => {
  const { deps, calls } = harness({ checkFails: true });
  await runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps);
  assert.equal(calls.generate.length, 1);
  assert.equal(calls.upload.metadata.route_rule, 'default');
  assert.equal(calls.upload.metadata.photo_check_prompt_version, undefined);
});

test('the prompt is logged only at debug level', async () => {
  const { deps, calls } = harness();
  await runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps);
  const withPrompt = calls.logs.filter(([, , obj]) => typeof obj?.prompt === 'string');
  assert.deepEqual(withPrompt.map(([level]) => level), ['debug']);
});

test('the layer choice reaches the router, the prompt and the record', async () => {
  const { deps, calls } = harness({ facts: makeFacts({ outerLayers: ['olive jacket'] }) });
  deps.config.prompts.tryOn = 'tryon-v2';
  await runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT }, options: { layerChoice: 'remove' } }, deps);
  assert.equal(record(calls).rule, 'outer_layer_removed');
  assert.equal(calls.generate[0].model, 'sd-flash');
  assert.match(calls.generate[0].prompt, /Take off the olive jacket/);
  assert.equal(calls.upload.metadata.route_rule, 'outer_layer_removed');
});

test('a closed coat with no choice keeps the coat and records the notice', async () => {
  const { deps, calls } = harness({ facts: makeFacts({ outerLayers: ['black wool coat'], outerLayerClosed: true }) });
  deps.config.prompts.tryOn = 'tryon-v2';
  await runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps);
  assert.equal(record(calls).rule, 'closed_outer_layer');
  assert.equal(record(calls).notice, 'mostly_covered_by_layer');
  assert.equal(calls.upload.metadata.route_notice, 'mostly_covered_by_layer');
});

test('a sideways photo fails the job with route_photo_rotated and calls no model', async () => {
  const { deps, calls } = harness({ facts: makeFacts({ photoRotated: true }) });
  deps.config.prompts.tryOn = 'tryon-v2';
  await assert.rejects(runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps), (err) => err.code === 'route_photo_rotated' && err.statusCode === 422);
  assert.equal(calls.generate.length, 0);
});

test('a head-and-shoulders photo gets the frame-cut line in its prompt', async () => {
  const { deps, calls } = harness({ facts: makeFacts({ framing: 'closeup', lowestVisible: 'chest', visible: { upper: true, legs: false, feet: false } }) });
  deps.config.prompts.tryOn = 'tryon-v2';
  await runOpenRouterTryOn({ ...JOB, product: { context: TSHIRT } }, deps);
  assert.match(calls.generate[0].prompt, /its bottom edge cuts the person off at the chest/);
  assert.equal(calls.generate[0].model, 'sd-flash');
});
