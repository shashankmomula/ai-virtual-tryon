/**
 * Try-on prompt, version tryon-v2. FROZEN.
 *
 * tryon-v1 word for word, plus three router lines for the layer choice
 * (beta acceptance test, 28 Nov 2026: the shopper picks "keep my jacket on"
 * or "try without it" before generating):
 *   - layerClosed  a closed coat or jacket stays closed; the new top shows
 *                  only at the collar (closed coat deleted 0/3 with layerOrder);
 *   - removeLayer  "try without it": the layer is taken off and the new top is
 *                  shown in full;
 *   - frameCut     the photo's edge cuts the person (head-and-shoulders, chest-
 *                  or waist-up): the garment is cut by the same edge. Without it
 *                  a selfie and a back view were re-framed 0/2 each, the body
 *                  grown or squashed so the whole tee would fit.
 *
 * Every other sentence is v1's (spread below), so v2 differs from v1 only in
 * the routes that use the new lines. Pinned by test/fixtures/prompts/tryon-v2/.
 * Never edit this file to change wording: add the next version.
 */

const v1 = require('./tryon-v1');

module.exports = Object.freeze({
  ...v1,
  id: 'tryon-v2',
  createdAt: '2026-11-29',
  summary: 'tryon-v1 + layerClosed and removeLayer lines for the layer choice, frameCut for cut-off photos.',

  lines: Object.freeze({
    ...v1.lines,
    layerClosed: ({ noun, layer }) =>
      `The ${layer} is closed and stays closed, buttoned or zipped exactly as it is now. Keep every pixel of the ${layer}; the new ${noun} shows only where the old top showed, at the collar or neckline; no print may appear on the ${layer}.`,
    frameCut: ({ noun, part }) =>
      `Image 1 is cropped: its bottom edge cuts the person off at the ${part}. Keep that exact crop and framing. The ${noun} is cut off by the same edge, so show only the part of it that fits inside the frame; never zoom out, shrink, enlarge or move the person, and never stretch the neck or body to fit more of the ${noun}. The head stays the same size and in the same place.`,
    removeLayer: ({ noun, layer }) =>
      `Take off the ${layer}: the person no longer wears it, and the new ${noun} is their outermost top, shown in full. Their arms and shoulders are where they were.`,
  }),
});
