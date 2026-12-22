const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  TRYON_PROMPT_IDS,
  LATEST_TRYON_PROMPT,
  getTryOnPrompt,
  getPhotoCheckPrompt,
  selectTryOnPromptVersion,
  promptHash,
} = require('../../src/tryon/prompts');

test('every registered version is frozen and names itself by its registry id', () => {
  for (const id of TRYON_PROMPT_IDS) {
    const version = getTryOnPrompt(id);
    assert.equal(version.id, id);
    assert.ok(Object.isFrozen(version), `${id} is frozen`);
    assert.ok(Object.isFrozen(version.lines), `${id}.lines is frozen`);
  }
  assert.equal(LATEST_TRYON_PROMPT, TRYON_PROMPT_IDS.at(-1));
});

test('an unknown version id is an error, never a silent fallback', () => {
  assert.throws(() => getTryOnPrompt('tryon-v999'), /Unknown try-on prompt version: tryon-v999/);
  assert.throws(() => getPhotoCheckPrompt('nope'), /Unknown photo-check prompt version/);
});

test('without a canary every job gets the active version', () => {
  for (let i = 0; i < 50; i += 1) {
    assert.equal(selectTryOnPromptVersion({ jobId: `job-${i}`, active: 'tryon-v1' }), 'tryon-v1');
    assert.equal(selectTryOnPromptVersion({ jobId: `job-${i}`, active: 'tryon-v1', canary: 'tryon-v2', canaryPercent: 0 }), 'tryon-v1');
  }
});

test('the canary gets about its share of jobs, and the same job always gets the same version', () => {
  const pick = (jobId) => selectTryOnPromptVersion({ jobId, active: 'tryon-v1', canary: 'tryon-v2', canaryPercent: 20 });
  let canary = 0;
  for (let i = 0; i < 2000; i += 1) {
    const version = pick(`7f1c-${i}`);
    assert.equal(pick(`7f1c-${i}`), version, 'stable per job');
    if (version === 'tryon-v2') canary += 1;
  }
  assert.ok(canary > 300 && canary < 500, `expected ~400 of 2000, got ${canary}`);
  assert.equal(selectTryOnPromptVersion({ jobId: 'x', active: 'a', canary: 'b', canaryPercent: 100 }), 'b');
});

test('the prompt hash is stable and changes with the text', () => {
  assert.equal(promptHash('hello'), promptHash('hello'));
  assert.notEqual(promptHash('hello'), promptHash('hello.'));
  assert.match(promptHash('hello'), /^[0-9a-f]{16}$/);
});
