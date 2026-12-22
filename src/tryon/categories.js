/**
 * Product categories for the OpenRouter try-on.
 *
 * The catalogue has ~29 raw category strings for ~20 real categories ("T-",
 * "upper_body", "Kurta" vs "Kurtas", "Sarees", "Co-ord Sets"). Passing those
 * straight to a prompt is what turned a saree into a black top in the Lab
 * (report v5, R2). This module maps them onto one fixed set.
 *
 * Ported from the Try-On Lab (Aeza-V1/tools/openrouter-tryon/public/prompts.js)
 * with three changes from the report:
 *   - `offered`: swimwear, innerwear, socks and braces are not offered
 *     ("policy decisions locked"); socks and braces were "held" in the Lab and
 *     came out held in the hand 8 of 8 times.
 *   - `needsLegs` / `needsFeet`: the item cannot be shown on a photo that stops
 *     above them (GPT invents legs, Seedream hides the item).
 *   - crop-top detection, for the crop-top -> regular-top route.
 *
 * `region` decides what else in the outfit stays: upper | outer | lower | full | accessory.
 */

/** @typedef {'upper'|'outer'|'lower'|'full'|'accessory'} Region */

/**
 * @typedef {object} Category
 * @property {string} id
 * @property {string} noun      what the prompt calls the item
 * @property {boolean} [plural]
 * @property {Region} region
 * @property {string} detail    what must be copied from the product
 * @property {string} [wear]    how it is worn, when that is not obvious
 * @property {boolean} [notOffered]
 */

