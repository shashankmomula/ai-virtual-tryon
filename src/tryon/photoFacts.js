/**
 * Photo facts: what the vision model reports about a person photo.
 *
 * One object replaces both the YOLO validator's verdict (person found, one
 * subject, distance, lighting, blur, body visible, gender) and the report v5
 * "photo check" the router needs (facing, framing, outer layers, crop top,
 * black-and-white, kurta over bottoms).
 *
 * The model only REPORTS facts. Whether a photo is accepted, and which model a
 * try-on goes to, is decided by our own code (validatorResponse.js, router.js),
 * so the rules stay reviewable and testable rather than living in a prompt.
 *
 * Everything the model returns is untrusted: enums are checked, and the free
 * text that can reach a try-on prompt (outer layers, kept items, the target
 * person) is reduced to short plain phrases, so text written in a photo cannot
 * smuggle instructions into the generation prompt.
 */

const FACING = ['front', 'side', 'back'];
const FRAMING = ['closeup', 'half', 'full'];
const TOP_LENGTH = ['crop', 'regular', 'long'];
const GENDER = ['man', 'woman', 'unclear'];
const CONFIDENCE = ['high', 'low'];
const LOWEST_VISIBLE = ['shoulders', 'chest', 'waist', 'hips', 'thighs', 'knees', 'feet'];

const MAX_PHRASES = 3;
const MAX_PHRASE_LENGTH = 40;

/** JSON schema sent as OpenRouter `response_format` (strict structured output). */
const PHOTO_FACTS_SCHEMA = Object.freeze({
  name: 'photo_facts',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'person_found', 'people', 'target', 'facing', 'framing', 'visible', 'subject_too_small',
      'too_dark', 'blurry', 'gender', 'apparent_minor', 'bw_photo', 'top_length',
      'long_top_over_bottoms', 'outer_layers', 'keep_items',
    ],
    properties: {
      person_found: { type: 'boolean' },
      people: { type: 'integer' },
      target: { type: 'string' },
      facing: { type: 'string', enum: FACING },
      framing: { type: 'string', enum: FRAMING },
      visible: {
        type: 'object',
        additionalProperties: false,
        required: ['upper', 'legs', 'feet'],
        properties: { upper: { type: 'boolean' }, legs: { type: 'boolean' }, feet: { type: 'boolean' } },
      },
      subject_too_small: { type: 'boolean' },
      too_dark: { type: 'boolean' },
      blurry: { type: 'boolean' },
      gender: {
        type: 'object',
        additionalProperties: false,
        required: ['value', 'confidence'],
        properties: { value: { type: 'string', enum: GENDER }, confidence: { type: 'string', enum: CONFIDENCE } },
      },
      apparent_minor: { type: 'boolean' },
      bw_photo: { type: 'boolean' },
      top_length: { type: 'string', enum: TOP_LENGTH },
      long_top_over_bottoms: { type: 'boolean' },
      outer_layers: { type: 'array', items: { type: 'string' } },
      keep_items: { type: 'array', items: { type: 'string' } },
    },
  },
});

/**
 * The schema for one photo-check prompt version: v1's fields plus any the
 * version adds (`extraFields`, e.g. photo-check-v2's outer_layer_closed).
 * Strict structured output requires every property to be listed as required.
 *
 * @param {{extraFields?: Record<string, object>}} [prompt]
 */
function photoFactsSchemaFor(prompt) {
  const extra = prompt?.extraFields || {};
  if (!Object.keys(extra).length) return PHOTO_FACTS_SCHEMA;
  const base = PHOTO_FACTS_SCHEMA.schema;
  return {
    ...PHOTO_FACTS_SCHEMA,
    schema: {
      ...base,
      required: [...base.required, ...Object.keys(extra)],
      properties: { ...base.properties, ...extra },
    },
  };
}

