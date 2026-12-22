const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { parseProductExtras } = require('../../src/tryon/productExtras');

test('a caller that sends none of the fields gets null (today\'s behaviour)', () => {
  assert.equal(parseProductExtras({ productGcsUri: 'gs://b/x.png' }), null);
  assert.equal(parseProductExtras(undefined), null);
});

test('parses both ghosts and the catalogue context', () => {
  const extras = parseProductExtras({
    productFrontGcsUri: 'gs://b/garments/f.png',
    productBackGcsUri: 'gs://b/garments/b.png',
    productContext: JSON.stringify({
      productCategory: ' T-Shirts ',
      title: 'Graphic Tee',
      fabric: ['Cotton', 7, ''],
      fit: 'Oversized',
      extra: 'dropped',
    }),
  });
  assert.equal(extras.frontUri, 'gs://b/garments/f.png');
  assert.equal(extras.backUri, 'gs://b/garments/b.png');
  assert.deepEqual(extras.context, {
    productCategory: 'T-Shirts',
    productType: null,
    title: 'Graphic Tee',
    bodyPartTag: null,
    fabric: ['Cotton'],
    fit: 'Oversized',
  });
});

test('malformed fields are a 400, never silently ignored', () => {
  const rejects = (body, pattern) =>
    assert.throws(() => parseProductExtras(body), (err) => err.statusCode === 400 && pattern.test(err.message));
  rejects({ productFrontGcsUri: 'https://cdn.example.com/f.png' }, /productFrontGcsUri must be a gs:\/\/ URI/);
  rejects({ productBackGcsUri: 'gs://' }, /productBackGcsUri/);
  rejects({ productContext: '{not json' }, /must be JSON/);
  rejects({ productContext: '[1,2]' }, /JSON object/);
});

test('long text is capped', () => {
  const { context } = parseProductExtras({ productContext: JSON.stringify({ title: 'x'.repeat(500) }) });
  assert.equal(context.title.length, 200);
});

test('layerChoice: keep, remove or absent; anything else is a caller bug', () => {
  const { parseTryOnOptions } = require('../../src/tryon/productExtras');
  assert.equal(parseTryOnOptions({}), null);
  assert.equal(parseTryOnOptions({ layerChoice: '' }), null);
  assert.deepEqual(parseTryOnOptions({ layerChoice: 'remove' }), { layerChoice: 'remove' });
  assert.deepEqual(parseTryOnOptions({ layerChoice: 'keep' }), { layerChoice: 'keep' });
  assert.throws(() => parseTryOnOptions({ layerChoice: 'off' }), /layerChoice/);
});
