const jwt = require('jsonwebtoken');
const config = require('../config');

const ALGORITHM = 'HS256';

/**
 * Signs a short-lived service-to-service token.
 * Used when this service calls back into the main app; the main app signs the
 * mirror-image token with the same shared secret when calling us.
 *
 * @param {object} payload - Claims to embed (e.g. { jobId, sub: 'vton-worker' }).
 * @param {object} [options]
 * @param {number} [options.expiresIn] - Override lifetime in seconds.
 * @returns {string} Signed compact JWT.
 */
function sign(payload, { expiresIn = config.jwt.expirySeconds } = {}) {
  return jwt.sign(payload, config.jwt.secret, {
    algorithm: ALGORITHM,
    expiresIn,
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
  });
}

/**
 * Verifies signature, expiry, issuer and audience of an inbound token.
 *
 * @param {string} token - Compact JWT, without the "Bearer " prefix.
 * @returns {object} Decoded, verified claims.
 * @throws {jwt.JsonWebTokenError} If the token is invalid or expired.
 */
function verify(token) {
  return verifyWith(token, config.jwt);
}

/**
 * Verifies an inbound token against an explicit secret, issuer and audience.
 * Used for /validate, which keeps the YOLO validator's own secret and audience.
 *
 * @param {string} token
 * @param {{secret: string, issuer: string, audience: string}} options
 */
function verifyWith(token, { secret, issuer, audience }) {
  return jwt.verify(token, secret, { algorithms: [ALGORITHM], issuer, audience });
}

module.exports = { sign, verify, verifyWith, ALGORITHM };
