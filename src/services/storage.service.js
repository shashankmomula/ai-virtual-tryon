const crypto = require('node:crypto');
const { Storage } = require('@google-cloud/storage');
const config = require('../config');
const logger = require('../utils/logger');
const imageProcessing = require('./imageProcessing.service');
const { AppError } = require('../utils/errors');

// GCS holds the person photos, product images and try-on results (results/),
// shared with the backend. S3 is reserved for future AWS-side storage.
const gcs = new Storage({
  projectId: config.gcp.projectId,
  credentials: JSON.parse(config.gcp.credentialsJson),
});

const GCS_URI_PATTERN = /^gs:\/\/([^/]+)\/(.+)$/;

function requireBucket(name, envVar) {
  if (!name) {
    throw new AppError(
      `${envVar} is not set — required for the GCS try-on path`,
      500,
      'gcs_not_configured'
    );
  }
  return name;
}

/** Splits a gs://bucket/object URI into its parts. */
function parseGcsUri(gcsUri) {
  const match = GCS_URI_PATTERN.exec(gcsUri || '');
  if (!match) {
    throw new AppError(`Malformed GCS URI: ${gcsUri}`, 500, 'gcs_bad_uri');
  }
  return { bucket: match[1], name: match[2] };
}

/**
 * Uploads a person image to the GCS upload bucket, so the job row can refer
 * to it by gs:// URI instead of carrying the bytes.
 * The image is normalized to JPEG first — see normalizeImage.
 *
 * @param {Buffer} buffer   - Raw image bytes, any format.
 * @param {string} mimeType - Source type, for logging only.
 * @returns {Promise<string>} gs://bucket/path URI.
 */
async function uploadPersonImageToGCS(buffer, mimeType = 'image/jpeg') {
  return uploadToGCS(buffer, mimeType, 'person');
}

async function uploadToGCS(buffer, mimeType, prefix) {
  const bucketName = requireBucket(config.gcp.uploadBucket, 'GCS_UPLOAD_BUCKET');

  // Normalize here rather than at each call site so nothing reaches a model
  // in a format it rejects, whatever path the bytes arrived by.
  const originalBytes = buffer.length;
  const normalized = await imageProcessing.normalizeImage(buffer);

  const objectName = `${prefix}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.jpg`;

  await gcs.bucket(bucketName).file(objectName).save(normalized.buffer, {
    contentType: normalized.mimeType,
    resumable: false,
  });

  const gcsUri = `gs://${bucketName}/${objectName}`;
  logger.info(
    {
      gcsUri,
      prefix,
      sourceMimeType: mimeType,
      originalBytes,
      normalizedBytes: normalized.buffer.length,
    },
    'Image normalized and uploaded to GCS'
  );
  return gcsUri;
}

/**
 * Is this our own temporary copy of a person photo (upload bucket, person/)?
 * A photo the caller passed by personGcsUri lives in the caller's bucket and
 * is never ours to delete.
 */
function isOwnPersonCopy(gcsUri) {
  const bucketName = config.gcp.uploadBucket;
  const match = GCS_URI_PATTERN.exec(gcsUri || '');
  return Boolean(bucketName && match && match[1] === bucketName && match[2].startsWith('person/'));
}

/**
 * Deletes our temporary copy of a person photo once its job is final, so the
 * only stored copy is the caller's, which account deletion covers. Never
 * throws: a failed delete is logged and left to the bucket's lifecycle rule.
 */
async function deleteOwnPersonCopy(gcsUri) {
  if (!isOwnPersonCopy(gcsUri)) return false;
  const { bucket, name } = parseGcsUri(gcsUri);
  try {
    await gcs.bucket(bucket).file(name).delete({ ignoreNotFound: true });
    return true;
  } catch (err) {
    logger.warn({ err, gcsUri }, 'Could not delete the temporary person photo');
    return false;
  }
}

/**
 * Downloads an object from GCS.
 *
 * @param {string} gcsUri - gs://bucket/object
 * @returns {Promise<Buffer>}
 */
async function downloadFromGCS(gcsUri) {
  const { bucket, name } = parseGcsUri(gcsUri);
  const [buffer] = await gcs.bucket(bucket).file(name).download();
  return buffer;
}

/**
 * Small JSON objects in the upload bucket (the photo-check cache). Returns
 * null when the object does not exist.
 *
 * @param {string} objectName path inside the upload bucket
 * @returns {Promise<object|null>}
 */
async function readUploadJson(objectName) {
  const bucketName = requireBucket(config.gcp.uploadBucket, 'GCS_UPLOAD_BUCKET');
  try {
    const [buffer] = await gcs.bucket(bucketName).file(objectName).download();
    return JSON.parse(buffer.toString('utf8'));
  } catch (err) {
    if (err?.code === 404) return null;
    throw err;
  }
}

/**
 * @param {string} objectName path inside the upload bucket
 * @param {object} data
 */
async function writeUploadJson(objectName, data) {
  const bucketName = requireBucket(config.gcp.uploadBucket, 'GCS_UPLOAD_BUCKET');
  await gcs.bucket(bucketName).file(objectName).save(JSON.stringify(data), {
    contentType: 'application/json',
    resumable: false,
  });
}

const RESULT_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/**
 * Stores a generated try-on image at results/<jobId>/, where the backend
 * expects results, so it signs and deletes it as it always has.
 * `metadata` becomes the object's custom metadata (the generation record), so
 * it lives and is deleted with the image.
 *
 * @param {object} input
 * @param {string} input.jobId
 * @param {Buffer} input.buffer
 * @param {string} input.contentType
 * @param {Record<string, string>} [input.metadata]
 * @returns {Promise<string>} gs:// URI of the stored result
 */
async function uploadResult({ jobId, buffer, contentType, metadata = {} }) {
  const bucketName = requireBucket(config.gcp.resultsBucket, 'GCS_RESULTS_BUCKET');
  const objectName = `results/${jobId}/tryon_0.${RESULT_EXTENSIONS[contentType] || 'png'}`;
  await gcs.bucket(bucketName).file(objectName).save(buffer, {
    contentType,
    resumable: false,
    metadata: { metadata },
  });
  return `gs://${bucketName}/${objectName}`;
}

// ─── S3 (AWS-side durable storage) — still to be implemented ────────────────

/**
 * Downloads an input image previously uploaded by the main app.
 *
 * TODO: Implement with @aws-sdk/client-s3 once the async queue flow lands.
 * @param {string} ref - S3 object key.
 * @returns {Promise<Buffer>}
 */
async function getImage(/* ref */) {
  throw new Error('storage.service.getImage is not implemented yet');
}

/**
 * Stores a generated result and returns the URL persisted as `result_url`.
 *
 * TODO: Implement with @aws-sdk/client-s3 once the async queue flow lands.
 * @returns {Promise<string>}
 */
async function putResult(/* { jobId, buffer, contentType } */) {
  throw new Error('storage.service.putResult is not implemented yet');
}

module.exports = {
  uploadPersonImageToGCS,
  downloadFromGCS,
  readUploadJson,
  writeUploadJson,
  uploadResult,
  parseGcsUri,
  isOwnPersonCopy,
  deleteOwnPersonCopy,
  getImage,
  putResult,
};
