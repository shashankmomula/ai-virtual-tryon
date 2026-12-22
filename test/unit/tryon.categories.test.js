const { test } = require('node:test');
const assert = require('node:assert/strict');
const { detectCategory, needsLegs } = require('../../src/tryon/categories');

const id = (product) => detectCategory(product).id;

test('raw catalogue strings that broke the Lab map to the right category (report v5, R2)', () => {
  assert.equal(id({ productCategory: 'Sarees' }), 'saree');
  assert.equal(id({ productCategory: 'Co-ord Sets' }), 'coord');
  assert.equal(id({ productCategory: 'Kurta' }), 'kurta');
  assert.equal(id({ productCategory: 'Kurtas' }), 'kurta');
  assert.equal(id({ productCategory: 'T-' }), 'tshirt');
  assert.equal(id({ productCategory: 'upper_body' }), 'top');
});

test('narrow types win over the broad ones that would catch them', () => {
  assert.equal(id({ productCategory: 'Kurta Sets' }), 'kurtaset');
  assert.equal(id({ productCategory: 'Jeans' }), 'jeans');
  assert.equal(id({ productCategory: 'T-Shirts' }), 'tshirt');
});

test('the title refines the catalogue category but never contradicts it', () => {
  assert.equal(id({ productCategory: 'Shirts', title: 'Oversized Graphic Tee' }), 'tshirt');
  assert.equal(id({ productCategory: 'Tops', title: 'Linen Co-ord' }), 'coord');
  // A top that mentions what it pairs with stays a top.
  assert.equal(id({ productCategory: 'Tops', title: 'Crop top to wear with jeans' }), 'top');
});

test('the body-part tag is the last resort, then "top"', () => {
  assert.equal(id({ bodyPartTag: 'bottom' }), 'trousers');
  assert.equal(id({ bodyPartTag: 'full_body' }), 'dress');
  assert.equal(id({}), 'top');
});

test('swimwear, innerwear, socks and braces are not offered; sports bras are', () => {
  assert.equal(detectCategory({ productCategory: 'Swimwear' }).notOffered, true);
  assert.equal(detectCategory({ productCategory: 'Innerwear' }).notOffered, true);
  assert.equal(detectCategory({ title: 'Cotton Ankle Socks' }).notOffered, true);
  assert.equal(detectCategory({ title: 'Posture Corrector' }).notOffered, true);
  const sportsBra = detectCategory({ productCategory: 'Sports Bra' });
  assert.equal(sportsBra.id, 'top');
  assert.equal(sportsBra.notOffered, undefined);
});

test('crop tops are recognised, so a regular top is not routed as one', () => {
  assert.equal(detectCategory({ productCategory: 'Tops', title: 'Ribbed Cropped Top' }).isCropTop, true);
  assert.equal(detectCategory({ productCategory: 'T-Shirts', title: 'Classic Tee' }).isCropTop, false);
});

test('bottoms and full-length pieces need the legs in the photo', () => {
  assert.equal(needsLegs(detectCategory({ productCategory: 'Trousers' })), true);
  assert.equal(needsLegs(detectCategory({ productCategory: 'Sarees' })), true);
  assert.equal(needsLegs(detectCategory({ productCategory: 'Shirts' })), false);
});
