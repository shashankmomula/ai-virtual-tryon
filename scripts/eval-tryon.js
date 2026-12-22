// Runs one photo through the OpenRouter try-on pipeline locally, end to end:
// photo check -> validator verdict -> route -> versioned prompt -> generation
// (with the route's fallbacks). Writes the image, the prompt and the
// generation record to tmp-results/eval/<time>/ so prompt versions can be
// compared on the same inputs (the report v5 acceptance test, one case at a time).
//
// Calls OpenRouter and costs money. Use team-account photos only: customer
// photos may not go to OpenRouter until the privacy policy names it.
// Needs OPENROUTER_API_KEY plus the usual .env (src/config validates it).
// Touches no database, bucket or deployed service.
//
//   npm run eval:tryon -- --person me.jpg --front ghost-front.png [--back ghost-back.png] \
//     --category "T-Shirts" [--title "Graphic Tee"] [--version tryon-v1]
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

const config = require('../src/config');
const logger = require('../src/utils/logger');
const openrouter = require('../src/services/openrouter.service');
const { checkPhoto } = require('../src/services/photoCheck.service');
const { detectCategory } = require('../src/tryon/categories');
const { toValidatorResponse } = require('../src/tryon/validatorResponse');
const { routeTryOn } = require('../src/tryon/router');
const { buildTryOnPrompt } = require('../src/tryon/promptBuilder');
const { preparePersonImage, cropBack } = require('../src/tryon/imagePrep');
const record = require('../src/tryon/generationRecord');

const { values: args } = parseArgs({
  options: {
    person: { type: 'string' },
    front: { type: 'string' },
    back: { type: 'string' },
    category: { type: 'string' },
    title: { type: 'string' },
    version: { type: 'string', default: config.prompts.tryOn },
  },
});

function usage(message) {
  process.stderr.write(`${message}\nUsage: npm run eval:tryon -- --person <file> --front <file> [--back <file>] --category <text> [--title <text>] [--version <id>]\n`);
  process.exit(2);
}

/** Product images go as-is; the person photo goes through imagePrep, as in the service. */
function productDataUrl(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}

async function main() {
  if (!args.person || !args.front || !args.category) usage('--person, --front and --category are required.');
  if (!config.openrouter.apiKey) usage('OPENROUTER_API_KEY is not set.');

  const outDir = path.join('tmp-results', 'eval', new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(outDir, { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(outDir, name), data);

  // 1. Photo check, and the verdict the validator would have returned.
  const personBytes = fs.readFileSync(args.person);
  const check = await checkPhoto(personBytes);
  const category = detectCategory({ productCategory: args.category, title: args.title });
  const verdict = toValidatorResponse(check.facts, { blockMinors: config.photoCheck.blockMinors });
  write('photo-check.json', JSON.stringify({ promptVersion: check.promptVersion, facts: check.facts, verdict }, null, 2));
  if (!verdict.accepted) {
    process.stdout.write(`Photo refused: ${verdict.reject_layer} — ${verdict.reject_reason}\n${outDir}\n`);
    return;
  }

  // 2. Route and prompt.
  const route = routeTryOn({ category, facts: check.facts, hasBackImage: Boolean(args.back) });
  if (route.decision !== 'generate') {
    process.stdout.write(`No generation: ${route.decision} (${route.rule})\n${outDir}\n`);
    return;
  }
  const prompt = buildTryOnPrompt({ version: args.version, category, route });
  write('prompt.txt', `${prompt.text}\n`);

  // 3. Generate, falling back down the route's model list as the worker will.
  // The photo is prepared per model: each supports its own aspect ratios.
  const productFiles = { front: args.front, back: args.back };
  const productRefs = route.images.map((side) => productDataUrl(productFiles[side]));

  let rec = record.startGenerationRecord({ jobId: path.basename(outDir), prompt, route, categoryId: category.id, photoCheck: check });
  let image = null;
  for (const modelRole of route.models) {
    const model = config.openrouter.models[modelRole];
    const startedAt = Date.now();
    try {
      const sent = await preparePersonImage(personBytes, model);
      const generated = await openrouter.generateImage({
        model,
        prompt: prompt.text,
        references: [sent.dataUrl, ...productRefs],
        aspectRatio: sent.aspectRatio,
      });
      image = { ...generated, buffer: await cropBack(generated.buffer, sent) };
      rec = record.withAttempt(rec, { modelRole, model, outcome: 'ok', durationMs: image.durationMs, costUsd: image.costUsd });
      break;
    } catch (err) {
      rec = record.withAttempt(rec, { modelRole, model, outcome: err.code || 'internal_error', durationMs: Date.now() - startedAt });
    }
  }

  const finished = record.finishGenerationRecord(rec, {
    outcome: image ? 'completed' : 'failed',
    errorCode: image ? null : rec.attempts.at(-1)?.outcome,
  });
  record.logGenerationRecord(logger, finished);
  write('record.json', JSON.stringify(finished, null, 2));
  if (image) write(`result.${image.mediaType.split('/')[1] || 'png'}`, image.buffer);

  process.stdout.write(
    `${finished.outcome}: ${finished.rule} via ${finished.model ?? 'no model'} ` +
      `(${finished.promptVersion}, ${finished.attemptCount} attempt(s), $${finished.totalCostUsd ?? '?'})\n${outDir}\n`
  );
}

main().catch((err) => {
  process.stderr.write(`${err.code ? `${err.code}: ` : ''}${err.message}\n`);
  process.exit(1);
});
