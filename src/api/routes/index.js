const express = require('express');
const authMiddleware = require('../middleware/auth.middleware');
const tryonRoutes = require('./tryon.routes');

const router = express.Router();

// Every /api route requires a valid service token.
router.use(authMiddleware);
router.use('/tryon', tryonRoutes);

module.exports = router;
