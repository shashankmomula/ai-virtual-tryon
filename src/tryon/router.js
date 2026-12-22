/**
 * Try-on router: picks the model, the product images and the extra prompt
 * lines for one try-on, from the product's category and the photo's facts.
 *
 * This is the report v5 routing map ("Implementation: routing map" and
 * "Photo check: what it returns and how it builds the prompt"). Rules are
 * checked in order and the first that matches decides the route; the
 * additive lines (black-and-white, kept items, one person of several) are
 * then added to whatever route was chosen. Pure: no I/O, so every rule is
 * unit-tested.
 *
 * Models are named by role ('seedream' | 'gpt' | 'seedreamFallback'); config
 * maps the roles to OpenRouter ids. `models` is the order to try them in:
 * the first is the routed choice, the rest are fallbacks on refusal or error.
 */

const { needsFeet, needsLegs } = require('./categories');

/**
 * Bump on any change to which rule wins, which model a rule picks, or which
 * images and lines it adds: routing changes results as much as wording does,
 * so every generation record carries this next to the prompt version.
 */
const ROUTER_VERSION = 'router-v3';

/**
 * What the shopper chose when their photo has an outer layer and the product
 * is a top (asked before generating, see layerQuestion):
 *   keep   - layer the new top under their jacket (the default, and what a
 *            caller that never asks gets);
 *   remove - take the jacket off and show the new top on its own.
 */
const LAYER_CHOICES = Object.freeze(['keep', 'remove']);

/**
 * Notices a shopper is shown with the result, because the try-on worked but
 * the product will be partly or fully hidden. Codes only; the app owns the copy.
 */
const NOTICES = Object.freeze({
  hiddenUnderLayer: 'hidden_under_layer',      // back photo: the jacket covers the new top
  mostlyCoveredByLayer: 'mostly_covered_by_layer', // closed coat: only the collar shows
  coveredByLongTop: 'covered_by_long_top',     // a long kurta covers most of the new bottoms
});

/** Every line key a route can ask for; the active prompt version must have them all. */
const LINE_KEYS = Object.freeze([
  'hiddenUnderLayer', 'backView', 'layerOrder', 'layerClosed', 'removeLayer', 'keepCrop',
  'lengthFromProduct', 'twoParts', 'frameCut', 'blackAndWhite', 'keepItems', 'onlyTarget',
]);

/**
 * Where the photo's edge cuts the person, for which the frame-cut line is
 * added: the product continues past the edge, so the model must cut it there
 * too instead of growing or squashing the body to show all of it (beta,
 * 28 Nov 2026: a head-and-shoulders selfie and a shoulders-up back view were
 * re-framed 0/2 each; with the line 8/8).
 *
 * Tight crops only, and only when the framing agrees (router-v3). router-v2
 * also cut at the waist and hips; on a woman seen from behind and cut there,
 * "show only the part that fits inside the frame" made a full-sleeved top come
 * out strapless or sheer-sleeved 2 of 6 times, and 0 of 6 without the line
 * (launch-readiness audit, 29 Nov 2026, Liora Top). The photo check also
 * answers "shoulders" now and then for a full-length photo; requiring
 * framing "closeup" keeps the line off those.
 */
const CUT_PARTS = Object.freeze(['shoulders', 'chest']);

/** @typedef {'seedream'|'gpt'|'seedreamFallback'} ModelRole */
/** @typedef {'front'|'back'} ProductImage */

/**
 * @typedef {object} Line
 * @property {string} key        a template in promptBuilder.js
 * @property {object} [params]   values for the template
 */

/**
 * @typedef {object} Route
 * @property {'generate'|'refuse'|'needs_full_body'|'reject_photo'} decision
 *   reject_photo: the photo itself cannot be used (rotated); the shopper should pick another
 * @property {string} routerVersion       ROUTER_VERSION
 * @property {string} rule                which rule decided (logged with the job)
 * @property {ModelRole[]} models          try in order
 * @property {ProductImage[]} images       product images to send, in order
 * @property {Line[]} lines                extra prompt lines
 * @property {string|null} notice          a NOTICES code for the shopper, or null
 */

// Seedream refuses less and keeps framing and crops best; GPT keeps layers.
const SEEDREAM_FIRST = Object.freeze(['seedream', 'seedreamFallback']);
const GPT_FIRST = Object.freeze(['gpt', 'seedream']);

const isTopProduct = (category) => category.region === 'upper';

function stop(decision, rule) {
  return { decision, routerVersion: ROUTER_VERSION, rule, models: [], images: [], lines: [], notice: null };
}

/**
 * The layer question for this product and photo, or null when there is
 * nothing to ask: only a top (T-shirt, shirt, kurta...) tried on a photo
 * with a jacket, coat or other outer layer. A jacket product simply replaces
 * the person's own jacket, so it is never asked.
 *
 * @param {object} input
 * @param {import('./categories').Category} input.category
 * @param {import('./photoFacts').PhotoFacts} input.facts
 * @returns {{layer: string, closed: boolean, facing: string|null}|null}
 */
function layerQuestion({ category, facts }) {
  const outer = facts.outerLayers[0] || null;
  if (!outer || !isTopProduct(category) || category.notOffered) return null;
  return { layer: outer, closed: Boolean(facts.outerLayerClosed), facing: facts.facing };
}

