const jwtService = require('../../services/jwt.service');
const { UnauthorizedError } = require('../../utils/errors');

/**
 * Service-to-service auth. Expects `Authorization: Bearer <HS256 JWT>`. This is
 * deliberately independent of the main app's end-user auth — no end-user
 * identity is verified here.
 *
 * On success, attaches the verified claims to `req.serviceAuth`.
 *
 * @param {(token: string) => object} verify throws when the token is not valid
 */
function createServiceAuth(verify) {
  return function serviceAuth(req, res, next) {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');

    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return next(new UnauthorizedError('Missing or malformed Authorization header'));
    }

    try {
      req.serviceAuth = verify(token);
      return next();
    } catch (err) {
      const message =
        err.name === 'TokenExpiredError' ? 'Service token expired' : 'Invalid service token';
      return next(new UnauthorizedError(message));
    }
  };
}

/** /api routes: tokens signed with VTON_SERVICE_SECRET for the vton-microservice audience. */
const authMiddleware = createServiceAuth(jwtService.verify);

module.exports = authMiddleware;
module.exports.createServiceAuth = createServiceAuth;
