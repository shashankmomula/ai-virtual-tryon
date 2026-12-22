require('../helpers/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const config = require('../../src/config');
const { generateImage, describeImageAsJson } = require('../../src/services/openrouter.service');

/**
 * OpenRouter keeps a slow generation's connection alive with whitespace, so an
 * idle-socket timeout never fires. The call must still end at its deadline.
 */
async function withTricklingServer(fn) {
  const timers = new Set();
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const t = setInterval(() => res.write(' '), 20);
    timers.add(t);
    req.on('close', () => clearInterval(t));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const saved = { baseUrl: config.openrouter.baseUrl, apiKey: config.openrouter.apiKey };
  config.openrouter.baseUrl = `http://127.0.0.1:${server.address().port}`;
  config.openrouter.apiKey = 'test-key';
  try {
    return await fn();
  } finally {
    Object.assign(config.openrouter, saved);
    for (const t of timers) clearInterval(t);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('an image call kept alive by keep-alive bytes still ends at its deadline', async () => {
  await withTricklingServer(async () => {
    const started = Date.now();
    await assert.rejects(
      generateImage({ model: 'm', prompt: 'p', references: ['data:x'], timeoutMs: 300 }),
      (err) => err.code === 'provider_unavailable'
    );
    assert.ok(Date.now() - started < 2_000, 'ended near the 300 ms deadline');
  });
});

test('the photo check has the same hard deadline', async () => {
  await withTricklingServer(async () => {
    const started = Date.now();
    await assert.rejects(
      describeImageAsJson({ model: 'm', prompt: 'p', imageDataUrl: 'data:x', schema: {}, timeoutMs: 300 }),
      (err) => err.code === 'provider_unavailable'
    );
    assert.ok(Date.now() - started < 2_000);
  });
});
