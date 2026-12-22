const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const sharp = require('sharp');
const config = require('../../src/config');
const openrouter = require('../../src/services/openrouter.service');
const { checkPhoto, checkPhotoCached } = require('../../src/services/photoCheck.service');
const AGE_CHECK = require('../../src/tryon/prompts/age-check-v1');

// A photo-check answer with every field; `apparent_minor` set per test.
const answer = (minor) => ({
  person_found: true, people: 1, target: '', facing: 'front', framing: 'half',
  visible: { upper: true, legs: false, feet: false }, subject_too_small: false, too_dark: false, blurry: false,
  gender: { value: 'woman', confidence: 'high' }, apparent_minor: minor, bw_photo: false, top_length: 'regular',
  long_top_over_bottoms: false, outer_layers: [], keep_items: [], top_under_layer_visible: false,
  lowest_visible: 'waist', photo_rotated: false,
});

const original = openrouter.describeImageAsJson;
const originalConfirm = config.photoCheck.confirmMinors;
afterEach(() => {
  openrouter.describeImageAsJson = original;
  config.photoCheck.confirmMinors = originalConfirm;
});

/** Stubs the two vision calls: the photo check, then (if asked) the age check. */
function stubCalls({ photoMinor, ageMinor, ageError = null }) {
  const calls = [];
  openrouter.describeImageAsJson = async ({ prompt }) => {
    const isAge = prompt === AGE_CHECK.text;
    calls.push(isAge ? 'age' : 'photo');
    if (isAge && ageError) throw Object.assign(new Error('no output'), { code: ageError });
    return { json: isAge ? { apparent_minor: ageMinor } : answer(photoMinor), costUsd: 0.001, durationMs: 5 };
  };
  return calls;
}

const photo = () => sharp({ create: { width: 64, height: 96, channels: 3, background: '#888' } }).jpeg().toBuffer();

test('an adult answer from the photo check needs no second look', async () => {
  const calls = stubCalls({ photoMinor: false });
  const r = await checkPhoto(await photo());
  assert.deepEqual(calls, ['photo']);
  assert.equal(r.facts.apparentMinor, false);
  assert.equal(r.ageCheckVersion, null);
});

test('an under-18 answer is cleared only when the age check says adult (audit 29 Nov, issue 8)', async () => {
  const calls = stubCalls({ photoMinor: true, ageMinor: false });
  const r = await checkPhoto(await photo());
  assert.deepEqual(calls, ['photo', 'age']);
  assert.equal(r.facts.apparentMinor, false);
  assert.equal(r.ageCheckVersion, 'age-check-v1');
  assert.equal(r.facts.lowestVisible, 'waist', 'the other answers are untouched');
});

test('both saying under 18 still refuses', async () => {
  stubCalls({ photoMinor: true, ageMinor: true });
  assert.equal((await checkPhoto(await photo())).facts.apparentMinor, true);
});

test('a failed age check keeps the under-18 answer (fails closed)', async () => {
  stubCalls({ photoMinor: true, ageError: 'provider_no_output' });
  assert.equal((await checkPhoto(await photo())).facts.apparentMinor, true);
});

test('PHOTO_CHECK_CONFIRM_MINORS=false refuses on the photo check alone, as before', async () => {
  config.photoCheck.confirmMinors = false;
  const calls = stubCalls({ photoMinor: true, ageMinor: false });
  assert.equal((await checkPhoto(await photo())).facts.apparentMinor, true);
  assert.deepEqual(calls, ['photo']);
});

test('an under-18 answer cached before the age check is checked again; a confirmed one is not', async () => {
  const objects = {};
  const storage = {
    readUploadJson: async (key) => objects[key] ?? null,
    writeUploadJson: async (key, data) => { objects[key] = data; },
  };
  const bytes = await photo();
  let checks = 0;
  const check = async () => {
    checks += 1;
    return { facts: { apparentMinor: false }, model: 'm', promptVersion: 'p', ageCheckVersion: 'age-check-v1' };
  };
  const { cacheKey } = require('../../src/services/photoCheck.service');
  objects[cacheKey(bytes)] = { facts: { apparentMinor: true }, model: 'm', promptVersion: 'p' }; // written by the 29 Nov build

  const first = await checkPhotoCached(bytes, { storage, check });
  assert.equal(checks, 1);
  assert.equal(first.facts.apparentMinor, false);
  await new Promise((resolve) => setImmediate(resolve));

  objects[cacheKey(bytes)] = { facts: { apparentMinor: true }, model: 'm', promptVersion: 'p', ageCheckVersion: 'age-check-v1' };
  const second = await checkPhotoCached(bytes, { storage, check });
  assert.equal(checks, 1, 'a confirmed under-18 answer is read from the cache');
  assert.equal(second.facts.apparentMinor, true);
});
