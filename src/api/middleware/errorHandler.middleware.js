const logger = require('../../utils/logger');
const { AppError, NotFoundError } = require('../../utils/errors');

/** Terminal 404 handler — mounted after all routes, before the error handler. */
function notFoundHandler(req, res, next) {
  next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
}

/**
 * Global error handler. Operational errors (AppError subclasses) return their
 * own status and message; anything else is a bug — logged in full server-side,
 * returned as a generic 500 so internals never leak to the caller.
 */
// eslint-disable-next-line no-unused-vars -- Express identifies error handlers by arity
function errorHandler(err, req, res, next) {
  const isOperational = err instanceof AppError && err.isOperational;
  const statusCode = isOperational ? err.statusCode : 500;

  const log = logger.child({ requestId: req.id, method: req.method, path: req.originalUrl });
  if (isOperational) {
    log.warn({ code: err.code, statusCode, msg: err.message });
  } else {
    log.error({ err, statusCode }, 'Unhandled error');
  }

  res.status(statusCode).json({
    error: {
      code: isOperational ? err.code : 'internal_error',
      message: isOperational ? err.message : 'Internal server error',
    },
  });
}

module.exports = { errorHandler, notFoundHandler };
