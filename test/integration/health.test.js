const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

require('../helpers/env');
const app = require('../../src/app');
const jwtService = require('../../src/services/jwt.service');

test('GET /health returns 200 without auth', async () => {
  const res = await request(app).get('/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('unknown route returns a 404 envelope', async () => {
  const res = await request(app).get('/nope');
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'not_found');
});

test('/api requires a service token', async () => {
  const res = await request(app).get('/api/tryon/some-id/status');
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'unauthorized');
});

test('/api accepts a valid service token', async () => {
  const token = jwtService.sign({ sub: 'main-app' });
  // An unmapped path under /api: reaching the 404 handler proves auth passed
  // without needing a database connection.
  const res = await request(app).get('/api/tryon').set('Authorization', `Bearer ${token}`);

  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'not_found');
});

test('POST /api/tryon rejects a missing productGcsUri', async () => {
  const token = jwtService.sign({ sub: 'main-app' });
  const res = await request(app)
    .post('/api/tryon')
    .set('Authorization', `Bearer ${token}`)
    .attach('personImage', Buffer.from('fake-image-bytes'), 'person.png');

  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'bad_request');
});

test('POST /api/tryon rejects when neither personGcsUri nor personImage is given', async () => {
  const token = jwtService.sign({ sub: 'main-app' });
  const res = await request(app)
    .post('/api/tryon')
    .set('Authorization', `Bearer ${token}`)
    .field('productGcsUri', 'gs://bucket/garment.png');

  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /personGcsUri or a personImage/);
});

test('POST /api/tryon rejects both person sources at once', async () => {
  const token = jwtService.sign({ sub: 'main-app' });
  const res = await request(app)
    .post('/api/tryon')
    .set('Authorization', `Bearer ${token}`)
    .field('productGcsUri', 'gs://bucket/garment.png')
    .field('personGcsUri', 'gs://bucket/person.jpg')
    .attach('personImage', Buffer.from('fake-image-bytes'), 'person.png');

  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /not both/);
});

test('POST /api/tryon rejects a personGcsUri that is not a gs:// URI', async () => {
  const token = jwtService.sign({ sub: 'main-app' });
  const res = await request(app)
    .post('/api/tryon')
    .set('Authorization', `Bearer ${token}`)
    .field('productGcsUri', 'gs://bucket/garment.png')
    .field('personGcsUri', 'https://example.com/person.jpg');

  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /personGcsUri must be a gs:\/\/ URI/);
});

test("POST /api/tryon refuses a personGcsUri inside this service's own person/ folder", async () => {
  // The worker deletes person/ copies when a job ends; a caller-supplied one
  // could otherwise make it delete another job's photo.
  const token = jwtService.sign({ sub: 'main-app' });
  const res = await request(app)
    .post('/api/tryon')
    .set('Authorization', `Bearer ${token}`)
    .field('productGcsUri', 'gs://bucket/garment.png')
    .field('personGcsUri', 'gs://vton-uploads-test/person/2026-10-18/someone-else.jpg');

  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /upload folder/);
});