/** @type {Category[]} */
const CATEGORIES = [
  // Upper body
  { id: 'tshirt', noun: 'T-shirt', region: 'upper',
    detail: 'the same neckline, sleeve length, hem length and any print or graphic at the same size and position' },
  { id: 'shirt', noun: 'shirt', region: 'upper',
    detail: 'the same collar, placket and buttons, cuffs, pocket placement, hem shape and length, and pattern scale (stripes and checks keep their width and direction)' },
  { id: 'top', noun: 'top', region: 'upper',
    detail: 'the same neckline, straps or sleeves, any ties, ruffles or cut-outs, and hem length' },
  { id: 'polo', noun: 'polo shirt', region: 'upper',
    detail: 'the same collar, button placket, sleeve length and any logo or embroidery at the same size and position' },
  { id: 'knit', noun: 'sweatshirt', region: 'upper',
    detail: 'the same neckline or hood, ribbed cuffs and hem, knit or fleece texture, and any print at the same size and position' },
  { id: 'kurta', noun: 'kurta', region: 'upper',
    detail: 'the same neckline and placket, sleeve length, side slits, hem length on the leg, and every embroidery, block print or border motif at the same scale and placement' },

  // Outerwear
  { id: 'jacket', noun: 'jacket', region: 'outer',
    detail: 'the same collar or lapels, closures, pockets, sleeve length and length on the body, keeping its structure and thickness' },
  { id: 'waistcoat', noun: 'waistcoat', region: 'outer',
    detail: 'the same neckline, buttons, length and fabric, layered over what they are already wearing' },

  // Lower body
  { id: 'trousers', noun: 'trousers', plural: true, region: 'lower',
    detail: 'the same waistband, rise, pockets, pleats or cargo flaps, leg shape (slim stays slim, wide stays wide) and hem length' },
  { id: 'jeans', noun: 'jeans', plural: true, region: 'lower',
    detail: 'the same denim wash and fading, stitching colour, rivets, pockets, rise, leg shape and hem (raw, rolled or ripped exactly as shown)' },
  { id: 'shorts', noun: 'shorts', plural: true, region: 'lower',
    detail: 'the same waistband, pockets, leg opening and length on the thigh' },
  { id: 'skirt', noun: 'skirt', region: 'lower',
    detail: 'the same waistband, length on the leg, pleats or flare, slits and pattern' },
  { id: 'trackpants', noun: 'track pants', plural: true, region: 'lower',
    detail: 'the same waistband and drawstring, side stripes or panels, cuffed or open hems and fabric sheen' },

  // Full body
  { id: 'dress', noun: 'dress', region: 'full',
    detail: 'the same neckline, sleeves or straps, waist seam position, length on the leg, flare, slits and print scale' },
  { id: 'jumpsuit', noun: 'jumpsuit', region: 'full',
    detail: 'the same neckline, sleeves, waist detail, leg shape and length' },
  { id: 'kaftan', noun: 'kaftan', region: 'full',
    detail: 'the same loose, flowing cut, neckline, sleeve openings, length and print placement' },

  // Sets
  { id: 'coord', noun: 'co-ord set', region: 'full',
    detail: "both matching pieces together, the top and the bottom, with the same fabric, print and colour on each, and each piece's own neckline, sleeves, length and leg shape" },
  { id: 'shirtpant', noun: 'shirt and trousers set', region: 'full',
    detail: "both pieces together: the shirt's collar, buttons and length and the trousers' waistband and leg shape, with matching fabric" },
  { id: 'tracksuit', noun: 'tracksuit', region: 'full',
    detail: 'both pieces with the same zips, stripes, panels and fabric sheen' },

  // Indian ethnic
  { id: 'kurtaset', noun: 'kurta set', region: 'full',
    detail: "the kurta with its matching bottoms (and the dupatta if one is shown), keeping the kurta's neckline, sleeves, slits and length, the bottoms' shape, and every embroidery, print and border at the same scale and placement",
    wear: 'the kurta, its matching bottoms, and the dupatta draped exactly as styled in the product images if one is included' },
  { id: 'saree', noun: 'saree', region: 'full',
    detail: 'the same base colour, border width and motifs, pallu design, print or weave, and sheen of the fabric (silk, cotton, georgette or organza)',
    wear: 'the saree draped in the classic Nivi style with neat pleats tucked at the front of the waist and the pallu taken over the left shoulder, falling down the back (follow the drape shown in the product images if it differs), with the matching blouse' },
  { id: 'lehenga', noun: 'lehenga', region: 'full',
    detail: "the flared skirt's volume, panels and border, the blouse's neckline and sleeves, the dupatta's border, and all embroidery and embellishment at the same scale",
    wear: 'the lehenga skirt at the waist, its matching blouse, and the dupatta draped as styled in the product images' },

  // Not offered (report v5: "Swimwear, socks, innerwear: not offered")
  { id: 'swim', noun: 'swimwear', region: 'full', notOffered: true,
    detail: 'the same cut, straps, coverage and print' },
  { id: 'innerwear', noun: 'innerwear', region: 'lower', notOffered: true,
    detail: 'the same waistband, branding, cut and fabric' },
  { id: 'support', noun: 'item', region: 'accessory', notOffered: true,
    detail: 'the same shape and colour' },

  // Accessories: nothing else changes
  { id: 'bag', noun: 'bag', region: 'accessory',
    wear: 'carrying the bag naturally the way this kind of bag is carried — on the shoulder, across the body or in the hand — with the strap at its designed length and the bag at its true size relative to their body',
    detail: 'the same shape, size, hardware, strap, stitching and any logo' },
  { id: 'sunglasses', noun: 'sunglasses', plural: true, region: 'accessory',
    wear: 'wearing the sunglasses properly on their face, resting on the bridge of the nose and over the ears, sized to their face',
    detail: 'the same frame shape, frame colour, lens tint and reflections, and temple details' },
  { id: 'necklace', noun: 'necklace', region: 'accessory',
    wear: 'wearing the necklace around their neck, lying naturally on the skin or over the clothing at its designed length',
    detail: 'the same chain, pendant shape, metal colour and stones at true size' },
  { id: 'earrings', noun: 'earrings', plural: true, region: 'accessory',
    wear: 'wearing the earrings on both earlobes at their true size, hanging naturally with gravity',
    detail: 'the same design, metal colour and stones' },
  { id: 'ring', noun: 'ring', region: 'accessory',
    wear: 'wearing the ring on a finger of a visible hand, at its true size relative to the finger',
    detail: 'the same band, setting, metal colour and stones' },
  { id: 'bracelet', noun: 'bracelet', region: 'accessory',
    wear: 'wearing the bracelet on a visible wrist, at its true size and sitting naturally',
    detail: 'the same links or beads, metal colour and charms' },
  { id: 'watch', noun: 'watch', region: 'accessory',
    wear: 'wearing the watch on a visible wrist, the dial facing out at its true size',
    detail: 'the same dial, case, strap and colour' },
  { id: 'belt', noun: 'belt', region: 'accessory',
    wear: 'wearing the belt at the waist, through the trouser loops if there are any, otherwise over the garment at the natural waist',
    detail: 'the same strap width, leather or fabric texture, buckle shape and metal colour' },
  { id: 'footwear', noun: 'shoes', plural: true, region: 'accessory',
    wear: 'wearing the shoes on both feet, sized to their feet and standing naturally',
    detail: 'the same shape, sole, laces or straps, colour and branding' },
  { id: 'cap', noun: 'cap', region: 'accessory',
    wear: 'wearing the cap on their head, sized to their head, with their hair falling naturally around it',
    detail: 'the same shape, brim, colour and any logo or embroidery' },
  { id: 'scarf', noun: 'dupatta', region: 'accessory',
    wear: 'wearing the dupatta draped naturally over their shoulders, or the way it is styled in the product images, with soft folds that follow gravity and their pose',
    detail: 'the same fabric weight and sheerness, border, tassels, print or embroidery and colour' },
  { id: 'held', noun: 'product', region: 'accessory',
    wear: 'holding the product naturally in one hand at its true size, as if posing with it',
    detail: 'the same shape, size, colour, material, label and branding' },
];

