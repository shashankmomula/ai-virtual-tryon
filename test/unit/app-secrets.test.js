const { test } = require('node:test');
const assert = require('node:assert/strict');
const { unpackAppSecrets, applyAppSecrets } = require('../../src/config/app-secrets');

test('unpacks the secret into env, refusing names that change how Node or the task behave', () => {
  const env = {};
  const out = unpackAppSecrets(
    JSON.stringify({ DATABASE_URL: 'postgres://x', GOOGLE_CREDENTIALS_JSON: { type: 'service_account' }, NODE_OPTIONS: '--evil', PORT: '1', OTEL_X: 'y', lower: 'z' }),
    env
  );
  assert.deepEqual(out.loaded, ['DATABASE_URL', 'GOOGLE_CREDENTIALS_JSON']);
  assert.deepEqual(out.refused, ['NODE_OPTIONS', 'OTEL_X', 'PORT', 'lower']);
  assert.equal(env.GOOGLE_CREDENTIALS_JSON, '{"type":"service_account"}');
  assert.equal(env.NODE_OPTIONS, undefined);
});

test('does nothing without APP_SECRETS, and removes it once applied', () => {
  assert.equal(applyAppSecrets({}), null);
  const env = { APP_SECRETS: '{"A_B":"1"}' };
  applyAppSecrets(env);
  assert.equal(env.A_B, '1');
  assert.equal(env.APP_SECRETS, undefined);
});

test('rejects a secret that is not a JSON object', () => {
  assert.throws(() => unpackAppSecrets('nope', {}), /not valid JSON/);
  assert.throws(() => unpackAppSecrets('[1]', {}), /JSON object/);
});
