require('../helpers/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');

function loadConfig(env) {
  const keys = ['GCS_BUCKET', 'GCS_UPLOAD_BUCKET', 'GCS_RESULTS_BUCKET'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  // Empty, not deleted: config calls dotenv, which would refill a deleted key
  // from a developer's real .env. dotenv never overrides an existing key.
  for (const k of keys) process.env[k] = '';
  Object.assign(process.env, env);
  const path = require.resolve('../../src/config');
  delete require.cache[path];
  try {
    return require('../../src/config');
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    delete require.cache[path];
  }
}

test('GCS_BUCKET alone fills both the upload and results bucket', () => {
  const { gcp } = loadConfig({ GCS_BUCKET: 'aeza-vton' });
  assert.equal(gcp.uploadBucket, 'aeza-vton');
  assert.equal(gcp.resultsBucket, 'aeza-vton');
});

test('an explicit upload or results bucket wins over GCS_BUCKET', () => {
  const { gcp } = loadConfig({
    GCS_BUCKET: 'aeza-vton',
    GCS_UPLOAD_BUCKET: 'legacy-uploads',
    GCS_RESULTS_BUCKET: 'legacy-results',
  });
  assert.equal(gcp.uploadBucket, 'legacy-uploads');
  assert.equal(gcp.resultsBucket, 'legacy-results');
});

test('the two-bucket setup still works unchanged', () => {
  const { gcp } = loadConfig({ GCS_UPLOAD_BUCKET: 'u', GCS_RESULTS_BUCKET: 'r' });
  assert.equal(gcp.uploadBucket, 'u');
  assert.equal(gcp.resultsBucket, 'r');
});
