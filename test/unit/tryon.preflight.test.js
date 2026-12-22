const { test } = require('node:test');
const assert = require('node:assert/strict');
const { preflightFromFacts } = require('../../src/tryon/preflight');
const { makeFacts } = require('../helpers/facts');

const TEE = { context: { productCategory: 'T-Shirts', fabric: [] }, backUri: 'gs://b/back.png', frontUri: null };
const JACKET = { context: { productCategory: 'Jackets', fabric: [] }, backUri: null, frontUri: null };
const TROUSERS = { context: { productCategory: 'Trousers', fabric: [] }, backUri: null, frontUri: null };
const run = (facts, product = TEE) =>
  preflightFromFacts({ facts: makeFacts(facts), product, photoCheckPromptVersion: 'photo-check-v2' });

test('no layer, nothing to ask or tell', () => {
  assert.deepEqual(run({}), { decision: 'generate', rule: 'default', notice: null, layerQuestion: null, photoCheckPromptVersion: 'photo-check-v2' });
});

test('row 1, open jacket: ask, and neither answer needs a notice', () => {
  const r = run({ outerLayers: ['olive jacket'] });
  assert.deepEqual(r.layerQuestion, { layer: 'olive jacket', closed: false, facing: 'front', keepNotice: null, removeNotice: null });
});

test('row 1, closed coat: ask; keeping it warns that only the collar shows', () => {
  const r = run({ outerLayers: ['black wool coat'], outerLayerClosed: true });
  assert.equal(r.layerQuestion.closed, true);
  assert.equal(r.layerQuestion.keepNotice, 'mostly_covered_by_layer');
  assert.equal(r.layerQuestion.removeNotice, null);
  assert.equal(r.notice, 'mostly_covered_by_layer', 'no answer = keep');
});

test('row 1, back + jacket: keeping it hides the tee', () => {
  const r = run({ facing: 'back', outerLayers: ['olive jacket'] });
  assert.equal(r.layerQuestion.facing, 'back');
  assert.equal(r.layerQuestion.keepNotice, 'hidden_under_layer');
  assert.equal(r.layerQuestion.removeNotice, null);
});

test('row 1, trousers under a kurta: no question, a notice', () => {
  const r = run({ longTopOverBottoms: true, topLength: 'long' }, TROUSERS);
  assert.equal(r.layerQuestion, null);
  assert.equal(r.notice, 'covered_by_long_top');
});

test('a jacket product replaces their jacket: nothing to ask', () => {
  assert.equal(run({ outerLayers: ['olive jacket'] }, JACKET).layerQuestion, null);
});

test('a try-on that would be refused asks nothing', () => {
  const r = run({ apparentMinor: true, outerLayers: ['olive jacket'] });
  assert.equal(r.decision, 'refuse');
  assert.equal(r.layerQuestion, null);
});

test('without product context (older backend) it still answers', () => {
  const r = preflightFromFacts({ facts: makeFacts({ outerLayers: ['olive jacket'] }), product: null, photoCheckPromptVersion: 'v' });
  assert.equal(r.decision, 'generate');
});

test('row 2, sideways photo: rejected before Generate, with the reason', () => {
  const r = run({ photoRotated: true, outerLayers: ['olive jacket'] });
  assert.equal(r.decision, 'reject_photo');
  assert.equal(r.rule, 'photo_rotated');
  assert.equal(r.layerQuestion, null);
});