/**
 * @param {object} input
 * @param {import('./categories').Category & {isCropTop: boolean}} input.category
 * @param {import('./photoFacts').PhotoFacts} input.facts
 * @param {boolean} input.hasBackImage   the product has a back ghost image
 * @param {'keep'|'remove'|null} [input.layerChoice]  the shopper's answer to layerQuestion; null = keep
 * @returns {Route}
 */
function routeTryOn({ category, facts, hasBackImage, layerChoice = null }) {
  // ── Refusals: never call a model ──────────────────────────────────────────
  if (category.notOffered) return stop('refuse', 'category_not_offered');
  // A sideways or upside-down photo: generating on it gives a sideways person
  // (beta, 0/2). Asked for a new photo rather than turned, so the shopper sees
  // why (an EXIF-tagged photo was already turned upright on upload).
  if (facts.photoRotated) return stop('reject_photo', 'photo_rotated');
  if (facts.apparentMinor) return stop('refuse', 'apparent_minor');
  if ((needsLegs(category) && !facts.visible.legs) || (needsFeet(category) && !facts.visible.feet)) {
    // GPT invents legs; Seedream hides the item (report v5, final round).
    return stop('needs_full_body', 'body_part_not_in_photo');
  }

  const outer = facts.outerLayers[0] || null;
  const facingBack = facts.facing === 'back';
  const layered = Boolean(outer) && isTopProduct(category);
  const backImages = hasBackImage ? ['front', 'back'] : ['front'];
  let route;

  if (layered && layerChoice === 'remove') {
    // "Try without my jacket": the jacket goes, so the top is shown in full,
    // its back print too when seen from behind.
    route = facingBack
      ? { rule: 'back_outer_layer_removed', models: SEEDREAM_FIRST, images: backImages,
        lines: [{ key: 'removeLayer', params: { layer: outer } }, { key: 'backView' }] }
      : { rule: 'outer_layer_removed', models: SEEDREAM_FIRST, images: ['front'],
        lines: [{ key: 'removeLayer', params: { layer: outer } }] };
  } else if (facingBack && layered) {
    // Back + layer: the back image makes Seedream print the tee's back design
    // onto the jacket. Front image only, tee hidden (10/10).
    route = { rule: 'back_under_outer_layer', models: SEEDREAM_FIRST, images: ['front'],
      lines: [{ key: 'hiddenUnderLayer', params: { layer: outer } }], notice: NOTICES.hiddenUnderLayer };
  } else if (layered && facts.outerLayerClosed) {
    // Closed coat: GPT + layerOrder deleted it 3 of 3 (beta, 28 Nov). Only the
    // collar changes, which is the hidden-under-layer case Seedream keeps (10/10).
    route = { rule: 'closed_outer_layer', models: SEEDREAM_FIRST, images: ['front'],
      lines: [{ key: 'layerClosed', params: { layer: outer } }], notice: NOTICES.mostlyCoveredByLayer };
  } else if (facingBack) {
    // GPT and Qwen still print the front on the back; Seedream + rule 4: 17/17.
    route = { rule: 'back_view', models: SEEDREAM_FIRST, images: backImages,
      lines: [{ key: 'backView' }] };
  } else if (layered) {
    // Layered outfits: GPT + layer order 47/50; Seedream ~70%.
    route = { rule: 'outer_layer', models: GPT_FIRST, images: ['front'],
      lines: [{ key: 'layerOrder', params: { layer: outer } }] };
  } else if (facts.framing === 'closeup') {
    // GPT and Qwen zoom out 8 of 8; Seedream keeps the crop.
    route = { rule: 'closeup', models: SEEDREAM_FIRST, images: ['front'], lines: [{ key: 'keepCrop' }] };
  } else if (facts.topLength === 'crop' && isTopProduct(category) && !category.isCropTop) {
    // Seedream copies the old length 6 of 6; GPT + length line 4 of 4.
    route = { rule: 'crop_to_regular', models: GPT_FIRST, images: ['front'], lines: [{ key: 'lengthFromProduct' }] };
  } else if (category.region === 'lower' && facts.longTopOverBottoms) {
    // "Two parts" line: Seedream 7 of 7, was 0 of 11.
    route = { rule: 'bottoms_under_long_top', models: SEEDREAM_FIRST, images: ['front'], lines: [{ key: 'twoParts' }],
      notice: NOTICES.coveredByLongTop };
  } else {
    route = { rule: 'default', models: SEEDREAM_FIRST, images: ['front'], lines: [] };
  }

  // ── Additive lines: they stack without fighting (report v5, round 5) ──────
  const lines = [...route.lines];
  if (category.region !== 'accessory' && facts.framing === 'closeup' && CUT_PARTS.includes(facts.lowestVisible)) {
    lines.push({ key: 'frameCut', params: { part: facts.lowestVisible } });
  }
  if (facts.bwPhoto) lines.push({ key: 'blackAndWhite' });
  // An item of the same kind as the product is being replaced, not kept
  // (a dupatta product on a photo that already has one).
  const keepItems = facts.keepItems.filter((item) => !item.includes(category.noun.toLowerCase()));
  if (keepItems.length) lines.push({ key: 'keepItems', params: { items: keepItems } });
  if (facts.people > 1 && facts.target) lines.push({ key: 'onlyTarget', params: { target: facts.target } });

  return {
    decision: 'generate',
    routerVersion: ROUTER_VERSION,
    rule: route.rule,
    models: [...route.models],
    images: [...route.images],
    lines,
    notice: route.notice || null,
  };
}

module.exports = { routeTryOn, layerQuestion, ROUTER_VERSION, LAYER_CHOICES, NOTICES, LINE_KEYS };
