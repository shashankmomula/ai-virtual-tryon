const crypto = require('node:crypto');
const express = require('express');
const config = require('./config');
const apiRoutes = require('./api/routes');
const { createValidateRouter } = require('./api/routes/validate.routes');
const { errorHandler, notFoundHandler } = require('./api/middleware/errorHandler.middleware');

const app = express();

app.disable('x-powered-by');

// Request id — correlates API logs with worker logs for the same job.
app.use((req, res, next) => {
  req.id = req.get('x-request-id') || crypto.randomUUID();
  res.set('x-request-id', req.id);
  next();
});

app.use(express.json({ limit: '1mb' }));

// Unauthenticated: ALB/ECS health probes hit this.
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', uptime: process.uptime() });
});

app.use('/api', apiRoutes);

// The YOLO validator's /validate, served here unless VALIDATION_ENGINE=yolo
// (then the validator container keeps serving it, as today).
if (config.engines.validation !== 'yolo') {
  const jwtService = require('./services/jwt.service');
  app.use(
    '/validate',
    createValidateRouter({
      engine: config.engines.validation,
      checkPhoto: require('./services/photoCheck.service').checkPhoto,
      verify: (token) => jwtService.verifyWith(token, config.validator),
      upstreamUrl: config.validator.upstreamUrl,
      blockMinors: config.photoCheck.blockMinors,
      logger: require('./utils/logger'),
    })
  );
}

// Order matters: 404 first, global error handler last.
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
