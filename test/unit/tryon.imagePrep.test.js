const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
require('../helpers/env');
const { preparePersonImage, cropBack, closestAspectRatio, MODEL_ASPECT_RATIOS } = require('../../src/tryon/imagePrep');

const SEEDREAM = 'bytedance-seed/seedream-5-0-flash';

const solid = (width, height) =>
  sharp({ create: { width, height, channels: 3, background: { r: 120, g: 80, b: 60 } } }).jpeg().toBuffer();

async function sizeOf(dataUrlOrBuffer) {
  const buffer = Buffer.isBuffer(dataUrlOrBuffer)
    ? dataUrlOrBuffer
    : Buffer.from(dataUrlOrBuffer.split(',')[1], 'base64');
  const { width, height } = await sharp(buffer).metadata();
  return { width, height };
}

test('picks the closest supported ratio on a log scale, as the Lab does', () => {
  assert.equal(closestAspectRatio(1500, 2000, MODEL_ASPECT_RATIOS[SEEDREAM]).value, '3:4');
  assert.equal(closestAspectRatio(1080, 1920, MODEL_ASPECT_RATIOS[SEEDREAM]).value, '9:16');
  assert.equal(closestAspectRatio(2000, 1000, ['1:1', '2:1']).value, '2:1');
  assert.equal(closestAspectRatio(100, 100, undefined), null);
  // Decimal ratios parse; "auto" is skipped.
  assert.equal(closestAspectRatio(900, 1950, ['auto', '9:19.5', '1:1']).value, '9:19.5');
});

test('a normal phone photo is downsized to 2048 px and not padded', async () => {
  const sent = await preparePersonImage(await solid(3000, 4000), SEEDREAM);
  assert.deepEqual(await sizeOf(sent.dataUrl), { width: 1536, height: 2048 });
  assert.equal(sent.aspectRatio, '3:4');
  assert.equal(sent.padding, null);
});

test('a shape no model supports is padded to the closest ratio, keeping every original pixel', async () => {
  // GPT Image 2 has nothing near 0.40: 1:3 (0.33) is closer on a log scale
  // than 1:2 (0.5), so the photo grows in height, centred.
  const sent = await preparePersonImage(await solid(400, 1000), 'openai/gpt-image-2');
  assert.equal(sent.aspectRatio, '1:3');
  assert.deepEqual(await sizeOf(sent.dataUrl), { width: 400, height: 1200 });
  assert.deepEqual(sent.padding, { left: 0, right: 0, top: 100, bottom: 100 });
});

test('the output is cropped back to the original shape, at whatever size the model returned', async () => {
  const sent = { width: 500, height: 1000, padding: { left: 50, right: 50, top: 0, bottom: 0 } };
  // The model answered at twice the size it was sent.
  const cropped = await cropBack(await solid(1000, 2000), sent);
  assert.deepEqual(await sizeOf(cropped), { width: 800, height: 2000 });
});

test('nothing padded, nothing cropped', async () => {
  const output = await solid(10, 10);
  assert.equal(await cropBack(output, { padding: null }), output);
});

test('an unknown model gets no aspect ratio and no padding', async () => {
  const sent = await preparePersonImage(await solid(400, 1000), 'some/new-model');
  assert.equal(sent.aspectRatio, undefined);
  assert.equal(sent.padding, null);
});
