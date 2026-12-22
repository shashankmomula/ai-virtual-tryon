const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { isOwnPersonCopy } = require('../../src/services/storage.service');

// test/helpers/env.js sets GCS_UPLOAD_BUCKET=vton-uploads-test.
test('our own person/ copy in the upload bucket is deletable', () => {
  assert.equal(isOwnPersonCopy('gs://vton-uploads-test/person/2026-10-18/abc.jpg'), true);
});

test("the caller's photo, garments and results are never ours to delete", () => {
  assert.equal(isOwnPersonCopy('gs://tryon-images-production/tryon/users/u1/persons/me.jpg'), false);
  assert.equal(isOwnPersonCopy('gs://vton-uploads-test/product/2026-10-18/g.jpg'), false);
  assert.equal(isOwnPersonCopy('gs://vton-results-test/results/j1/sample_0.png'), false);
  assert.equal(isOwnPersonCopy('not-a-uri'), false);
  assert.equal(isOwnPersonCopy(undefined), false);
});
