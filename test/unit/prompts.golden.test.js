/**
 * Golden prompts: pins every word of every registered prompt version.
 *
 * A failure here means a registered version's text changed. Versions are
 * frozen: revert the edit, and put the new wording in a new version
 * (src/tryon/prompts/index.js explains how).
 *
 * New version? Run once with UPDATE_PROMPT_GOLDEN=1 to write its files. That
 * mode only creates files that do not exist yet; it never rewrites the files
 * of an existing version.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TRYON_PROMPT_IDS, PHOTO_CHECK_PROMPT_IDS, getPhotoCheckPrompt, getTryOnPrompt } = require('../../src/tryon/prompts');
const { buildTryOnPrompt } = require('../../src/tryon/promptBuilder');
const { routeTryOn } = require('../../src/tryon/router');
const { detectCategory } = require('../../src/tryon/categories');
const { makeFacts } = require('../helpers/facts');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'prompts');
const UPDATE = process.env.UPDATE_PROMPT_GOLDEN === '1';
const waistUp = { framing: 'half', visible: { upper: true, legs: false, feet: false } };

// One case per route and per prompt branch (garment regions, accessory, sets).
const CASES = {
  'default-tee': [{ productCategory: 'T-Shirts' }, {}, { fabric: ['Cotton'], fit: 'Relaxed' }],
  'back-view': [{ productCategory: 'T-Shirts' }, { facing: 'back' }],
  'back-view-no-back-image': [{ productCategory: 'T-Shirts' }, { facing: 'back' }, {}, false],
  'outer-layer': [{ productCategory: 'T-Shirts' }, { outerLayers: ['open denim jacket'] }],
  'back-under-outer-layer': [{ productCategory: 'Shirts' }, { facing: 'back', outerLayers: ['black blazer'] }],
  closeup: [{ productCategory: 'Shirts' }, { ...waistUp, framing: 'closeup' }],
  'crop-to-regular': [{ productCategory: 'T-Shirts' }, { topLength: 'crop' }],
  'two-parts': [{ productCategory: 'Trousers' }, { longTopOverBottoms: true, topLength: 'long' }],
  'jacket-product': [{ productCategory: 'Jackets' }, { outerLayers: ['grey hoodie'] }],
  saree: [{ productCategory: 'Sarees' }, { gender: { value: 'woman', confidence: 'high' } }],
  'kurta-set': [{ productCategory: 'Kurta Sets' }, {}],
  sunglasses: [{ productCategory: 'Sunglasses' }, {}],
  'stacked-lines': [
    { productCategory: 'T-Shirts' },
    { bwPhoto: true, keepItems: ['shoulder bag strap'], people: 2, target: 'man on the left, black tee' },
  ],
  'closeup-cut-at-chest': [{ productCategory: 'T-Shirts' }, { ...waistUp, framing: 'closeup', lowestVisible: 'chest' }],
  'back-cut-at-shoulders': [{ productCategory: 'T-Shirts' }, { ...waistUp, facing: 'back', framing: 'closeup', lowestVisible: 'shoulders' }],
  // Layer choice (router-v2, tryon-v2 lines). Skipped for versions without the line.
  'closed-outer-layer': [{ productCategory: 'T-Shirts' }, { outerLayers: ['black wool coat'], outerLayerClosed: true }],
  'outer-layer-removed': [{ productCategory: 'T-Shirts' }, { outerLayers: ['olive jacket'] }, {}, true, 'remove'],
  'back-outer-layer-removed': [
    { productCategory: 'T-Shirts' }, { facing: 'back', outerLayers: ['olive jacket'] }, {}, true, 'remove',
  ],
};

function compare(file, actual) {
  if (!fs.existsSync(file)) {
    if (!UPDATE) assert.fail(`Missing golden file ${path.relative(process.cwd(), file)}. Run with UPDATE_PROMPT_GOLDEN=1 to create it.`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${actual}\n`);
    return;
  }
  const expected = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '');
  assert.equal(actual, expected, `${path.basename(file)} changed. Prompt versions are frozen: add a new version instead.`);
}

for (const version of TRYON_PROMPT_IDS) {
  for (const [name, [product, facts, catalogue = {}, hasBackImage = true, layerChoice = null]] of Object.entries(CASES)) {
    const category = detectCategory(product);
    const route = routeTryOn({ category, facts: makeFacts(facts), hasBackImage, layerChoice });
    const lines = getTryOnPrompt(version).lines;
    const supported = route.lines.every(({ key }) => lines[key]);
    test(`${version} / ${name} is unchanged`, { skip: !supported && 'route needs a newer prompt version' }, () => {
      assert.equal(route.decision, 'generate', name);
      const built = buildTryOnPrompt({ version, category, route, product: catalogue });
      assert.equal(built.promptVersion, version);
      compare(path.join(FIXTURES, version, `${name}.txt`), built.text);
    });
  }
}

for (const version of PHOTO_CHECK_PROMPT_IDS) {
  test(`${version} is unchanged`, () => {
    compare(path.join(FIXTURES, `${version}.txt`), getPhotoCheckPrompt(version).text);
  });
}

test('age-check-v1 is unchanged', () => {
  const ageCheck = require('../../src/tryon/prompts/age-check-v1');
  compare(path.join(FIXTURES, `${ageCheck.id}.txt`), ageCheck.text);
});
