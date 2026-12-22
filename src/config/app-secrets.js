/**
 * Unpacks APP_SECRETS (the whole Secrets Manager secret, as one JSON env var)
 * into process.env. ECS passes the secret that way so a new setting needs only
 * an edit to the secret and a restart, not a task-definition change — the same
 * scheme as the backend and the Fashion Assistant.
 *
 * Names that change how Node, the OS or networking behave are refused, and so
 * are the ones the task definition sets itself, so the secret cannot override
 * them. Locally there is no APP_SECRETS and nothing happens (.env still loads).
 */
const BLOCKED =
  /^(NODE_.*|NPM_.*|PATH|HOME|SHELL|BASH_ENV|ENV|TMPDIR|LD_.*|DYLD_.*|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|ALL_PROXY|SSL_CERT_.*|AWS_.*|ECS_.*|OTEL_.*|PORT|RUN_WORKER|APP_SECRETS)$/;
const NAME = /^[A-Z][A-Z0-9_]*$/;

function unpackAppSecrets(raw, env) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('APP_SECRETS is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('APP_SECRETS must be a JSON object');
  }
  const loaded = [];
  const refused = [];
  for (const [name, value] of Object.entries(parsed)) {
    if (!NAME.test(name) || BLOCKED.test(name) || value === null || value === undefined) {
      refused.push(name);
      continue;
    }
    env[name] = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
    loaded.push(name);
  }
  return { loaded: loaded.sort(), refused: refused.sort() };
}

function applyAppSecrets(env = process.env) {
  const raw = env.APP_SECRETS;
  if (!raw) return null;
  const result = unpackAppSecrets(raw, env);
  delete env.APP_SECRETS;
  // Names only, never values.
  if (result.refused.length) console.warn(`[settings] refused (unsafe or invalid names): ${result.refused.join(', ')}`);
  return result;
}

module.exports = { unpackAppSecrets, applyAppSecrets };
