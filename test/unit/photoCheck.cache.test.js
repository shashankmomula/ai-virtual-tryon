const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { checkPhotoCached, cacheKey } = require('../../src/services/photoCheck.service');
const { makeFacts } = require('../helpers/facts');

function fakeStorage(initial = {}) {
  const objects = { ...initial };
  return {
    objects,
    readUploadJson: async (key) => objects[key] ?? null,
    writeUploadJson: async (key, data) => {
      objects[key] = data;
    },
  };
}

test('the first check is stored; the second for the same photo is read back', async () => {
  const storage = fakeStorage();
  let calls = 0;
  const check = async () => {
    calls += 1;
    return { facts: makeFacts({ outerLayers: ['black wool coat'] }), model: 'm', promptVersion: 'p', costUsd: 0.001, durationMs: 2000 };
  };
  const photo = Buffer.from('photo bytes');

  const first = await checkPhotoCached(photo, { storage, check });
  await new Promise((resolve) => setImmediate(resolve));
  const second = await checkPhotoCached(photo, { storage, check });

  assert.equal(calls, 1);
  assert.equal(first.cached, undefined);
  assert.equal(second.cached, true);
  assert.deepEqual(second.facts.outerLayers, ['black wool coat']);
  assert.equal(second.costUsd, 0);
  assert.ok(cacheKey(photo).startsWith('photo-facts/'));
  assert.notEqual(cacheKey(photo), cacheKey(Buffer.from('another photo')));
});

test('a broken cache only costs one more check', async () => {
  const storage = {
    readUploadJson: async () => {
      throw Object.assign(new Error('gcs down'), { code: 503 });
    },
    writeUploadJson: async () => {
      throw new Error('gcs down');
    },
  };
  const result = await checkPhotoCached(Buffer.from('x'), {
    storage,
    check: async () => ({ facts: makeFacts(), model: 'm', promptVersion: 'p' }),
  });
  assert.equal(result.facts.personFound, true);
});
