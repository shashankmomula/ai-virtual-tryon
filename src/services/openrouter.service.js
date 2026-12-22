const axios = require('axios');
const config = require('../config');
const logger = require('../utils/logger');
const { AppError } = require('../utils/errors');

/**
 * OpenRouter client: image generation (POST /images) for the try-on and a
 * structured-JSON vision call (POST /chat/completions) for the photo check.
 *
 * Failures become AppErrors carrying stable codes the backend maps to
 * shopper-facing copy (tryOnFailure.ts):
 *   provider_safety_block - the provider refused the content; same input, same answer
 *   provider_quota        - 429; retry later
 *   provider_unavailable  - 5xx, timeout, network; safe to retry
 *   provider_billing      - 402, the key is out of credit; an alert, not a retry
 *   provider_request_rejected - any other 4xx
 *   provider_no_output    - a 200 with no image (often a silent refusal)
 *
 * Images and prompts are never logged: the person photo is a picture of a
 * user's body, and the prompt describes it.
 */

const IMAGE_BODY_LIMIT = 40 * 1024 * 1024;

/** Codes worth retrying, with backoff, on the same model. */
const RETRYABLE_CODES = Object.freeze(new Set(['provider_unavailable', 'provider_quota']));

/** Provider wording for a content refusal. */
const SAFETY_PATTERN = /moderation|flagged|safety|content policy|content_policy|not allowed|refus/i;

function requireApiKey() {
  if (!config.openrouter.apiKey) {
    throw new AppError('OPENROUTER_API_KEY is not set', 503, 'openrouter_not_configured');
  }
  return config.openrouter.apiKey;
}

/**
 * Request options that bound the WHOLE call. axios's `timeout` on Node is an
 * idle-socket timer, and OpenRouter sends keep-alive bytes while a model works,
 * so on its own it never fires; the abort signal is the real deadline. A call
 * cut by it has no response and is classed provider_unavailable.
 */
function deadline(timeoutMs) {
  return { timeout: timeoutMs, signal: AbortSignal.timeout(timeoutMs) };
}

function headers() {
  return {
    Authorization: `Bearer ${requireApiKey()}`,
    'Content-Type': 'application/json',
    'X-Title': 'Aeza VTON',
  };
}

/**
 * The stable code for a failed OpenRouter call. Exported for tests.
 * @param {number|undefined} status HTTP status, undefined for network errors
 * @param {string} [message] provider message
 */
function classifyOpenRouterError(status, message = '') {
  if (!status || status >= 500 || status === 408) return 'provider_unavailable';
  if (status === 429) return 'provider_quota';
  if (status === 402) return 'provider_billing';
  if (status === 403 || SAFETY_PATTERN.test(message)) return 'provider_safety_block';
  return 'provider_request_rejected';
}

function toAppError(err, what) {
  const status = err.response?.status;
  const message = err.response?.data?.error?.message || err.message || `${what} failed`;
  const code = classifyOpenRouterError(status, message);
  logger.error({ status, code, what }, 'OpenRouter call failed');
  const httpStatus = code === 'provider_quota' ? 429 : code === 'provider_safety_block' ? 422 : 502;
  return new AppError(message, httpStatus, code);
}

/**
 * Generates one try-on image.
 *
 * @param {object} input
 * @param {string} input.model         OpenRouter model id
 * @param {string} input.prompt
 * @param {string[]} input.references  data: URLs, the person photo first
 * @param {string} [input.aspectRatio] e.g. "3:4"; omitted when the model should choose
 * @param {number} [input.timeoutMs]   defaults to OPENROUTER_IMAGE_TIMEOUT_MS
 * @returns {Promise<{buffer: Buffer, mediaType: string, costUsd: number|null, durationMs: number}>}
 */
async function generateImage({ model, prompt, references, aspectRatio, timeoutMs = config.openrouter.imageTimeoutMs }) {
  const payload = {
    model,
    prompt,
    input_references: references.map((url) => ({ type: 'image_url', image_url: { url } })),
    ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
  };

  const startedAt = Date.now();
  let data;
  try {
    const res = await axios.post(`${config.openrouter.baseUrl}/images`, payload, {
      headers: headers(),
      ...deadline(timeoutMs),
      maxBodyLength: IMAGE_BODY_LIMIT,
      maxContentLength: IMAGE_BODY_LIMIT,
    });
    data = res.data;
  } catch (err) {
    throw toAppError(err, 'image generation');
  }

  const item = (data?.data || []).find((d) => d?.b64_json);
  if (!item) {
    logger.warn({ model }, 'OpenRouter returned no image');
    throw new AppError('The model returned no image', 502, 'provider_no_output');
  }

  const durationMs = Date.now() - startedAt;
  const costUsd = typeof data?.usage?.cost === 'number' ? data.usage.cost : null;
  logger.info({ model, durationMs, costUsd }, 'OpenRouter image generated');
  return {
    buffer: Buffer.from(item.b64_json, 'base64'),
    mediaType: item.media_type || 'image/png',
    costUsd,
    durationMs,
  };
}

/**
 * Asks a vision model about one image and returns its structured JSON answer.
 *
 * @param {object} input
 * @param {string} input.model
 * @param {string} input.prompt
 * @param {string} input.imageDataUrl
 * @param {object} input.schema     OpenRouter `json_schema` ({name, strict, schema})
 * @param {number} input.timeoutMs
 * @returns {Promise<{json: unknown, costUsd: number|null, durationMs: number}>}
 */
async function describeImageAsJson({ model, prompt, imageDataUrl, schema, timeoutMs }) {
  const payload = {
    model,
    temperature: 0,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: imageDataUrl } },
        ],
      },
    ],
    response_format: { type: 'json_schema', json_schema: schema },
    usage: { include: true },
  };

  const startedAt = Date.now();
  let data;
  try {
    const res = await axios.post(`${config.openrouter.baseUrl}/chat/completions`, payload, {
      headers: headers(),
      ...deadline(timeoutMs),
    });
    data = res.data;
  } catch (err) {
    throw toAppError(err, 'photo check');
  }

  const content = data?.choices?.[0]?.message?.content;
  let json;
  try {
    json = JSON.parse(typeof content === 'string' ? content : '');
  } catch {
    logger.warn({ model }, 'Photo check returned unparsable JSON');
    throw new AppError('The photo check returned no usable answer', 502, 'provider_no_output');
  }

  return {
    json,
    costUsd: typeof data?.usage?.cost === 'number' ? data.usage.cost : null,
    durationMs: Date.now() - startedAt,
  };
}

module.exports = { generateImage, describeImageAsJson, classifyOpenRouterError, RETRYABLE_CODES };
