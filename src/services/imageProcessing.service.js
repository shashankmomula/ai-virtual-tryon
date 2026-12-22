const sharp = require('sharp');
const { BadRequestError } = require('../utils/errors');

const DEFAULT_WEBP_QUALITY = 80;
const MAX_INPUT_BYTES = 10 * 1024 * 1024;

/**
 * Compresses a raw image buffer to WebP.
 *
 * Ported from prototype/backend/src/controllers/tryonController.js — models
 * can return uncompressed PNGs around 1.8 MB per image, so results are
 * re-encoded before they leave the server.
 *
 * @param {Buffer} buffer - Decoded image bytes (a generated PNG).
 * @param {object} [options]
 * @param {number} [options.quality=80] - WebP quality, 1–100.
 * @returns {Promise<Buffer>} WebP-encoded bytes.
 */
async function toWebp(buffer, { quality = DEFAULT_WEBP_QUALITY } = {}) {
  return sharp(buffer).webp({ quality }).toBuffer();
}

const NORMALIZED_MIME = 'image/jpeg';
const NORMALIZED_QUALITY = 90;

// What real users actually send from a phone or desktop. Deliberately narrow —
// GIF/TIFF/BMP are not realistic person photos and are not accepted.
// sharp reports both HEIC and AVIF as `heif`; they differ by `compression`
// ("hevc" for iPhone HEIC, "av1" for AVIF).
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif']);
const ACCEPTED_LABEL = 'JPEG, PNG, WebP, HEIC/HEIF';

/**
 * Converts an arbitrary user upload into a format every model reliably accepts.
 *
 * Models reject AVIF (and are unreliable on other modern formats), so every
 * upload is re-encoded unconditionally rather than only when a bad format is
 * detected — one code path, no format-sniffing branches.
 *
 * JPEG rather than PNG: PNG re-encoding inflates photographic content ~16x
 * (a 45 KB AVIF becomes ~726 KB), which lands straight on the GCS upload leg.
 * JPEG q90 is visually lossless at these sizes and keeps uploads small.
 *
 * `.rotate()` bakes in EXIF orientation — phone photos are frequently stored
 * rotated, and a model sees raw pixels, not the EXIF tag.
 * Alpha is flattened onto white so transparent product cut-outs do not become
 * black boxes, which is what naive JPEG conversion produces.
 *
 * @param {Buffer} buffer - Raw bytes of the uploaded file, any format.
 * @returns {Promise<{buffer: Buffer, mimeType: string}>}
 * @throws {BadRequestError} If the bytes are not a decodable image.
 */
async function normalizeImage(buffer) {
  let metadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch {
    throw new BadRequestError(
      `Could not read image. Accepted formats: ${ACCEPTED_LABEL}.`
    );
  }

  if (!ACCEPTED_FORMATS.has(metadata.format)) {
    throw new BadRequestError(
      `Unsupported image format: ${metadata.format}. Accepted formats: ${ACCEPTED_LABEL}.`
    );
  }

  try {
    // sharp's prebuilt libvips bundles libheif with an AV1 decoder only, so it
    // reads AVIF but not HEVC-coded HEIC (what iPhones produce). Decode those
    // to raw pixels with the wasm libheif build first, then hand them to sharp.
    const isHeic = metadata.format === 'heif' && metadata.compression === 'hevc';
    const pipeline = isHeic ? sharp(...(await decodeHeic(buffer))) : sharp(buffer).rotate();

    const normalized = await pipeline
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: NORMALIZED_QUALITY })
      .toBuffer();
    return { buffer: normalized, mimeType: NORMALIZED_MIME };
  } catch (err) {
    throw new BadRequestError(`Corrupt or unreadable ${metadata.format} image: ${err.message}`);
  }
}

// heic-decode is ESM-only; cache the dynamic import so it loads once.
let heicDecoder;
async function loadHeicDecoder() {
  heicDecoder ??= (await import('heic-decode')).default;
  return heicDecoder;
}

/**
 * Decodes HEVC-coded HEIF to raw RGBA. Returns sharp() constructor args, so
 * the pixels and their dimensions always travel together — no shared state.
 * libheif applies the container's rotation box while decoding, so the result
 * is already upright and needs no sharp .rotate().
 *
 * @param {Buffer} buffer
 * @returns {Promise<[Buffer, {raw: {width: number, height: number, channels: 4}}]>}
 */
async function decodeHeic(buffer) {
  const decode = await loadHeicDecoder();
  const { width, height, data } = await decode({ buffer });
  return [Buffer.from(data), { raw: { width, height, channels: 4 } }];
}

/**
 * Decodes a base64 prediction payload into a Buffer.
 *
 * @param {string} base64 - Raw base64, no data-URI prefix.
 * @returns {Buffer}
 */
function fromBase64(base64) {
  return Buffer.from(base64, 'base64');
}

/**
 * Encodes a buffer as raw base64 (no data-URI prefix).
 *
 * @param {Buffer} buffer
 * @returns {string}
 */
function toBase64(buffer) {
  return buffer.toString('base64');
}

/**
 * Validates that an input image is present, non-empty and within size limits
 * before it is sent to a model.
 *
 * @param {Buffer} buffer
 * @param {string} fieldName - Used in the thrown error message.
 * @throws {BadRequestError}
 */
function validateImage(buffer, fieldName) {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestError(`Missing or empty image: ${fieldName}`);
  }
  if (buffer.length > MAX_INPUT_BYTES) {
    throw new BadRequestError(`Image too large: ${fieldName} (max 10 MB)`);
  }
}

module.exports = {
  toWebp,
  normalizeImage,
  fromBase64,
  toBase64,
  validateImage,
  MAX_INPUT_BYTES,
  NORMALIZED_MIME,
  ACCEPTED_FORMATS,
  ACCEPTED_LABEL,
};
