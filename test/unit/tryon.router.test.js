const { test } = require('node:test');
const assert = require('node:assert/strict');
const { routeTryOn, layerQuestion } = require('../../src/tryon/router');
const { detectCategory } = require('../../src/tryon/categories');
const { makeFacts } = require('../helpers/facts');

const tee = detectCategory({ productCategory: 'T-Shirts', title: 'Graphic Tee' });
const trousers = detectCategory({ productCategory: 'Trousers' });
const jacket = detectCategory({ productCategory: 'Jackets' });

const route = (category, facts, hasBackImage = true, layerChoice = null) =>
  routeTryOn({ category, facts: makeFacts(facts), hasBackImage, layerChoice });
const lineKeys = (r) => r.lines.map((l) => l.key);

test('default: Seedream, front image only, no extra lines', () => {
  const r = route(tee, {});
  assert.equal(r.decision, 'generate');
  assert.equal(r.rule, 'default');
  assert.deepEqual(r.models, ['seedream', 'seedreamFallback']);
  assert.deepEqual(r.images, ['front']);
  assert.deepEqual(r.lines, []);
});

test('not offered, an apparent minor, or missing legs never reach a model', () => {
  assert.equal(route(detectCategory({ productCategory: 'Swimwear' }), {}).decision, 'refuse');
  assert.equal(route(tee, { apparentMinor: true }).decision, 'refuse');
  const waistUp = { framing: 'half', visible: { upper: true, legs: false, feet: false } };
  assert.equal(route(trousers, waistUp).decision, 'needs_full_body');
  assert.equal(route(tee, waistUp).decision, 'generate');
  assert.equal(route(detectCategory({ productCategory: 'Sneakers' }), { visible: { upper: true, legs: true, feet: false } }).decision, 'needs_full_body');
});

test('an open jacket over the top goes to GPT with the layer-order line', () => {
  const r = route(tee, { outerLayers: ['open denim jacket'] });
  assert.equal(r.rule, 'outer_layer');
  assert.deepEqual(r.models, ['gpt', 'seedream']);
  assert.deepEqual(r.lines, [{ key: 'layerOrder', params: { layer: 'open denim jacket' } }]);
});

test('a jacket product never gets "keep the outer layer" (report v5 caveat)', () => {
  const r = route(jacket, { outerLayers: ['black blazer'] });
  assert.equal(r.rule, 'default');
  assert.ok(!lineKeys(r).includes('layerOrder'));
});

test('back view: Seedream with front and back images', () => {
  const r = route(tee, { facing: 'back' });
  assert.equal(r.rule, 'back_view');
  assert.deepEqual(r.models[0], 'seedream');
  assert.deepEqual(r.images, ['front', 'back']);
  assert.deepEqual(route(tee, { facing: 'back' }, false).images, ['front']);
});

test('back view with a jacket: front image only and the hidden line', () => {
  const r = route(tee, { facing: 'back', outerLayers: ['denim jacket'] });
  assert.equal(r.rule, 'back_under_outer_layer');
  assert.deepEqual(r.images, ['front']);
  assert.deepEqual(lineKeys(r), ['hiddenUnderLayer']);
  assert.equal(r.models[0], 'seedream');
});

test('close-up stays on Seedream with the tight-crop line', () => {
  const r = route(tee, { framing: 'closeup', visible: { upper: true, legs: false, feet: false } });
  assert.equal(r.rule, 'closeup');
  assert.equal(r.models[0], 'seedream');
  assert.deepEqual(lineKeys(r), ['keepCrop']);
});

test('crop top to a regular top goes to GPT; to another crop top it does not', () => {
  assert.equal(route(tee, { topLength: 'crop' }).rule, 'crop_to_regular');
  assert.equal(route(tee, { topLength: 'crop' }).models[0], 'gpt');
  const cropTop = detectCategory({ productCategory: 'Tops', title: 'Cropped Cami' });
  assert.equal(route(cropTop, { topLength: 'crop' }).rule, 'default');
});

test('bottoms under a long kurta use the two-parts line on Seedream', () => {
  const r = route(trousers, { longTopOverBottoms: true, topLength: 'long' });
  assert.equal(r.rule, 'bottoms_under_long_top');
  assert.deepEqual(lineKeys(r), ['twoParts']);
});

test('additive lines stack on any route', () => {
  const r = route(tee, {
    facing: 'back',
    outerLayers: ['jacket'],
    bwPhoto: true,
    keepItems: ['shoulder bag strap'],
    people: 2,
    target: 'man on the left',
  });
  assert.deepEqual(lineKeys(r), ['hiddenUnderLayer', 'blackAndWhite', 'keepItems', 'onlyTarget']);
});

test('an item of the product\'s own kind is replaced, not kept', () => {
  const dupatta = detectCategory({ productCategory: 'Dupattas' });
  const r = route(dupatta, { keepItems: ['dupatta over shoulders', 'shoulder bag strap'] });
  assert.deepEqual(r.lines, [{ key: 'keepItems', params: { items: ['shoulder bag strap'] } }]);
});

// ── Layer choice (router-v2, beta acceptance test 28 Nov 2026) ─────────────

test('"keep" is the default: no choice routes exactly like keep', () => {
  for (const facts of [
    { outerLayers: ['open denim jacket'] },
    { outerLayers: ['black wool coat'], outerLayerClosed: true },
    { facing: 'back', outerLayers: ['olive jacket'] },
  ]) {
    assert.deepEqual(route(tee, facts), route(tee, facts, true, 'keep'));
  }
});

