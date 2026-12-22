/**
 * Image preparation for the OpenRouter try-on: the person photo going in, the
 * generated image coming out.
 *
 * Ported from the Try-On Lab (tools/openrouter-tryon/public/index.html):
 *   - the photo goes at up to 2048 px on the long side, JPEG q92;
 *   - each model is asked for the supported aspect ratio closest to the photo,
 *     so it does not crop or stretch the person.
 * Plus report v5 ("Odd aspect ratios"): a photo whose shape no model supports
 * (a 0.46 phone screenshot was re-framed 2 of 3 times) is padded out to the
 * closest supported ratio, and the generated image is cropped back to the
 * original shape afterwards.
 */

const sharp = require('sharp');
const imageProcessing = require('../services/imageProcessing.service');

const MAX_SIDE_PX = 2048;
const JPEG_QUALITY = 92;

/**
 * How far (|log ratio|) a photo may be from the closest supported ratio before
 * it is padded. 0.06 is about a 6% difference in shape: a 3:4 phone photo
 * (0.75) against 3:4 is 0; a 0.46 screenshot against 9:20 (0.45) is ~0.02 and
 * passes, against 9:16 (0.5625) it would be padded.
 */
const PAD_THRESHOLD = 0.06;

/**
 * Aspect ratios each routed model accepts, from OpenRouter's /images/models
 * (supported_parameters.aspect_ratio, 2026-11-26). A model missing here gets
 * no aspect_ratio parameter and uses its own default.
 */
const MODEL_ASPECT_RATIOS = Object.freeze({
  'bytedance-seed/seedream-5-0-flash': ['1:1', '1:2', '2:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '9:19.5', '19.5:9', '9:20', '20:9', '9:21', '21:9'],
  'bytedance-seed/seedream-5-5': ['1:1', '1:2', '2:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '9:19.5', '19.5:9', '9:20', '20:9', '9:21', '21:9'],
  'openai/gpt-image-2': ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', '4:5', '5:4', '2:1', '1:2', '3:1', '1:3'],
});

function parseRatio(value) {
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value);
  return m ? Number(m[1]) / Number(m[2]) : null;
}

/**
 * The supported ratio closest to width/height, compared on a log scale (so
 * 1:2 and 2:1 are equally far from 1:1), as the Lab does.
 *
 * @param {number} width
 * @param {number} height
 * @param {string[]|undefined} supported e.g. ["3:4", "9:16"]
 * @returns {{value: string, ratio: number, distance: number}|null}
 */
function closestAspectRatio(width, height, supported) {
  if (!Array.isArray(supported) || !width || !height) return null;
  const target = width / height;
  let best = null;
  for (const value of supported) {
    const ratio = parseRatio(value);
    if (!ratio) continue;
    const distance = Math.abs(Math.log(ratio / target));
    if (!best || distance < best.distance) best = { value, ratio, distance };
  }
  return best;
}

/**
 * @typedef {object} PreparedPerson
 * @property {string} dataUrl         what is sent to the model
 * @property {number} width           of the sent image (after any padding)
 * @property {number} height
 * @property {string|undefined} aspectRatio   to request from the model
 * @property {{top: number, bottom: number, left: number, right: number}|null} padding
 *   pixels added on each side (in the sent image), for cropBack; null if none
 */

/**
 * Normalizes (HEIC, EXIF rotation, transparency), downsizes, and pads the
 * person photo to the model's closest supported aspect ratio when it is too
 * far from all of them. Padding repeats the edge pixels, so the model sees a
 * plausible continuation rather than a hard border.
 *
 * @param {Buffer} buffer raw upload, any accepted format
 * @param {string} model  OpenRouter model id
 * @returns {Promise<PreparedPerson>}
 */
async function preparePersonImage(buffer, model) {
  const { buffer: normalized } = await imageProcessing.normalizeImage(buffer);
  const resized = await sharp(normalized)
    .resize(MAX_SIDE_PX, MAX_SIDE_PX, { fit: 'inside', withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const { width, height } = resized.info;

  const closest = closestAspectRatio(width, height, MODEL_ASPECT_RATIOS[model]);
  let padding = null;
  let pipeline = sharp(resized.data);
  let out = { width, height };

  if (closest && closest.distance > PAD_THRESHOLD) {
    // Grow one dimension only, so the person keeps every original pixel.
    const tooTall = width / height < closest.ratio;
    const targetW = tooTall ? Math.round(height * closest.ratio) : width;
    const targetH = tooTall ? height : Math.round(width / closest.ratio);
    const padX = targetW - width;
    const padY = targetH - height;
    padding = {
      left: Math.floor(padX / 2),
      right: Math.ceil(padX / 2),
      top: Math.floor(padY / 2),
      bottom: Math.ceil(padY / 2),
    };
    pipeline = pipeline.extend({ ...padding, extendWith: 'copy' });
    out = { width: targetW, height: targetH };
  }

  const jpeg = await pipeline.jpeg({ quality: JPEG_QUALITY }).toBuffer();
  return {
    dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
    width: out.width,
    height: out.height,
    aspectRatio: closest?.value,
    padding,
  };
}

/**
 * Crops a generated image back to the original photo's shape, removing the
 * area that padding added. The model may return a different resolution than
 * it was sent, so the padding is scaled to the output's size.
 *
 * @param {Buffer} output   the generated image
 * @param {PreparedPerson} sent  what preparePersonImage returned
 * @returns {Promise<Buffer>} unchanged when nothing was padded
 */
async function cropBack(output, sent) {
  if (!sent.padding) return output;
  const meta = await sharp(output).metadata();
  const sx = meta.width / sent.width;
  const sy = meta.height / sent.height;
  const left = Math.round(sent.padding.left * sx);
  const top = Math.round(sent.padding.top * sy);
  const width = meta.width - left - Math.round(sent.padding.right * sx);
  const height = meta.height - top - Math.round(sent.padding.bottom * sy);
  return sharp(output).extract({ left, top, width, height }).toBuffer();
}

module.exports = { preparePersonImage, cropBack, closestAspectRatio, MODEL_ASPECT_RATIOS, MAX_SIDE_PX };
