const pino = require('pino');
const config = require('../config');

const logger = pino({
  level: config.logLevel,
  base: { service: 'vton-microservice', env: config.env },
  redact: {
    paths: [
      'req.headers.authorization',
      'headers.authorization',
      'DATABASE_URL',
      'GOOGLE_CREDENTIALS_JSON',
      'VTON_SERVICE_SECRET',
      'OPENROUTER_API_KEY',
    ],
    censor: '[redacted]',
  },
  // Human-readable locally, structured JSON everywhere else. pino-pretty is a
  // devDependency, so it is absent from production images even when NODE_ENV
  // says "development" — fall back to JSON rather than crashing on boot.
  transport: prettyTransport(),
});

function prettyTransport() {
  if (config.isProduction) return undefined;
  try {
    require.resolve('pino-pretty');
    return { target: 'pino-pretty', options: { colorize: true } };
  } catch {
    return undefined;
  }
}

module.exports = logger;
