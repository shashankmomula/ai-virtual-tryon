const db = require('../client');

const JOB_STATUS = Object.freeze({
  QUEUED: 'queued',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
});

const COLUMNS = `
  id, status, person_image_ref, garment_image_ref,
  result_url, error_message, error_code, created_at, updated_at
`;

/**
 * Inserts a new job in the `queued` state.
 * @param {{personImageRef: string, garmentImageRef: string}} input
 * @returns {Promise<object>} The created row.
 */
async function create({ personImageRef, garmentImageRef }) {
  const { rows } = await db.query(
    `INSERT INTO vton_jobs (person_image_ref, garment_image_ref)
     VALUES ($1, $2)
     RETURNING ${COLUMNS}`,
    [personImageRef, garmentImageRef]
  );
  return rows[0];
}

/** @returns {Promise<object|undefined>} The job, or undefined if not found. */
async function findById(id) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM vton_jobs WHERE id = $1`, [id]);
  return rows[0];
}

/**
 * Moves a job to a new status. `resultUrl`, `errorMessage` and `errorCode` are
 * only written when provided, so a terminal update never clears the others.
 */
async function updateStatus(id, status, { resultUrl = null, errorMessage = null, errorCode = null } = {}) {
  const { rows } = await db.query(
    `UPDATE vton_jobs
        SET status = $2,
            result_url = COALESCE($3, result_url),
            error_message = COALESCE($4, error_message),
            error_code = COALESCE($5, error_code)
      WHERE id = $1
      RETURNING ${COLUMNS}`,
    [id, status, resultUrl, errorMessage, errorCode]
  );
  return rows[0];
}

module.exports = { JOB_STATUS, create, findById, updateStatus };
