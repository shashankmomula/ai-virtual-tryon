/**
 * The optional product fields POST /api/tryon accepts for the OpenRouter
 * router: both ghost images and the raw catalogue category fields.
 *
 * Sent by the backend when VTON_SEND_PRODUCT_CONTEXT=true (tryOnExecuteService
 * loadVtonProductExtras). All optional: a caller that sends none gets today's
 * behaviour. They travel to the worker inside the queue message, so no
 * database column is needed.
 */

const { BadRequestError } = require('../utils/errors');

const MAX_TEXT = 200;
const MAX_FABRICS = 4;

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, MAX_TEXT) : null);

function gsUri(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^gs:\/\/[^/]+\/.+/.test(value)) {
    throw new BadRequestError(`${field} must be a gs:// URI`);
  }
  return value;
}

/**
 * @typedef {object} ProductExtras
 * @property {string|null} frontUri
 * @property {string|null} backUri
 * @property {{productCategory: string|null, productType: string|null, title: string|null,
 *   bodyPartTag: string|null, fabric: string[], fit: string|null}|null} context
 */

/**
 * @param {object} body multipart text fields
 * @returns {ProductExtras|null} null when the caller sent none of the fields
 * @throws {BadRequestError} on a malformed field (a caller bug, never ignored)
 */
function parseProductExtras(body = {}) {
  const frontUri = gsUri(body.productFrontGcsUri, 'productFrontGcsUri');
  const backUri = gsUri(body.productBackGcsUri, 'productBackGcsUri');

  let context = null;
  if (body.productContext) {
    let raw;
    try {
      raw = JSON.parse(body.productContext);
    } catch {
      throw new BadRequestError('productContext must be JSON');
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestError('productContext must be a JSON object');
    }
    // Known fields only, capped: this object is stored in the queue message.
    context = {
      productCategory: text(raw.productCategory),
      productType: text(raw.productType),
      title: text(raw.title),
      bodyPartTag: text(raw.bodyPartTag),
      fabric: (Array.isArray(raw.fabric) ? raw.fabric : []).map(text).filter(Boolean).slice(0, MAX_FABRICS),
      fit: text(raw.fit),
    };
  }

  if (!frontUri && !backUri && !context) return null;
  return { frontUri, backUri, context };
}

const LAYER_CHOICES = new Set(['keep', 'remove']);

/**
 * @typedef {object} TryOnOptions
 * @property {'keep'|'remove'|null} layerChoice  answer to the layer question (router.layerQuestion)
 */

/**
 * The shopper's choices for this try-on. `layerChoice` is the answer to the
 * "keep my jacket on / try without it" question the app asks after
 * POST /api/tryon/preflight; absent means keep.
 *
 * @param {object} body multipart text fields
 * @returns {TryOnOptions|null} null when the caller sent none
 * @throws {BadRequestError} on an unknown value
 */
function parseTryOnOptions(body = {}) {
  const raw = body.layerChoice;
  if (raw === undefined || raw === null || raw === '') return null;
  if (!LAYER_CHOICES.has(raw)) throw new BadRequestError('layerChoice must be "keep" or "remove"');
  return { layerChoice: raw };
}

module.exports = { parseProductExtras, parseTryOnOptions };
