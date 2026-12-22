// First: the ECS secret arrives as one variable (see app-secrets.js).
require('./app-secrets').applyAppSecrets();
require('dotenv').config();

const {
  TRYON_PROMPT_IDS,
  PHOTO_CHECK_PROMPT_IDS,
  LATEST_TRYON_PROMPT,
  LATEST_PHOTO_CHECK_PROMPT,
  getTryOnPrompt,
} = require('../tryon/prompts');
const { LINE_KEYS } = require('../tryon/router');

/**
 * Env var specification. `required: true` vars must be present at startup —
 * in production they arrive from AWS Secrets Manager, locally from .env.
 */
const SPEC = [
  { key: 'NODE_ENV', path: 'env', default: 'development' },
  { key: 'PORT', path: 'port', default: '8080', parse: Number },
  { key: 'LOG_LEVEL', path: 'logLevel', default: 'info' },

  { key: 'DATABASE_URL', path: 'db.url', required: true },
  { key: 'DATABASE_POOL_MAX', path: 'db.poolMax', default: '10', parse: Number },

  { key: 'VTON_SERVICE_SECRET', path: 'jwt.secret', required: true },
  { key: 'JWT_ISSUER', path: 'jwt.issuer', default: 'aeza-main-app' },
  { key: 'JWT_AUDIENCE', path: 'jwt.audience', default: 'vton-microservice' },
  { key: 'JWT_EXPIRY_SECONDS', path: 'jwt.expirySeconds', default: '60', parse: Number },

  { key: 'GOOGLE_CREDENTIALS_JSON', path: 'gcp.credentialsJson', required: true },
  { key: 'GCP_PROJECT_ID', path: 'gcp.projectId', required: true },
  // Optional: only needed for the GCS-based try-on path. The base64 fallback
  // path works without them, so they stay optional to keep tests runnable.
  // One bucket with folders (results/<jobId>/ for output). GCS_BUCKET fills in
  // whichever of the two below is unset, so a single variable is enough; setting
  // either one explicitly still wins.
  { key: 'GCS_BUCKET', path: 'gcp.bucket', default: '' },
  { key: 'GCS_UPLOAD_BUCKET', path: 'gcp.uploadBucket', default: '' },
  { key: 'GCS_RESULTS_BUCKET', path: 'gcp.resultsBucket', default: '' },

  // pg-boss runs on DATABASE_URL — no separate queue service to configure.
  { key: 'QUEUE_CONCURRENCY', path: 'queue.concurrency', default: '3', parse: Number },
  { key: 'QUEUE_RETRY_LIMIT', path: 'queue.retryLimit', default: '3', parse: Number },
  { key: 'QUEUE_RETRY_DELAY_SECONDS', path: 'queue.retryDelay', default: '5', parse: Number },

  // ── OpenRouter: every try-on runs here. VALIDATION_ENGINE picks who answers
  // /validate: the YOLO validator (default), both (shadow) or the photo check.
  { key: 'VALIDATION_ENGINE', path: 'engines.validation', default: 'yolo', oneOf: ['yolo', 'shadow', 'llm'] },
  { key: 'OPENROUTER_API_KEY', path: 'openrouter.apiKey', required: true },
  { key: 'OPENROUTER_BASE_URL', path: 'openrouter.baseUrl', default: 'https://openrouter.ai/api/v1' },
  { key: 'OPENROUTER_IMAGE_TIMEOUT_MS', path: 'openrouter.imageTimeoutMs', default: '120000', parse: Number },
  // Whole job, every model attempt included. The backend stops polling after
  // 3 minutes, so a job must settle well inside that.
  { key: 'OPENROUTER_JOB_BUDGET_MS', path: 'openrouter.jobBudgetMs', default: '150000', parse: Number },
  // Model ids as OpenRouter's /images/models lists them (report v5 routing map).
  { key: 'OPENROUTER_MODEL_SEEDREAM', path: 'openrouter.models.seedream', default: 'bytedance-seed/seedream-5-0-flash' },
  { key: 'OPENROUTER_MODEL_GPT', path: 'openrouter.models.gpt', default: 'openai/gpt-image-2' },
  { key: 'OPENROUTER_MODEL_SEEDREAM_FALLBACK', path: 'openrouter.models.seedreamFallback', default: 'bytedance-seed/seedream-5-5' },
  // Prompt versions (src/tryon/prompts). Ids are checked against the registry
  // at startup, so a typo stops the service instead of silently falling back.
  // The canary sends a stable share of jobs (by job id) to a newer version.
  { key: 'PROMPT_VERSION', path: 'prompts.tryOn', default: LATEST_TRYON_PROMPT, oneOf: TRYON_PROMPT_IDS },
  { key: 'PROMPT_VERSION_CANARY', path: 'prompts.tryOnCanary', default: '', oneOf: TRYON_PROMPT_IDS },
  { key: 'PROMPT_CANARY_PERCENT', path: 'prompts.tryOnCanaryPercent', default: '0', parse: Number },
  { key: 'PHOTO_CHECK_PROMPT_VERSION', path: 'prompts.photoCheck', default: LATEST_PHOTO_CHECK_PROMPT, oneOf: PHOTO_CHECK_PROMPT_IDS },
  // The vision model that reads the person photo (replaces YOLO and the L8 call).
  { key: 'PHOTO_CHECK_MODEL', path: 'photoCheck.model', default: 'google/gemini-3.1-flash-lite' },
  { key: 'PHOTO_CHECK_TIMEOUT_MS', path: 'photoCheck.timeoutMs', default: '20000', parse: Number },
  // POST /validate, the YOLO validator's contract. Same secret and audience the
  // validator uses, so the backend's YOLO_* settings work unchanged, and a
  // token minted for /api cannot authenticate here (different audience).
  { key: 'YOLO_SERVICE_SECRET', path: 'validator.secret', default: '' },
  { key: 'YOLO_JWT_ISSUER', path: 'validator.issuer', default: 'aeza-main-app' },
  { key: 'YOLO_JWT_AUDIENCE', path: 'validator.audience', default: 'yolo-validation' },
  // Shadow mode forwards here and returns the validator's own verdict. In ECS
  // the validator is in the same task, so localhost reaches it.
  { key: 'VALIDATOR_UPSTREAM_URL', path: 'validator.upstreamUrl', default: 'http://127.0.0.1:8000/validate' },
  // Under-18 photos are refused (report v5, "policy decisions locked").
  { key: 'PHOTO_CHECK_BLOCK_MINORS', path: 'photoCheck.blockMinors', default: 'true', oneOf: ['true', 'false'], parse: (v) => v === 'true' },
  // A second, single-question look (prompts/age-check-v1.js) before refusing a
  // photo as under 18; both answers must say adult. 'false' refuses on the
  // photo check's answer alone, as before 30 Nov 2026.
  { key: 'PHOTO_CHECK_CONFIRM_MINORS', path: 'photoCheck.confirmMinors', default: 'true', oneOf: ['true', 'false'], parse: (v) => v === 'true' },

  // AWS is unused for now — S3 result storage lands with the ECS work.
  { key: 'AWS_REGION', path: 'aws.region', default: 'us-east-1' },
  { key: 'S3_BUCKET', path: 'aws.s3Bucket', default: '' },
  { key: 'S3_PUBLIC_BASE_URL', path: 'aws.s3PublicBaseUrl', default: '' },
];

