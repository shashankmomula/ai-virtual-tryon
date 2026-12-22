const test = require('node:test');
const assert = require('node:assert/strict');

require('../helpers/env');
const jwtService = require('../../src/services/jwt.service');

test('sign() then verify() round-trips claims', () => {
  const token = jwtService.sign({ sub: 'main-app', jobId: 'job-1' });
  const claims = jwtService.verify(token);

  assert.equal(claims.sub, 'main-app');
  assert.equal(claims.jobId, 'job-1');
  assert.equal(claims.iss, 'aeza-main-app');
  assert.equal(claims.aud, 'vton-microservice');
});

test('verify() rejects a token signed with a different secret', () => {
  const jwt = require('jsonwebtoken');
  const forged = jwt.sign({ sub: 'attacker' }, 'not-the-shared-secret', {
    algorithm: 'HS256',
    issuer: 'aeza-main-app',
    audience: 'vton-microservice',
    expiresIn: 60,
  });

  assert.throws(() => jwtService.verify(forged), { name: 'JsonWebTokenError' });
});

test('verify() rejects an expired token', () => {
  const token = jwtService.sign({ sub: 'main-app' }, { expiresIn: -1 });
  assert.throws(() => jwtService.verify(token), { name: 'TokenExpiredError' });
});

test('verify() rejects a wrong issuer', () => {
  const jwt = require('jsonwebtoken');
  const token = jwt.sign({ sub: 'main-app' }, process.env.VTON_SERVICE_SECRET, {
    algorithm: 'HS256',
    issuer: 'some-other-app',
    audience: 'vton-microservice',
    expiresIn: 60,
  });

  assert.throws(() => jwtService.verify(token), { name: 'JsonWebTokenError' });
});