const CATEGORY_BY_ID = Object.freeze(Object.fromEntries(CATEGORIES.map((c) => [c.id, Object.freeze(c)])));

// First match wins, so narrow types come before the broad ones that would
// catch them (kurta set before kurta, t-shirt before shirt, jeans before pants).
const RULES = [
  [/\b(sarees?|sari)\b/, 'saree'],
  [/\b(lehenga|lehnga|ghagra)\b/, 'lehenga'],
  [/\b(kurta|kurti|salwar|anarkali)\s*(sets?|suits?)\b|\bethnic\s*wear\b|\bsalwar\s*suit\b|\bsharara\b|\bpalazzo\s*set\b/, 'kurtaset'],
  [/\bshirt\s*(&|and)\s*pants?\b|\bshirt\s*(&|and)\s*trousers?\b/, 'shirtpant'],
  [/\b(co-?ord|coord|pant\s*suits?|two[- ]piece|matching\s*set)\b/, 'coord'],
  [/\b(tracksuits?|track\s*suits?)\b/, 'tracksuit'],
  [/\b(bikinis?|swimwear|swimsuits?|monokini|swim)\b/, 'swim'],
  // Sports bras and bralettes are offered tops (report v5, final round); only
  // other bras and underwear are innerwear.
  [/\bsports?\s*bras?\b/, 'top'],
  [/\b(trunks?|briefs?|boxers?|innerwear|lingerie|bras?|panties)\b/, 'innerwear'],
  [/\b(socks?|posture\s*correctors?|braces?|knee\s*supports?|shapewear)\b/, 'support'],
  [/\b(kaftans?|caftans?)\b/, 'kaftan'],
  [/\b(jumpsuits?|playsuits?|rompers?|dungarees?)\b/, 'jumpsuit'],
  [/\b(dress|dresses|gowns?|evening\s*dress)\b/, 'dress'],
  [/\b(sunglasses|eyewear|spectacles|shades)\b/, 'sunglasses'],
  [/\b(bags?|totes?|handbags?|clutch|backpacks?|sling|purse|wallets?)\b/, 'bag'],
  [/\b(necklaces?|pendants?|chains?|chokers?)\b/, 'necklace'],
  [/\b(earrings?|studs|jhumkas?|hoops)\b/, 'earrings'],
  [/\b(rings?)\b/, 'ring'],
  [/\b(bracelets?|bangles?|cuffs?|kada)\b/, 'bracelet'],
  [/\b(watch|watches)\b/, 'watch'],
  [/\b(belts?)\b/, 'belt'],
  [/\b(shoes|sneakers|sandals|heels|boots|loafers|slides|flats|footwear|juttis?|mojaris?)\b/, 'footwear'],
  [/\b(caps?|hats?|beanies?|headpieces?|hair\s*accessor(y|ies)|headbands?)\b/, 'cap'],
  [/\b(dupattas?|scarf|scarves|stoles?|shawls?)\b/, 'scarf'],
  [/\b(tumblers?|bottles?|keychains?|gift\s*box|fragrances?|perfumes?|equipment|gloves|facepiece|face\s*accessory)\b/, 'held'],
  [/\b(jeans|denims?)\b/, 'jeans'],
  [/\b(track\s*pants?|joggers?|sweatpants?)\b/, 'trackpants'],
  [/\b(skirts?|skorts?)\b/, 'skirt'],
  [/\b(shorts|bermudas?)\b/, 'shorts'],
  [/\b(trousers?|pants?|cargos?|chinos?|palazzos?|leggings?|churidars?|bottoms?|lower_body)\b/, 'trousers'],
  [/\b(waistcoats?|vests?|nehru\s*jacket|shrugs?|kimonos?|cardigans?)\b/, 'waistcoat'],
  [/\b(jackets?|blazers?|coats?|overshirts?|shackets?|bombers?)\b/, 'jacket'],
  [/\b(kurtas?|kurtis?|tunics?)\b/, 'kurta'],
  [/\b(hoodies?|sweatshirts?|sweaters?|jumpers?|pullovers?)\b/, 'knit'],
  [/\b(polos?|polo\s*shirts?)\b/, 'polo'],
  // "T-" is a real catalogue category string (a truncated "T-shirts").
  [/\b(t-?shirts?|tees?)\b|\bt-(?=\s|$)/, 'tshirt'],
  [/\b(shirts?)\b/, 'shirt'],
  [/\b(tops?|blouses?|tanks?|tank\s*tops?|camis?|crop|bodysuits?|corsets?|bralettes?|upper_body)\b/, 'top'],
];

