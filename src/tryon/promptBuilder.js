/**
 * Assembles a try-on prompt from a registered prompt version (./prompts).
 *
 * This file holds no wording: every sentence comes from the version, so the
 * same inputs and the same version id always produce the same text. Order:
 * name the images, ask for an edit, say what to copy, catalogue facts, fit,
 * what else stays, realism, preservation, rules 1–5, then the router's lines.
 *
 * Only whitelisted catalogue fields reach the prompt (fabric, fit), reduced to
 * plain phrases. Colour and titles never do (report v5).
 */

const { getTryOnPrompt, promptHash } = require('./prompts');
const { toPhrase } = require('./photoFacts');

function factBits(product = {}) {
  const fabric = (Array.isArray(product.fabric) ? product.fabric : [product.fabric])
    .map(toPhrase)
    .filter(Boolean)
    .slice(0, 2);
  const fit = toPhrase(product.fit);
  const bits = [];
  if (fabric.length) bits.push(`fabric: ${fabric.join(', ')}`);
  if (fit) bits.push(`fit: ${fit}`);
  return bits;
}

/**
 * @typedef {object} BuiltPrompt
 * @property {string} text
 * @property {string} promptVersion  registry id, e.g. "tryon-v1"
 * @property {string} promptHash     fingerprint of `text`, for logs
 */

/**
 * @param {object} input
 * @param {string} input.version                          registry id
 * @param {import('./categories').Category} input.category
 * @param {import('./router').Route} input.route           a 'generate' route
 * @param {{fabric?: string[]|string, fit?: string}} [input.product]  whitelisted catalogue fields
 * @returns {BuiltPrompt}
 */
function buildTryOnPrompt({ version, category, route, product }) {
  const v = getTryOnPrompt(version);
  const { noun } = category;
  const accessory = category.region === 'accessory';
  const kind = accessory ? 'accessory' : 'garment';
  const images = route.images.length ? route.images : ['front'];
  const imgs = images.length > 1 ? 'product images' : 'product image';

  const lineText = route.lines.map(({ key, params = {} }) => {
    const template = v.lines[key];
    if (!template) throw new Error(`Prompt ${v.id} has no line "${key}"`);
    return template({ noun, ...params });
  });

  const text = [
    v.images({ images, noun }),
    v.task({ accessory, wear: category.wear, noun, imgs }),
    v.copy({ plural: Boolean(category.plural), noun, detail: category.detail, imgs }),
    v.facts(factBits(product)),
    accessory ? '' : v.fit,
    v.keep({ region: category.region, noun, categoryId: category.id }),
    v.realism[kind],
    v.preserve[kind],
    ...v.rules({ accessory, plural: Boolean(category.plural), region: category.region, noun, images }),
    ...lineText,
  ]
    .filter(Boolean)
    .join(' ');

  return { text, promptVersion: v.id, promptHash: promptHash(text) };
}

module.exports = { buildTryOnPrompt };
