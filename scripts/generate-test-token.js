// Prints a signed service token for calling protected routes locally.
// Uses VTON_SERVICE_SECRET from .env via src/config.
//
//   npm run generate-test-token
//   npm run generate-test-token -- 3600   # custom lifetime in seconds
const jwtService = require('../src/services/jwt.service');
const config = require('../src/config');

const expiresIn = parseInt(process.argv[2], 10) || config.jwt.expirySeconds;
const token = jwtService.sign({ sub: 'local-dev' }, { expiresIn });

process.stderr.write(
  `Service token (iss=${config.jwt.issuer}, aud=${config.jwt.audience}, expires in ${expiresIn}s):\n`
);
process.stdout.write(`${token}\n`);
