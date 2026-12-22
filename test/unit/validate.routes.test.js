const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
require('../helpers/env');
const { createValidateRouter } = require('../../src/api/routes/validate.routes');
const { errorHandler } = require('../../src/api/middleware/errorHandler.middleware');
const jwtService = require('../../src/services/jwt.service');
const { AppError, BadRequestError } = require('../../src/utils/errors');
const { makeFacts } = require('../helpers/facts');

const VALIDATOR = { secret: 'yolo-test-secret', issuer: 'aeza-main-app', audience: 'yolo-validation' };
const yoloToken = jwt.sign({ sub: 'aeza-main-app' }, VALIDATOR.secret, {
  algorithm: 'HS256', expiresIn: 60, issuer: VALIDATOR.issuer, audience: VALIDATOR.audience,
});
const PHOTO = Buffer.alloc(4096, 1);

function appWith({ engine = 'llm', checkPhoto, forward } = {}) {
  const logs = [];
  const logger = { child: () => logger, info: (o, m) => logs.push([m, o]), warn: (o, m) => logs.push([m, o]), error: (o, m) => logs.push([m, o]) };
  const app = express();
  app.use('/validate', createValidateRouter({
    engine,
    checkPhoto: checkPhoto || (async () => ({ facts: makeFacts(), promptVersion: 'photo-check-v1' })),
    forward,
    verify: (token) => jwtService.verifyWith(token, VALIDATOR),
    upstreamUrl: 'http://validator/validate',
    blockMinors: true,
    logger,
  }));
  app.use(errorHandler);
  return { app, logs };
}

const post = (app, { token = yoloToken, category, file = PHOTO } = {}) => {
  const req = request(app).post(`/validate${category ? `?category=${category}` : ''}`).set('Authorization', `Bearer ${token}`);
  return file ? req.attach('file', file, 'person.jpg') : req;
};

test('answers with the validator\'s exact JSON', async () => {
  const { app } = appWith();
  const res = await post(app, { category: 'bottom' });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.accepted, true);
  assert.equal(res.body.orientation, 'front-facing');
  assert.equal(res.body.result.layers.L7_category.lower_kps_visible, 6);
});

test('a VTON /api token cannot call /validate (different audience)', async () => {
  const { app } = appWith();
  const res = await post(app, { token: jwtService.sign({ sub: 'main-app' }) });
  assert.equal(res.status, 401);
});

test('over 5 MB is refused in the body, like the validator, without a model call', async () => {
  let called = false;
  const { app } = appWith({ checkPhoto: async () => { called = true; } });
  const res = await post(app, { file: Buffer.alloc(5 * 1024 * 1024 + 10, 1) });
  assert.equal(res.status, 200);
  assert.equal(res.body.accepted, false);
  assert.equal(res.body.reject_layer, 'file_size');
  assert.equal(called, false);
});

test('fails closed: a photo check outage is a 503, never an accept', async () => {
  const { app } = appWith({ checkPhoto: async () => { throw new AppError('down', 502, 'provider_unavailable'); } });
  const res = await post(app);
  assert.equal(res.status, 503);
  assert.equal(res.body.success, false);
});

test('an unreadable image is a 400, as the validator answers', async () => {
  const { app } = appWith({ checkPhoto: async () => { throw new BadRequestError('Could not read image'); } });
  const res = await post(app);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /could not decode/);
});

test('shadow returns the validator\'s own verdict and logs the comparison', async () => {
  const yoloBody = { success: true, accepted: false, orientation: null, reject_layer: 'L4_lighting', reject_reason: 'too dark' };
  let forwarded = null;
  const { app, logs } = appWith({
    engine: 'shadow',
    forward: async (args) => {
      forwarded = args;
      return { status: 200, body: yoloBody };
    },
  });
  const res = await post(app, { category: 'top' });
  assert.deepEqual(res.body, yoloBody);
  assert.equal(forwarded.category, 'top');
  assert.equal(forwarded.authorization, `Bearer ${yoloToken}`);

  await new Promise((resolve) => setTimeout(resolve, 20));
  const comparison = logs.find(([msg]) => msg === 'Validation shadow comparison')?.[1];
  assert.deepEqual(comparison.yolo, { accepted: false, layer: 'L4_lighting', orientation: null });
  assert.equal(comparison.llm.accepted, true);
  assert.equal(comparison.agree, false);
});

test('the health probe needs no token', async () => {
  const { app } = appWith();
  const res = await request(app).get('/validate/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.engine, 'llm');
});