/**
 * @typedef {object} PhotoFacts
 * @property {boolean} personFound
 * @property {number} people
 * @property {string|null} target
 * @property {'front'|'side'|'back'|null} facing
 * @property {'closeup'|'half'|'full'|null} framing
 * @property {{upper: boolean, legs: boolean, feet: boolean}} visible
 * @property {boolean} subjectTooSmall
 * @property {boolean} tooDark
 * @property {boolean} blurry
 * @property {{value: 'man'|'woman'|'unclear', confidence: 'high'|'low'}} gender
 * @property {boolean} apparentMinor
 * @property {boolean} bwPhoto
 * @property {'crop'|'regular'|'long'|null} topLength
 * @property {boolean} longTopOverBottoms
 * @property {string[]} outerLayers
 * @property {boolean} outerLayerClosed  the first outer layer hides the top under it (photo-check-v2+)
 * @property {'shoulders'|'chest'|'waist'|'hips'|'thighs'|'knees'|'feet'|null} lowestVisible
 *   where the photo's edge cuts the person (photo-check-v2+; null = not reported)
 * @property {boolean} photoRotated  the whole photo is turned sideways or upside down (photo-check-v2+)
 * @property {string[]} keepItems
 */

const oneOf = (value, allowed) => (allowed.includes(value) ? value : null);
const bool = (value) => value === true;

/**
 * A short, plain phrase safe to place in a prompt: letters, digits, spaces and
 * a few joiners only, collapsed and capped. Anything else is dropped.
 */
function toPhrase(value) {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ,'/&-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PHRASE_LENGTH)
    .trim();
  return cleaned || null;
}

function toPhrases(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(toPhrase).filter(Boolean))].slice(0, MAX_PHRASES);
}

/**
 * Turns the model's raw JSON into PhotoFacts. Never throws: a field the model
 * got wrong becomes its most cautious value (no person, nothing visible), so a
 * malformed answer can only make a photo fail the check, never pass it.
 *
 * @param {unknown} raw
 * @returns {PhotoFacts}
 */
function normalizePhotoFacts(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const visible = r.visible && typeof r.visible === 'object' ? r.visible : {};
  const gender = r.gender && typeof r.gender === 'object' ? r.gender : {};
  const people = Number.isInteger(r.people) && r.people >= 0 ? Math.min(r.people, 20) : 0;
  const outerLayers = toPhrases(r.outer_layers);

  return {
    personFound: bool(r.person_found) && people > 0,
    people,
    target: toPhrase(r.target),
    facing: oneOf(r.facing, FACING),
    framing: oneOf(r.framing, FRAMING),
    visible: { upper: bool(visible.upper), legs: bool(visible.legs), feet: bool(visible.feet) },
    subjectTooSmall: bool(r.subject_too_small),
    tooDark: bool(r.too_dark),
    blurry: bool(r.blurry),
    gender: {
      value: oneOf(gender.value, GENDER) || 'unclear',
      confidence: oneOf(gender.confidence, CONFIDENCE) || 'low',
    },
    // Fail closed: only an explicit `false` clears the under-18 check.
    apparentMinor: r.apparent_minor !== false,
    bwPhoto: bool(r.bw_photo),
    topLength: oneOf(r.top_length, TOP_LENGTH),
    longTopOverBottoms: bool(r.long_top_over_bottoms),
    outerLayers,
    // v2 asks whether the top under the layer shows; only an explicit `false`
    // means closed, so a v1 answer (no field) keeps v1's open-layer behaviour.
    outerLayerClosed: outerLayers.length > 0 && r.top_under_layer_visible === false,
    lowestVisible: oneOf(r.lowest_visible, LOWEST_VISIBLE),
    // Only an explicit `true` rejects a photo: a v1 answer or a malformed field
    // never refuses someone's upright photo.
    photoRotated: r.photo_rotated === true,
    keepItems: toPhrases(r.keep_items),
  };
}

module.exports = { PHOTO_FACTS_SCHEMA, photoFactsSchemaFor, normalizePhotoFacts, toPhrase, LOWEST_VISIBLE };
