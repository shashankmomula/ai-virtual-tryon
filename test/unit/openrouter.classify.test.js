const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { classifyOpenRouterError, RETRYABLE_CODES } = require('../../src/services/openrouter.service');

test('5xx, timeouts and network errors are transient and retryable', () => {
  for (const status of [undefined, 500, 502, 503, 408]) {
    const code = classifyOpenRouterError(status, 'upstream error');
    assert.equal(code, 'provider_unavailable', String(status));
    assert.ok(RETRYABLE_CODES.has(code));
  }
});

test('429 is a quota limit and 402 is billing, which is not retried', () => {
  assert.equal(classifyOpenRouterError(429, 'Rate limit exceeded'), 'provider_quota');
  assert.equal(classifyOpenRouterError(402, 'Insufficient credits'), 'provider_billing');
  assert.ok(!RETRYABLE_CODES.has('provider_billing'));
});

test('moderation refusals are safety blocks, the code the backend already maps', () => {
  assert.equal(classifyOpenRouterError(403, 'Input was flagged by moderation'), 'provider_safety_block');
  assert.equal(classifyOpenRouterError(400, 'Your request was rejected by the safety system'), 'provider_safety_block');
});

test('any other 4xx is a rejected request', () => {
  assert.equal(classifyOpenRouterError(400, 'Invalid image'), 'provider_request_rejected');
  assert.equal(classifyOpenRouterError(404, 'No such model'), 'provider_request_rejected');
});
