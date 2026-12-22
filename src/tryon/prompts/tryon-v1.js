/**
 * Try-on prompt, version tryon-v1. FROZEN.
 *
 * Every word of a version is pinned by golden files (test/fixtures/prompts/
 * tryon-v1/), so a result can always be traced to the exact wording that made
 * it. Never edit this file to change the wording: copy it to the next version,
 * register that in ./index.js, and point PROMPT_VERSION at it. The same rule
 * as the backend's tryOnPrompts.ts ("bump the version key rather than editing
 * in place"), enforced by the golden test instead of by memory.
 *
 * Source: the Try-On Lab's prompt builder (Aeza-V1/tools/openrouter-tryon/
 * public/prompts.js), structure and sentences kept verbatim, plus report v5:
 *   - no catalogue colour, title or other free text (fabric and fit only);
 *   - "keep mine" only (the Lab's "style around it" made no visible difference);
 *   - rules 1–5 and the routed lines. Rule 4 and every routed line use the
 *     report's quoted wording; rules 1, 2, 3 and 5 are not quoted there and are
 *     written from the failure each fixed (to confirm against the Lab's r3 runs).
 */

const REALISM =
  "Render it as a real photograph, not a digital composite or AI-generated look: the fabric has natural folds, creases and wrinkles that follow this exact pose and gravity, soft contact shadows and slight compression where it meets the body and where arms or joints bend, and the texture and sheen of the real material. Match the original photo's lighting direction, colour temperature, grain, depth of field and sharpness exactly, so the item reads as physically worn and photographed in that scene, never pasted on, plastic-smooth or airbrushed. Skin keeps its real texture.";

const ACCESSORY_REALISM =
  "Render it as a real photograph, not a digital composite or AI-generated look: the item has the true texture, finish and reflections of its material, sits at the correct scale and perspective for this pose and camera, and casts soft contact shadows where it touches skin or clothing. Match the original photo's lighting direction, colour temperature, grain, depth of field and sharpness exactly, so it reads as physically worn or held in that scene, never pasted on.";

const PRESERVE_CLOTHING =
  'Everything else in Image 1 stays exactly as it is: the same person with the same face, expression, skin tone, hair, body shape and proportions, hands, pose, background, lighting, camera angle and framing. Where the new garment shows skin, neck, arms or jewellery, keep them sharp and natural, matching the original photo.';

const PRESERVE_ACCESSORY =
  'Do not change any of their clothing. Everything else in Image 1 stays exactly as it is: the same person with the same face, expression, skin tone, hair, body, hands, pose, outfit, background, lighting, camera angle and framing.';

const IMAGE_KIND_TEXT = {
  front: 'a ghost-mannequin photo of the FRONT of the',
  back: 'a ghost-mannequin photo of the BACK of the',
};

