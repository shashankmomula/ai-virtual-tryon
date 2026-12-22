/**
 * Preflight: what the app should ask or tell the shopper BEFORE a try-on.
 *
 * Beta acceptance test (28 Nov 2026): a T-shirt tried on a photo with a jacket
 * either lost the jacket or, from behind, came out looking unchanged. The team
 * asked for a choice ("keep my jacket on" / "try without it") and a warning
 * when the product will be hidden, shown before the shopper spends a try-on.
 *
 * The photo check here is the same cached call the worker makes a few seconds
 * later (checkPhotoCached), and the answer is read off the router itself, so
 * the question, the notice and the route the job takes cannot disagree.
 */

const { detectCategory } = require('./categories');
const { routeTryOn, layerQuestion } = require('./router');

/**
 * @typedef {object} PreflightResult
 * @property {'generate'|'refuse'|'needs_full_body'|'reject_photo'} decision  what a try-on with no choice would do
 * @property {string} rule  the router rule that decided (e.g. photo_rotated for reject_photo)
 * @property {string|null} notice  NOTICES code for a try-on with no choice (= keep)
 * @property {null|{layer: string, closed: boolean, facing: string|null,
 *   keepNotice: string|null, removeNotice: string|null}} layerQuestion
 *   set when the app should ask "keep my jacket on / try without it"; each
 *   answer's notice is what the result will need to explain
 * @property {string} photoCheckPromptVersion
 */

/**
 * @param {object} input
 * @param {import('./photoFacts').PhotoFacts} input.facts
 * @param {import('./productExtras').ProductExtras|null} input.product
 * @param {string} input.photoCheckPromptVersion
 * @returns {PreflightResult}
 */
function preflightFromFacts({ facts, product, photoCheckPromptVersion }) {
  const category = detectCategory(product?.context ?? {});
  const hasBackImage = Boolean(product?.backUri);
  const route = (layerChoice) => routeTryOn({ category, facts, hasBackImage, layerChoice });

  const asIs = route(null);
  const question = asIs.decision === 'generate' ? layerQuestion({ category, facts }) : null;

  return {
    decision: asIs.decision,
    rule: asIs.rule,
    notice: asIs.notice,
    layerQuestion: question && {
      ...question,
      keepNotice: route('keep').notice,
      removeNotice: route('remove').notice,
    },
    photoCheckPromptVersion,
  };
}

module.exports = { preflightFromFacts };
