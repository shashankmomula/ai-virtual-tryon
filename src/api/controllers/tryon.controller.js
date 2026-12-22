const storage = require('../../services/storage.service');
const imageProcessing = require('../../services/imageProcessing.service');
const jobRepository = require('../../db/repositories/job.repository');
const { enqueueTryOnJob } = require('../../queue/producer');
const { parseProductExtras, parseTryOnOptions } = require('../../tryon/productExtras');
const { checkPhotoCached } = require('../../services/photoCheck.service');
const { preflightFromFacts } = require('../../tryon/preflight');
const logger = require('../../utils/logger');
const { BadRequestError, NotFoundError } = require('../../utils/errors');

/**
 * POST /api/tryon
 *
 * The garment always arrives as `productGcsUri`. The person image arrives
 * either way:
 *
 *   personGcsUri  — preferred. The photo is already in GCS, so it is used by
 *                   reference and nothing is transferred.
 *   personImage   — a multipart file upload, staged into GCS here. Kept for
 *                   callers that hold the bytes rather than a GCS object.
 *
 * Either one is accepted, not both. The worker reads both images by reference,
 * so supplying `personGcsUri` skips an upload of the same bytes.
 *
 * Records the job, queues it, and returns immediately — generation happens in
 * the worker.
 */
async function createJob(req, res, next) {
  try {
    const personFile = req.files?.personImage?.[0];
    const personGcsUri = req.body?.personGcsUri;
    const productGcsUri = req.body?.productGcsUri;

    if (!productGcsUri) {
      throw new BadRequestError('productGcsUri is required');
    }
    if (!productGcsUri.startsWith('gs://')) {
      throw new BadRequestError('productGcsUri must be a gs:// URI');
    }

    // Optional router inputs (category, front and back images); without them the
    // try-on still runs, on the default route with the garment image.
    const product = parseProductExtras(req.body);
    const options = parseTryOnOptions(req.body);

    if (!personGcsUri && !personFile) {
      throw new BadRequestError('Either personGcsUri or a personImage file is required');
    }
    if (personGcsUri && personFile) {
      throw new BadRequestError('Provide either personGcsUri or personImage, not both');
    }

    let personImageRef;
    if (personGcsUri) {
      if (!personGcsUri.startsWith('gs://')) {
        throw new BadRequestError('personGcsUri must be a gs:// URI');
      }
      // Our person/ folder holds only copies this service made, and the worker
      // deletes them when a job ends. A caller-supplied URI there could make
      // it delete another job's photo, so it is refused.
      if (storage.isOwnPersonCopy(personGcsUri)) {
        throw new BadRequestError('personGcsUri must not point into this service\'s upload folder');
      }
      // Used as-is. Unlike the upload path there is no normalization step —
      // nothing is fetched, so the object must already be in a format the
      // models accept (JPEG, PNG or WebP). A format it cannot read surfaces as a
      // failed job, not a rejected request.
      personImageRef = personGcsUri;
    } else {
      imageProcessing.validateImage(personFile.buffer, 'personImage');
      personImageRef = await storage.uploadPersonImageToGCS(
        personFile.buffer,
        personFile.mimetype
      );
    }

    const job = await jobRepository.create({
      personImageRef,
      garmentImageRef: productGcsUri,
    });

    await enqueueTryOnJob(job.id, product, options);

    logger.info(
      {
        requestId: req.id,
        jobId: job.id,
        personSource: personGcsUri ? 'gcsUri' : 'upload',
        productContext: Boolean(product?.context),
        productBackImage: Boolean(product?.backUri),
        layerChoice: options?.layerChoice ?? null,
      },
      'Try-on job accepted'
    );
    return res.status(202).json({ job_id: job.id });
  } catch (err) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new BadRequestError('File too large. Maximum allowed size is 10 MB.'));
    }
    return next(err);
  }
}

/**
 * GET /api/tryon/:job_id/status
 *
 * Returns the job's current state. `result_url` is populated once completed;
 * `error_message` and `error_code` once failed. Branch on `error_code`: the
 * message is the provider's own text and is not for end users.
 */
async function getJobStatus(req, res, next) {
  try {
    const job = await jobRepository.findById(req.params.job_id);
    if (!job) {
      throw new NotFoundError(`No such job: ${req.params.job_id}`);
    }

    return res.status(200).json({
      job_id: job.id,
      status: job.status,
      result_url: job.result_url,
      error_message: job.error_message,
      error_code: job.error_code,
      created_at: job.created_at,
      updated_at: job.updated_at,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/tryon/preflight   (JSON)
 *
 *   { personGcsUri, productContext?, productBackGcsUri? }
 *
 * Checks the photo (cached per photo, the same check the job reuses) and says
 * what the app should ask or tell the shopper before starting the try-on:
 * the layer question ("keep my jacket on / try without it") and any notice
 * that the product will be partly hidden. See tryon/preflight.js.
 *
 * Advisory only: the backend calls it best effort and starts the try-on the
 * usual way if it fails. A photo check outage is a 503 with a provider_* code.
 */
async function preflight(req, res, next) {
  try {
    const body = req.body || {};
    const personGcsUri = body.personGcsUri;
    if (typeof personGcsUri !== 'string' || !personGcsUri.startsWith('gs://')) {
      throw new BadRequestError('personGcsUri must be a gs:// URI');
    }
    // Same fields and limits as POST /api/tryon (productContext as JSON text there).
    const product = parseProductExtras({
      productBackGcsUri: body.productBackGcsUri,
      productContext:
        body.productContext && typeof body.productContext === 'object'
          ? JSON.stringify(body.productContext)
          : body.productContext,
    });

    const personBytes = await storage.downloadFromGCS(personGcsUri);
    const check = await checkPhotoCached(personBytes);
    const result = preflightFromFacts({
      facts: check.facts,
      product,
      photoCheckPromptVersion: check.promptVersion,
    });

    logger.info(
      {
        requestId: req.id,
        cached: Boolean(check.cached),
        decision: result.decision,
        notice: result.notice,
        layerQuestion: Boolean(result.layerQuestion),
        layerClosed: result.layerQuestion?.closed ?? null,
        facing: check.facts.facing,
      },
      'Try-on preflight'
    );
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

module.exports = { createJob, getJobStatus, preflight };