const SET_IDS = new Set(['coord', 'kurtaset', 'shirtpant', 'tracksuit', 'saree', 'lehenga']);
const BODY_PART_FALLBACK = { top: 'top', upper: 'top', bottom: 'trousers', lower: 'trousers', full_body: 'dress', full: 'dress' };
const CROP_PATTERN = /\bcrop(ped)?\b/;

function match(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return null;
  for (const [re, id] of RULES) if (re.test(t)) return id;
  return null;
}

/**
 * The category of a catalogue product. The catalogue category goes first, then
 * the product type, then the title, then the body-part tag. The title may
 * refine the catalogue category, never contradict it: a whole set always wins,
 * a "Shirts" item titled "... Tee" is a T-shirt, and a generic "Tops" item can
 * become another upper-body type.
 *
 * The title is read here to classify and nowhere else: free catalogue text
 * never reaches a prompt (report v5: titles hijacked 3 of 4 images).
 *
 * @param {{productCategory?: string|null, productType?: string|null, title?: string|null, bodyPartTag?: string|null}} product
 * @returns {Category & {isCropTop: boolean}}
 */
function detectCategory(product = {}) {
  const fromCat = match(product.productCategory) || match(product.productType);
  const fromTitle = match(product.title);
  const region = (id) => CATEGORY_BY_ID[id]?.region;

  let id = fromCat;
  if (
    fromTitle &&
    (!fromCat ||
      SET_IDS.has(fromTitle) ||
      (fromCat === 'shirt' && fromTitle === 'tshirt') ||
      (fromCat === 'top' && (region(fromTitle) === 'upper' || region(fromTitle) === 'outer')))
  ) {
    id = fromTitle;
  }
  id ||= BODY_PART_FALLBACK[String(product.bodyPartTag || '').trim().toLowerCase()] || 'top';

  const category = CATEGORY_BY_ID[id];
  const text = `${product.productCategory || ''} ${product.productType || ''} ${product.title || ''}`.toLowerCase();
  return { ...category, isCropTop: category.region === 'upper' && CROP_PATTERN.test(text) };
}

/** Whether the item cannot be shown on a photo that stops above the legs. */
function needsLegs(category) {
  return category.region === 'lower' || category.region === 'full';
}

/** Whether the item cannot be shown on a photo without feet. */
function needsFeet(category) {
  return category.id === 'footwear';
}

module.exports = { CATEGORIES, CATEGORY_BY_ID, detectCategory, needsLegs, needsFeet };
