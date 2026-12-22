/**
 * PhotoFacts -> the exact JSON the YOLO validator returns from POST /validate.
 *
 * The backend (Aeza-V1-backend/src/services/yoloValidationService.ts) reads
 * `success`, `accepted`, `orientation`, `reject_layer`, `reject_reason`,
 * `inferred_category`, `gender` and `result.layers.L7_category.lower_kps_visible`.
 * Producing the same shape is what lets the validator be replaced without a
 * backend change: the same layer codes, the same orientation strings, the same
 * keypoint count the framing gate reads.
 *
 * Accept/reject is decided here, in code, from the facts — never by the model.
 * The layer order follows validator.py, so the first failing check is the one
 * reported, as today. L6 (centred) is not checked: the report found off-centre
 * and tiny figures render fine on the new models. L8 (loose clothing) existed
 * because the old try-on model used the clothing outline as the body; the new models keep
 * body shape ("never shifted"), so it is reported as off.
 */

const MINOR_LAYER = 'L0_age';

const REASONS = Object.freeze({
  L1_is_person: 'We could not find a person in this photo. Upload a clear photo of yourself.',
  L1_orientation: 'We could not tell which way you are facing. Upload a photo taken from the front or the back.',
  [MINOR_LAYER]: 'Try-on is only available for adults. Upload a photo of yourself.',
  L2_multi_person: 'More than one person is in this photo. Upload a photo of just yourself.',
  L3_distance: 'You are too far from the camera. Upload a photo where you fill more of the frame.',
  L4_lighting: 'This photo is too dark. Upload a photo taken in better light.',
  L5_quality: 'This photo is blurry. Upload a sharper photo.',
  L7_top: 'Your upper body is not visible. Upload a photo that shows your top half.',
  L7_bottom: 'Your legs are not visible. Upload a photo that shows your lower body.',
  L7_full: 'This needs a full-body photo, head to feet.',
});

/**
 * The validator counts six lower-body keypoints (hips, knees, ankles). The
 * vision model reports visibility instead; this is the equivalent count, so the
 * backend's framing gate (4 or more for bottoms) keeps working unchanged.
 */
function lowerKeypointsFromFacts(facts) {
  if (facts.visible.legs && facts.visible.feet) return 6;
  if (facts.visible.legs) return 4;
  if (facts.framing === 'half' || facts.framing === 'full') return 2;
  return 0;
}

function inferredCategory(facts) {
  if (!facts.personFound) return null;
  if (facts.framing === 'full') return 'full';
  if (facts.framing === 'half' || facts.framing === 'closeup') return 'top';
  return 'unknown';
}

/** The validator's L7 rule, on visibility instead of keypoints. */
function categoryCheck(facts, category, lowerKps) {
  switch (category) {
    case 'top':
      return facts.visible.upper ? null : REASONS.L7_top;
    case 'bottom':
      return lowerKps >= 2 ? null : REASONS.L7_bottom;
    case 'full':
      return facts.visible.upper && facts.visible.legs ? null : REASONS.L7_full;
    default:
      return null;
  }
}

/**
 * @param {import('./photoFacts').PhotoFacts} facts
 * @param {object} [options]
 * @param {'top'|'bottom'|'full'|null} [options.category] the validator's ?category= gate
 * @param {boolean} [options.blockMinors=true]
 * @param {string} [options.filename]
 * @returns {object} the validator's response body
 */
function toValidatorResponse(facts, { category = null, blockMinors = true, filename = 'person.jpg' } = {}) {
  const layers = {};
  const lowerKps = lowerKeypointsFromFacts(facts);
  let rejectLayer = null;
  let rejectReason = null;

  // Records a layer and stops at the first failure, as validator.py does.
  const check = (layer, failReason, details = {}) => {
    if (rejectLayer) return;
    layers[layer] = { passed: !failReason, reason: failReason || 'OK', ...details };
    if (failReason) {
      rejectLayer = layer;
      rejectReason = failReason;
    }
  };

  const orientation =
    facts.facing === 'back' ? 'back-facing' : facts.facing === 'front' || facts.facing === 'side' ? 'front-facing' : null;

  check('L1_is_person', !facts.personFound ? REASONS.L1_is_person : !orientation ? REASONS.L1_orientation : null, {
    orientation: orientation || 'none',
    facing: facts.facing,
  });
  if (blockMinors) check(MINOR_LAYER, facts.apparentMinor ? REASONS[MINOR_LAYER] : null);
  check('L2_multi_person', facts.people > 1 ? REASONS.L2_multi_person : null, { people: facts.people });
  check('L3_distance', facts.subjectTooSmall ? REASONS.L3_distance : null);
  check('L4_lighting', facts.tooDark ? REASONS.L4_lighting : null);
  check('L5_quality', facts.blurry ? REASONS.L5_quality : null);
  check('L7_category', categoryCheck(facts, category, lowerKps), {
    lower_kps_visible: lowerKps,
    upper_kps_visible: facts.visible.upper ? 6 : 0,
  });

  const accepted = rejectLayer === null;
  const gender = { value: facts.gender.value === 'unclear' ? 'unknown' : facts.gender.value, confidence: facts.gender.confidence };
  const inferred = inferredCategory(facts);

  return {
    success: true,
    filename,
    accepted,
    orientation,
    is_front: orientation === 'front-facing',
    is_back: orientation === 'back-facing',
    is_person: orientation !== null,
    reject_layer: rejectLayer,
    reject_reason: rejectReason,
    warnings: [],
    inferred_category: inferred,
    gender,
    summary: {
      accepted,
      reject_layer: rejectLayer,
      reject_reason: rejectReason,
      orientation,
      try_on_category: category || 'none',
      inferred_category: inferred,
      gender,
    },
    result: {
      passed: accepted,
      reject_layer: rejectLayer,
      reject_reason: rejectReason,
      try_on_category: category || 'none',
      layers,
      warnings: [],
      engine: 'photo_check',
    },
  };
}

/**
 * The validator's file-size gate, checked before any model call: it refuses
 * files over 5 MB or under 1 KB with layer `file_size` (validator.py
 * MAX_FILE_MB = 5), answering 200 with accepted:false, not an HTTP error.
 */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MIN_FILE_BYTES = 1024;

/** @returns {object|null} the validator's rejection body, or null when the size is fine */
function fileSizeRejection(byteLength, filename = 'person.jpg') {
  let reason = null;
  if (byteLength > MAX_FILE_BYTES) reason = `File too large (${(byteLength / 1024 / 1024).toFixed(1)} MB) — max 5 MB`;
  else if (byteLength < MIN_FILE_BYTES) reason = 'File too small (<1 KB)';
  if (!reason) return null;
  return {
    success: true,
    filename,
    accepted: false,
    orientation: null,
    is_front: false,
    is_back: false,
    is_person: false,
    reject_layer: 'file_size',
    reject_reason: reason,
    warnings: [],
    inferred_category: null,
    gender: null,
    summary: { accepted: false, reject_layer: 'file_size', reject_reason: reason, orientation: null },
    result: { passed: false, reject_layer: 'file_size', reject_reason: reason, layers: {}, warnings: [], engine: 'photo_check' },
  };
}

module.exports = { toValidatorResponse, fileSizeRejection, lowerKeypointsFromFacts, REASONS, MINOR_LAYER, MAX_FILE_BYTES };
