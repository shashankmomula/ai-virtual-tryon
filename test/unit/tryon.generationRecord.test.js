const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  startGenerationRecord,
  withAttempt,
  finishGenerationRecord,
  logGenerationRecord,
  toGcsMetadata,
} = require('../../src/tryon/generationRecord');

const prompt = { text: 'secret words from the photo', promptVersion: 'tryon-v1', promptHash: 'abc123abc123abc1' };
const route = {
  decision: 'generate',
  routerVersion: 'router-v1',
  rule: 'outer_layer',
  models: ['gpt', 'seedream'],
  images: ['front'],
  lines: [{ key: 'layerOrder', params: { layer: 'open denim jacket' } }],
};

function start() {
  return startGenerationRecord({
    jobId: 'job-1',
    prompt,
    route,
    categoryId: 'tshirt',
    photoCheck: { promptVersion: 'photo-check-v1', model: 'google/gemini-3.1-flash-lite' },
    startedAt: 1_000,
  });
}

test('a fallback success records both attempts and credits the model that produced the image', () => {
  let record = start();
  record = withAttempt(record, { modelRole: 'gpt', model: 'openai/gpt-image-2', outcome: 'provider_safety_block', durationMs: 4000, costUsd: null });
  record = withAttempt(record, { modelRole: 'seedream', model: 'bytedance-seed/seedream-5-0-flash', outcome: 'ok', durationMs: 16000, costUsd: 0.018 });
  const done = finishGenerationRecord(record, { outcome: 'completed', finishedAt: 22_000 });

  assert.equal(done.promptVersion, 'tryon-v1');
  assert.equal(done.routerVersion, 'router-v1');
  assert.equal(done.model, 'bytedance-seed/seedream-5-0-flash');
  assert.equal(done.modelRole, 'seedream');
  assert.equal(done.attemptCount, 2);
  assert.equal(done.totalCostUsd, 0.018);
  assert.equal(done.totalDurationMs, 21_000);
  assert.equal(done.errorCode, null);
  assert.deepEqual(done.lines, ['layerOrder']);
  assert.ok(Object.isFrozen(done));
});

test('a failure keeps its code and credits no model', () => {
  const record = withAttempt(start(), { modelRole: 'gpt', model: 'openai/gpt-image-2', outcome: 'provider_unavailable', durationMs: 120000 });
  const done = finishGenerationRecord(record, { outcome: 'failed', errorCode: 'provider_unavailable', finishedAt: 121_000 });
  assert.equal(done.model, null);
  assert.equal(done.errorCode, 'provider_unavailable');
  assert.equal(done.totalCostUsd, null, 'no reported cost is null, not 0');
});

test('withAttempt does not change the record it is given', () => {
  const record = start();
  withAttempt(record, { modelRole: 'gpt', model: 'm', outcome: 'ok', durationMs: 1 });
  assert.equal(record.attempts.length, 0);
});

test('nothing read from the user\'s photo is recorded: no prompt text, no line params', () => {
  const done = finishGenerationRecord(start(), { outcome: 'failed', errorCode: 'x', finishedAt: 2_000 });
  const serialized = JSON.stringify(done) + JSON.stringify(toGcsMetadata(done));
  assert.doesNotMatch(serialized, /secret words|open denim jacket/);
});

test('GCS metadata is flat strings, without empty values', () => {
  const record = withAttempt(start(), { modelRole: 'gpt', model: 'openai/gpt-image-2', outcome: 'ok', durationMs: 30000, costUsd: 0.05 });
  const metadata = toGcsMetadata(finishGenerationRecord(record, { outcome: 'completed', finishedAt: 31_000 }));
  assert.deepEqual(metadata, {
    record_schema: '1',
    engine: 'openrouter',
    prompt_version: 'tryon-v1',
    prompt_hash: 'abc123abc123abc1',
    router_version: 'router-v1',
    route_rule: 'outer_layer',
    route_lines: 'layerOrder',
    category: 'tshirt',
    model: 'openai/gpt-image-2',
    model_role: 'gpt',
    attempts: '1',
    photo_check_prompt_version: 'photo-check-v1',
    photo_check_model: 'google/gemini-3.1-flash-lite',
  });
  for (const value of Object.values(metadata)) assert.equal(typeof value, 'string');
});

test('one log line per job: info when completed, warn when failed', () => {
  const calls = [];
  const logger = { info: (...a) => calls.push(['info', ...a]), warn: (...a) => calls.push(['warn', ...a]) };
  logGenerationRecord(logger, finishGenerationRecord(start(), { outcome: 'completed', finishedAt: 2_000 }));
  logGenerationRecord(logger, finishGenerationRecord(start(), { outcome: 'failed', errorCode: 'x', finishedAt: 2_000 }));
  assert.deepEqual(calls.map((c) => [c[0], c[2]]), [
    ['info', 'Try-on generation record'],
    ['warn', 'Try-on generation record'],
  ]);
  assert.equal(calls[0][1].generation.promptVersion, 'tryon-v1');
});
