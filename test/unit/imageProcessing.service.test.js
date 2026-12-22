const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

require('../helpers/env');
const imageProcessing = require('../../src/services/imageProcessing.service');

const IMAGES_DIR = path.join(__dirname, '..', '..', 'test-images');

// Sample photos are not committed (they are third-party images). Drop your own
// person and garment images into test-images/ to run these two tests.
const sampleFiles = fs.existsSync(IMAGES_DIR)
  ? fs.readdirSync(IMAGES_DIR).filter((f) => /\.(png|jpe?g|webp|avif|heic)$/i.test(f))
  : [];
const HEIC_SAMPLE = path.join(IMAGES_DIR, 'model-iphone.heic');

test('normalizeImage converts every sample format to JPEG', { skip: sampleFiles.length === 0 && 'no sample images in test-images/' }, async () => {
  const files = sampleFiles;

  for (const file of files) {
    const source = fs.readFileSync(path.join(IMAGES_DIR, file));
    const { buffer, mimeType } = await imageProcessing.normalizeImage(source);
    const meta = await sharp(buffer).metadata();

    assert.equal(mimeType, 'image/jpeg', `${file} should normalize to JPEG`);
    assert.equal(meta.format, 'jpeg', `${file} bytes should decode as JPEG`);
    assert.ok(!meta.hasAlpha, `${file} should have alpha flattened`);
  }
});

test('normalizeImage flattens transparency onto white, not black', async () => {
  const transparent = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer();

  const { buffer } = await imageProcessing.normalizeImage(transparent);
  const { data } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });

  // Fully transparent input should land on white after flattening.
  assert.ok(data[0] > 240 && data[1] > 240 && data[2] > 240, `expected white, got ${data.slice(0, 3)}`);
});

test('normalizeImage decodes a real HEIC file', { skip: !fs.existsSync(HEIC_SAMPLE) && 'no test-images/model-iphone.heic' }, async () => {
  const heic = fs.readFileSync(HEIC_SAMPLE);
  const { buffer, mimeType } = await imageProcessing.normalizeImage(heic);
  const meta = await sharp(buffer).metadata();

  assert.equal(mimeType, 'image/jpeg');
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 1440);
  assert.equal(meta.height, 960);
});

test('normalizeImage rejects non-image bytes as a 400', async () => {
  await assert.rejects(
    () => imageProcessing.normalizeImage(Buffer.from('this is definitely not an image')),
    (err) => err.statusCode === 400 && err.code === 'bad_request'
  );
});

test('normalizeImage rejects an accepted-decoder format not on the list', async () => {
  // sharp decodes GIF fine; the whitelist is what must turn it away.
  const gif = await sharp({
    create: { width: 8, height: 8, channels: 3, background: '#336699' },
  })
    .gif()
    .toBuffer();

  await assert.rejects(
    () => imageProcessing.normalizeImage(gif),
    (err) => err.statusCode === 400 && /Unsupported image format: gif/.test(err.message)
  );
});