/** "a", "a and b", "a, b and c" */
function listPhrase(items) {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Singular or plural form, for nouns like "trousers" and "sunglasses". */
const agree = (plural, singular, pluralForm) => (plural ? pluralForm : singular);

module.exports = Object.freeze({
  id: 'tryon-v1',
  createdAt: '2026-11-26',
  summary: 'Lab prompt structure + report v5 rules 1–5 and routed lines; no colour or free text.',

  images({ images, noun }) {
    const lines = images.map((kind, i) => `Image ${i + 2} is ${IMAGE_KIND_TEXT[kind]} ${noun}.`);
    lines.push(
      `A ghost-mannequin photo shows the ${noun} alone, shaped as if worn by an invisible body, so its true cut, colour and details are clear.`
    );
    if (images.length > 1) lines.push('They all show the same item.');
    return `Image 1 is a photo of a person. ${lines.join(' ')}`;
  },

  task({ accessory, wear, noun, imgs }) {
    return `Edit Image 1 so that this same person is ${accessory ? wear : `wearing ${wear || `the ${noun} from the ${imgs}`}`}.`;
  },

  copy({ plural, noun, detail, imgs }) {
    return `Copy ${agree(plural, 'this', 'these')} ${noun} exactly as shown: the same colour and shade, fabric and texture, ${detail}. Use only the ${noun} ${agree(plural, 'itself', 'themselves')} from the ${imgs}; ignore any model, mannequin or hanger, their face, body, pose and other clothes, and the background, props, watermarks and text.`;
  },

  /** @param {string[]} bits e.g. ["fabric: cotton", "fit: relaxed"] */
  facts(bits) {
    return bits.length ? `Catalog details, for reference only (the photos win if they disagree): ${bits.join('; ')}.` : '';
  },

  fit: "It fits as designed, in this person's own size: shaped by their real body and posture, with natural ease, never stretched, shrunk or reshaped to their silhouette in a way the garment would not allow.",

  keep({ region, noun, categoryId }) {
    switch (region) {
      case 'accessory':
        return '';
      case 'outer':
        return `Layer the ${noun} over what they are already wearing, with the clothing underneath showing naturally at the neckline and front opening. Keep their own bottoms, shoes and accessories exactly as they are.`;
      case 'upper':
        return 'It replaces only the clothing on their upper body. Keep their own bottoms, shoes and accessories exactly as they are, tucked or untucked the way the product images style it.';
      case 'lower':
        return 'It replaces only the clothing on their lower body. Keep their own top, shoes and accessories exactly as they are, with the top falling over or tucked into the waistband the way it naturally would.';
      default:
        return `It replaces their whole outfit${['saree', 'lehenga', 'kurtaset'].includes(categoryId) ? '' : ' on the upper and lower body'}. Keep their own shoes and accessories if they suit it.`;
    }
  },

  realism: { garment: REALISM, accessory: ACCESSORY_REALISM },
  preserve: { garment: PRESERVE_CLOTHING, accessory: PRESERVE_ACCESSORY },

  /** Rules 1–5. Garment-only rules are skipped for accessories. */
  rules({ accessory, plural, region, noun, images }) {
    const out = [];
    if (!accessory) {
      // Rule 1, wrong garment shape: a vest became a jacket, a polo changed the jeans.
      out.push(
        `The ${noun} ${agree(plural, 'stays', 'stay')} the same kind of garment as in the product images, and any clothing that is not being replaced keeps its own type, colour and length.`
      );
    }
    // Rule 2, photo handling: a background was replaced and a body reshaped.
    out.push('The background and the body shape and proportions stay exactly as in Image 1, unedited.');
    if (!accessory) {
      // Rule 3, length: a cropped top became a floor-length dress.
      const measures = region === 'lower' ? 'length and fit' : 'length, sleeve length and fit';
      out.push(
        `Take the ${measures} of the ${noun} from the product images, not from the clothes the person is wearing now.`
      );
      // Rule 4, back views (the report's wording).
      out.push(
        images.includes('back')
          ? 'If the person is seen from behind, show the back of the garment as in the back image; never put front prints on the back.'
          : 'If the person is seen from behind, show the back of the garment; never put front prints on the back.'
      );
    }
    // Rule 5, colour treatment: B&W and filtered photos stay that way.
    out.push("The new item follows the photo's own colour treatment, grain and sharpness.");
    return out;
  },

  /** The router's lines (router.js keys), in the report's words. */
  lines: Object.freeze({
    layerOrder: ({ noun, layer }) =>
      `Layer order from the body out: the new ${noun}, then the ${layer}. The ${layer} covers part of the ${noun}; keep every pixel of the ${layer}; show the ${noun} only where the old top was visible; no print may appear on the ${layer}.`,
    hiddenUnderLayer: ({ noun, layer }) =>
      `Seen from behind; the ${layer} completely covers the new ${noun}; it is not visible except maybe a hem strip; keep the ${layer} pixel-identical, no print on it.`,
    backView: () => 'The person is seen from behind.',
    keepCrop: () => 'Keep the same tight crop.',
    lengthFromProduct: ({ noun }) =>
      `This ${noun} is regular length: show its full length as in the product image and do not crop it.`,
    twoParts: ({ noun }) =>
      `Work in two parts. Everything from the head down to the bottom hem of the kurta stays pixel-identical, including the kurta length. Below the hem, replace the ${noun}. The waistband of the new ${noun} stays hidden under the kurta.`,
    blackAndWhite: () => 'The photo is black and white. Render the new garment in black and white too.',
    keepItems: ({ items }) => `Keep the ${listPhrase(items)} exactly as ${agree(items.length > 1, 'it is', 'they are')}.`,
    onlyTarget: ({ target }) => `Change only the ${target}; everyone else stays.`,
  }),
});
