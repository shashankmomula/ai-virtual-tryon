const express = require('express');
const multer = require('multer');
const tryonController = require('../controllers/tryon.controller');
const imageProcessing = require('../../services/imageProcessing.service');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: imageProcessing.MAX_INPUT_BYTES },
});

// POST /api/tryon — stage the person image, queue the job, return a job id
router.post('/', upload.fields([{ name: 'personImage', maxCount: 1 }]), tryonController.createJob);

// POST /api/tryon/preflight — what to ask or tell the shopper before a try-on (JSON body)
router.post('/preflight', tryonController.preflight);

// GET /api/tryon/:job_id/status — poll job state
router.get('/:job_id/status', tryonController.getJobStatus);

module.exports = router;