function setPath(target, path, value) {
  const parts = path.split('.');
  const leaf = parts.pop();
  const parent = parts.reduce((node, part) => (node[part] ??= {}), target);
  parent[leaf] = value;
}

function load() {
  const missing = [];
  const invalid = [];
  const config = {};

  for (const { key, path, required, default: fallback, parse, oneOf } of SPEC) {
    const raw = process.env[key];
    const value = raw === undefined || raw === '' ? fallback : raw;

    if (value === undefined) {
      if (required) missing.push(key);
      continue;
    }

    // An empty optional value ('' default) means "not set", not an invalid choice.
    if (oneOf && value !== '' && !oneOf.includes(value)) {
      invalid.push(`${key} (expected one of ${oneOf.join(' | ')}, got "${value}")`);
      continue;
    }

    const parsed = parse ? parse(value) : value;
    if (parse === Number && !Number.isFinite(parsed)) {
      invalid.push(`${key} (expected a number, got "${value}")`);
      continue;
    }
    setPath(config, path, parsed);
  }

  const canaryPercent = config.prompts?.tryOnCanaryPercent;
  if (canaryPercent !== undefined && (canaryPercent < 0 || canaryPercent > 100)) {
    invalid.push(`PROMPT_CANARY_PERCENT (expected 0–100, got "${canaryPercent}")`);
  }

  // The router can ask for any of its lines; a try-on prompt version without
  // one (rolling PROMPT_VERSION back to tryon-v1 under router-v2) would fail
  // every job on that route, so it is refused here instead.
  for (const key of ['PROMPT_VERSION', 'PROMPT_VERSION_CANARY']) {
    const id = key === 'PROMPT_VERSION' ? config.prompts?.tryOn : config.prompts?.tryOnCanary;
    if (!id || !TRYON_PROMPT_IDS.includes(id)) continue;
    const lacking = LINE_KEYS.filter((line) => !getTryOnPrompt(id).lines[line]);
    if (lacking.length) invalid.push(`${key} (${id} has no router line ${lacking.join(', ')})`);
  }

  // This service answers /validate only when validation is not left to YOLO.
  if (config.engines?.validation && config.engines.validation !== 'yolo' && !config.validator?.secret) {
    missing.push('YOLO_SERVICE_SECRET (required when VALIDATION_ENGINE is shadow or llm)');
  }

  if (missing.length || invalid.length) {
    const lines = ['Invalid service configuration.'];
    if (missing.length) {
      lines.push(`Missing required environment variables:\n  - ${missing.join('\n  - ')}`);
    }
    if (invalid.length) {
      lines.push(`Invalid environment variables:\n  - ${invalid.join('\n  - ')}`);
    }
    lines.push('See .env.example for the full list and expected format.');
    throw new Error(lines.join('\n\n'));
  }

  if (config.gcp.bucket) {
    config.gcp.uploadBucket ||= config.gcp.bucket;
    config.gcp.resultsBucket ||= config.gcp.bucket;
  }

  config.isProduction = config.env === 'production';
  config.isTest = config.env === 'test';
  return Object.freeze(config);
}

module.exports = load();
