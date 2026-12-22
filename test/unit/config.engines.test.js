require('../helpers/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const KEYS = [
  'VALIDATION_ENGINE',
  'OPENROUTER_API_KEY',
  'PHOTO_CHECK_BLOCK_MINORS',
  'PROMPT_VERSION',
  'PROMPT_VERSION_CANARY',
  'PROMPT_CANARY_PERCENT',
  'PHOTO_CHECK_PROMPT_VERSION',
  'YOLO_SERVICE_SECRET',
];

function loadConfig(env) {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  // Empty, not deleted: dotenv would refill a deleted key from a real .env.
  for (const k of KEYS) process.env[k] = '';
  Object.assign(process.env, env);
  const path = require.resolve('../../src/config');
  delete require.cache[path];
  try {
    return require('../../src/config');
  } finally {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    delete require.cache[path];
  }
}

test('validation defaults to the YOLO validator; the try-on always runs on OpenRouter', () => {
  const config = loadConfig({ OPENROUTER_API_KEY: 'k' });
  assert.equal(config.engines.validation, 'yolo');
  assert.equal(config.engines.tryOn, undefined);
  assert.equal(config.openrouter.apiKey, 'k');
  assert.equal(config.photoCheck.blockMinors, true);
});

test('the OpenRouter key is always required', () => {
  assert.throws(() => loadConfig({}), /OPENROUTER_API_KEY/);
  const config = loadConfig({ VALIDATION_ENGINE: 'llm', OPENROUTER_API_KEY: 'k', YOLO_SERVICE_SECRET: 's' });
  assert.equal(config.engines.validation, 'llm');
});

test('serving /validate requires the validator secret the backend signs with', () => {
  assert.throws(
    () => loadConfig({ VALIDATION_ENGINE: 'llm', OPENROUTER_API_KEY: 'k' }),
    /YOLO_SERVICE_SECRET \(required when VALIDATION_ENGINE is shadow or llm\)/
  );
  assert.doesNotThrow(() => loadConfig({ OPENROUTER_API_KEY: 'k' }));
});

test('an unknown setting value is refused at startup, not silently ignored', () => {
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: 'k', VALIDATION_ENGINE: 'yollo' }), /VALIDATION_ENGINE \(expected one of yolo \| shadow \| llm/);
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: 'k', PHOTO_CHECK_BLOCK_MINORS: 'yes' }), /PHOTO_CHECK_BLOCK_MINORS/);
});

test('prompt versions default to the latest registered and are checked at startup', () => {
  const config = loadConfig({ OPENROUTER_API_KEY: 'k' });
  assert.equal(config.prompts.tryOn, 'tryon-v2');
  assert.equal(config.prompts.tryOnCanary, '');
  assert.equal(config.prompts.tryOnCanaryPercent, 0);
  assert.equal(config.prompts.photoCheck, 'photo-check-v2');
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: 'k', PROMPT_VERSION: 'tryon-v9' }), /PROMPT_VERSION \(expected one of tryon-v1/);
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: 'k', PROMPT_VERSION_CANARY: 'v2' }), /PROMPT_VERSION_CANARY/);
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: 'k', PROMPT_CANARY_PERCENT: '150' }), /PROMPT_CANARY_PERCENT \(expected 0–100/);
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: 'k', PHOTO_CHECK_PROMPT_VERSION: 'x' }), /PHOTO_CHECK_PROMPT_VERSION/);
  // router-v2 asks for lines tryon-v1 does not have.
  assert.throws(() => loadConfig({ OPENROUTER_API_KEY: 'k', PROMPT_VERSION: 'tryon-v1' }), /tryon-v1 has no router line layerClosed, removeLayer/);
});

test('the minor gate can be turned off explicitly', () => {
  assert.equal(loadConfig({ OPENROUTER_API_KEY: 'k', PHOTO_CHECK_BLOCK_MINORS: 'false' }).photoCheck.blockMinors, false);
});
