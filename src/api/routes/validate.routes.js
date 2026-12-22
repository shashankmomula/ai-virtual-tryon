const express = require('express');
const multer = require('multer');
const { createServiceAuth } = require('../middleware/auth.middleware');
const { toValidatorResponse, fileSizeRejection } = require('../../tryon/validatorResponse');

/**
 * POST /validate — the YOLO validator's contract, served by this service.
 *
 * The backend (yoloValidationService.ts) calls this with the same multipart
 * field (`file`), the same `?category=top|bottom|full`, the same token (the
 * YOLO secret and `yolo-validation` audience) and reads the same JSON. So the
 * switch is only the backend's YOLO_SERVICE_URL, or in ECS the load balancer
 * rule for /validate.
 *
 * VALIDATION_ENGINE:
 *   shadow - forwards to the YOLO validator and returns ITS verdict unchanged;
 *            the photo check runs alongside and only the comparison is logged.
 *   llm    - the photo check decides (tryon/validatorResponse.js).
 *   (yolo  - this router is not mounted; the validator serves /validate.)
 *
 * Fails closed like the validator: if the check cannot run the answer is 503,
 * which the backend treats as "validation unavailable", never as a pass.
 */

const CATEGORIES = new Set(['top', 'bottom', 'full']);
// The validator's own gate (5 MB) answers in the body; this only stops abuse.
const UPLOAD_LIMIT_BYTES = 15 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 30_000;

/** Forwards the upload to the YOLO validator and returns its status and body. */
async function forwardToValidator({ url, file, category, authorization }) {
  const form = new FormData();
  form.append('file', new Blob([file.buffer], { type: file.mimetype || 'image/jpeg' }), file.originalname || 'person.jpg');
  const target = category ? `${url}?category=${encodeURIComponent(category)}` : url;
  const res = await fetch(target, {
    method: 'POST',
    headers: { Authorization: authorization },
    body: form,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  return { status: res.status, body: await res.json() };
}

function verdictSummary(body) {
  return { accepted: body?.accepted ?? null, layer: body?.reject_layer ?? null, orientation: body?.orientation ?? null };
}

/**
 * @param {object} deps
 * @param {'shadow'|'llm'} deps.engine
 * @param {(buffer: Buffer) => Promise<{facts: object, promptVersion: string}>} deps.checkPhoto
 * @param {typeof forwardToValidator} [deps.forward]
 * @param {(token: string) => object} deps.verify
 * @param {string} deps.upstreamUrl
 * @param {boolean} deps.blockMinors
 * @param {object} deps.logger
 */
function createValidateRouter({ engine, checkPhoto, forward = forwardToValidator, verify, upstreamUrl, blockMinors, logger }) {
  const router = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: UPLOAD_LIMIT_BYTES, files: 1 } });

  // Unauthenticated probe, at the path Caddy mapped to the validator's /health.
  router.get('/health', (req, res) => res.status(200).json({ status: 'ok', engine }));

  async function llmVerdict(file, category) {
    const tooBigOrSmall = fileSizeRejection(file.buffer.length, file.originalname);
    if (tooBigOrSmall) return { verdict: tooBigOrSmall, promptVersion: null };
    const { facts, promptVersion } = await checkPhoto(file.buffer);
    return { verdict: toValidatorResponse(facts, { category, blockMinors, filename: file.originalname }), promptVersion };
  }

  // An oversized upload is the caller's error (400), not a server fault.
  const receiveFile = (req, res, next) =>
    upload.single('file')(req, res, (err) => {
      if (err?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ success: false, error: 'File too large' });
      return next(err);
    });

  router.post('/', createServiceAuth(verify), receiveFile, async (req, res) => {
    const file = req.file;
    if (!file?.buffer?.length) return res.status(400).json({ success: false, error: 'empty upload' });
    const category = CATEGORIES.has(req.query.category) ? req.query.category : null;
    const log = logger.child({ requestId: req.id, engine, category });

    if (engine === 'shadow') {
      let upstream;
      try {
        upstream = await forward({ url: upstreamUrl, file, category, authorization: req.get('authorization') });
      } catch (err) {
        log.error({ err }, 'Validator unreachable in shadow mode');
        return res.status(503).json({ success: false, error: 'Photo validation is unavailable' });
      }
      res.status(upstream.status).json(upstream.body);

      // After the response: the comparison never delays or changes the answer.
      llmVerdict(file, category)
        .then(({ verdict, promptVersion }) => {
          const yolo = verdictSummary(upstream.body);
          const llm = verdictSummary(verdict);
          log.info(
            { yolo, llm, promptVersion, agree: yolo.accepted === llm.accepted && yolo.orientation === llm.orientation },
            'Validation shadow comparison'
          );
        })
        .catch((err) => log.warn({ code: err.code }, 'Shadow photo check failed'));
      return undefined;
    }

    try {
      const { verdict, promptVersion } = await llmVerdict(file, category);
      log.info({ ...verdictSummary(verdict), promptVersion }, 'Photo validated');
      return res.status(200).json(verdict);
    } catch (err) {
      if (err.code === 'bad_request') {
        return res.status(400).json({ success: false, error: `could not decode '${file.originalname}' as an image` });
      }
      log.error({ code: err.code }, 'Photo check unavailable');
      return res.status(503).json({ success: false, error: 'Photo validation is unavailable' });
    }
  });

  return router;
}

module.exports = { createValidateRouter, forwardToValidator };