test('a closed coat keeps the coat on Seedream, with the closed line and a "mostly covered" notice', () => {
  const r = route(tee, { outerLayers: ['black wool coat'], outerLayerClosed: true });
  assert.equal(r.rule, 'closed_outer_layer');
  assert.deepEqual(r.models, ['seedream', 'seedreamFallback']);
  assert.deepEqual(r.lines, [{ key: 'layerClosed', params: { layer: 'black wool coat' } }]);
  assert.equal(r.notice, 'mostly_covered_by_layer');
});

test('an open jacket kept: GPT layer order, nothing to warn about', () => {
  const r = route(tee, { outerLayers: ['open denim jacket'] }, true, 'keep');
  assert.equal(r.rule, 'outer_layer');
  assert.equal(r.notice, null);
});

test('back + jacket kept: the tee is hidden, and the shopper is told', () => {
  const r = route(tee, { facing: 'back', outerLayers: ['olive jacket'] });
  assert.equal(r.rule, 'back_under_outer_layer');
  assert.equal(r.notice, 'hidden_under_layer');
});

test('"remove" takes the jacket off on Seedream, front and back', () => {
  const front = route(tee, { outerLayers: ['black wool coat'], outerLayerClosed: true }, true, 'remove');
  assert.equal(front.rule, 'outer_layer_removed');
  assert.deepEqual(front.models, ['seedream', 'seedreamFallback']);
  assert.deepEqual(front.images, ['front']);
  assert.deepEqual(front.lines, [{ key: 'removeLayer', params: { layer: 'black wool coat' } }]);
  assert.equal(front.notice, null);

  const back = route(tee, { facing: 'back', outerLayers: ['olive jacket'] }, true, 'remove');
  assert.equal(back.rule, 'back_outer_layer_removed');
  assert.deepEqual(back.images, ['front', 'back'], 'the back print shows once the jacket is off');
  assert.deepEqual(lineKeys(back), ['removeLayer', 'backView']);
  assert.equal(back.notice, null);
});

test('"remove" never applies to a jacket product or a photo without a layer', () => {
  assert.equal(route(jacket, { outerLayers: ['grey hoodie'] }, true, 'remove').rule, 'default');
  assert.equal(route(tee, {}, true, 'remove').rule, 'default');
});

test('bottoms under a long kurta carry the "covered" notice', () => {
  assert.equal(route(trousers, { longTopOverBottoms: true, topLength: 'long' }).notice, 'covered_by_long_top');
  assert.equal(route(tee, {}).notice, null);
});

test('the layer question is asked only for a top on a photo with a layer', () => {
  assert.deepEqual(layerQuestion({ category: tee, facts: makeFacts({ outerLayers: ['black wool coat'], outerLayerClosed: true }) }), {
    layer: 'black wool coat', closed: true, facing: 'front',
  });
  assert.equal(layerQuestion({ category: tee, facts: makeFacts() }), null);
  assert.equal(layerQuestion({ category: jacket, facts: makeFacts({ outerLayers: ['olive jacket'] }) }), null);
  assert.equal(layerQuestion({ category: trousers, facts: makeFacts({ outerLayers: ['olive jacket'] }) }), null);
});

// ── Cut-off and rotated photos (beta row 2, 28 Nov 2026) ───────────────────

test('a sideways photo is rejected before any rule, even with a layer', () => {
  const r = route(tee, { photoRotated: true, outerLayers: ['olive jacket'] });
  assert.equal(r.decision, 'reject_photo');
  assert.equal(r.rule, 'photo_rotated');
  assert.deepEqual(r.models, []);
});

test('a close-up cut at the shoulders or chest gets the frame-cut line, on any route', () => {
  for (const part of ['shoulders', 'chest']) {
    const r = route(tee, { lowestVisible: part, framing: 'closeup', visible: { upper: true, legs: false, feet: false } });
    assert.deepEqual(r.lines.find((l) => l.key === 'frameCut'), { key: 'frameCut', params: { part } }, part);
  }
  const back = route(tee, { facing: 'back', framing: 'closeup', lowestVisible: 'shoulders', visible: { upper: true, legs: false, feet: false } });
  assert.equal(back.rule, 'back_view');
  assert.deepEqual(lineKeys(back), ['backView', 'frameCut'], 'the back view is cut too (beta #41)');
});

test('no frame-cut line for a waist or hip cut (router-v3: it cut the sleeves of a top, audit 29 Nov)', () => {
  const halfUp = { framing: 'half', visible: { upper: true, legs: false, feet: false } };
  for (const part of ['waist', 'hips']) {
    assert.ok(!lineKeys(route(tee, { ...halfUp, lowestVisible: part })).includes('frameCut'), part);
    assert.ok(!lineKeys(route(tee, { ...halfUp, facing: 'back', lowestVisible: part })).includes('frameCut'), `back ${part}`);
  }
});

test('no frame-cut line when the framing disagrees: "shoulders" on a full-length photo', () => {
  assert.ok(!lineKeys(route(tee, { framing: 'full', lowestVisible: 'shoulders' })).includes('frameCut'));
  assert.ok(!lineKeys(route(tee, { framing: 'half', lowestVisible: 'chest' })).includes('frameCut'));
});

test('no frame-cut line for a full-length photo, an unknown cut, or an accessory', () => {
  assert.ok(!lineKeys(route(tee, { lowestVisible: 'feet' })).includes('frameCut'));
  assert.ok(!lineKeys(route(tee, { lowestVisible: 'knees' })).includes('frameCut'));
  assert.ok(!lineKeys(route(tee, { lowestVisible: null })).includes('frameCut'));
  const sunglasses = detectCategory({ productCategory: 'Sunglasses' });
  assert.ok(!lineKeys(route(sunglasses, { framing: 'closeup', lowestVisible: 'shoulders' })).includes('frameCut'));
});
