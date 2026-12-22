// Populates the env vars src/config requires, so unit tests can load modules
// without a real .env. Must be required before anything that pulls in config.
const defaults = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://vton:vton@localhost:5432/vton_test',
  VTON_SERVICE_SECRET: 'test-secret-not-used-outside-tests',
  JWT_ISSUER: 'aeza-main-app',
  JWT_AUDIENCE: 'vton-microservice',
  GOOGLE_CREDENTIALS_JSON: '{"type":"service_account","project_id":"test"}',
  GCP_PROJECT_ID: 'test-project',
  OPENROUTER_API_KEY: 'test-openrouter-key',
  GCS_UPLOAD_BUCKET: 'vton-uploads-test',
  GCS_RESULTS_BUCKET: 'vton-results-test',
};

for (const [key, value] of Object.entries(defaults)) {
  process.env[key] ??= value;
}
