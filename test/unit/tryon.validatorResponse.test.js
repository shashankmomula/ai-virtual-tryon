const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toValidatorResponse, MINOR_LAYER } = require('../../src/tryon/validatorResponse');
const { makeFacts } = require('../helpers/facts');

test('an accepted photo has the exact fields the backend reads', () => {
  const body = toValidatorResponse(makeFacts(), { category: 'bottom' });
  assert.equal(body.success, true);
  assert.equal(body.accepted, true);
  assert.equal(body.orientation, 'front-facing');
  assert.equal(body.reject_layer, null);
  assert.equal(body.reject_reason, null);
  assert.deepEqual(body.gender, { value: 'man', confidence: 'high' });
  assert.equal(body.inferred_category, 'full');
  // yoloValidationService.readLowerKeypoints and the framing gate read this.
  assert.equal(body.result.layers.L7_category.lower_kps_visible, 6);
});

test('orientation uses the validator\'s strings; a side view is treated as front', () => {
  assert.equal(toValidatorResponse(makeFacts({ facing: 'back' })).orientation, 'back-facing');
  assert.equal(toValidatorResponse(makeFacts({ facing: 'side' })).orientation, 'front-facing');
});

test('each failure reports the validator\'s layer code, first failure wins', () => {
  const cases = [
    [{ personFound: false }, 'L1_is_person'],
    [{ facing: null }, 'L1_is_person'],
    [{ people: 2 }, 'L2_multi_person'],
    [{ subjectTooSmall: true }, 'L3_distance'],
    [{ tooDark: true }, 'L4_lighting'],
    [{ blurry: true }, 'L5_quality'],
    [{ tooDark: true, blurry: true }, 'L4_lighting'],
  ];
  for (const [overrides, layer] of cases) {
    const body = toValidatorResponse(makeFacts(overrides));
    assert.equal(body.accepted, false, layer);
    assert.equal(body.reject_layer, layer);
    assert.ok(body.reject_reason, `${layer} has a reason`);
  }
});

test('the L7 category gate matches the validator\'s bar', () => {
  const waistUp = makeFacts({ framing: 'half', visible: { upper: true, legs: false, feet: false } });
  // Hips are in a waist-up photo: the validator's own 2-of-6 bar passes it...
  const bottom = toValidatorResponse(waistUp, { category: 'bottom' });
  assert.equal(bottom.accepted, true);
  // ...and the backend's framing gate (4 or more) is what refuses it.
  assert.equal(bottom.result.layers.L7_category.lower_kps_visible, 2);

  assert.equal(toValidatorResponse(waistUp, { category: 'full' }).reject_layer, 'L7_category');
  const closeup = makeFacts({ framing: 'closeup', visible: { upper: true, legs: false, feet: false } });
  assert.equal(toValidatorResponse(closeup, { category: 'bottom' }).reject_layer, 'L7_category');
  assert.equal(toValidatorResponse(closeup, { category: 'top' }).accepted, true);
});

test('an apparent minor is refused unless the gate is turned off', () => {
  const minor = makeFacts({ apparentMinor: true });
  assert.equal(toValidatorResponse(minor).reject_layer, MINOR_LAYER);
  assert.equal(toValidatorResponse(minor, { blockMinors: false }).accepted, true);
});

test('an unclear gender is reported the way the backend lets through', () => {
  const body = toValidatorResponse(makeFacts({ gender: { value: 'unclear', confidence: 'low' } }));
  assert.equal(body.gender.value, 'unknown');
});
