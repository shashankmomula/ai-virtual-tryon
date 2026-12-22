# vton-microservice

> **About this project.** I built this service as the founding engineer at Aeza, an AI shopping app for Indian D2C fashion brands, and published it with the company's permission after Aeza closed in December 2026. Keys, customer data and sample photos are removed; the hosts named below (`vton.aeza.in`, the `aeza-vton` bucket) are no longer live.
>
> **The LLM pipeline in brief**
> - **Photo check:** a vision LLM (Gemini via OpenRouter) reads the customer photo and returns structured JSON: pose, facing, framing, where the body is cut off, clothing layers, rotation and an adult check. Its prompt is versioned (`src/tryon/prompts/`).
> - **Router:** picks the image model per try-on from the product category and the photo facts: Seedream 5.0 Flash by default, GPT Image 2 for layered outfits, with a fallback model.
> - **Prompt builder:** writes the generation prompt from those facts (back views, cut-off photos, keeping or removing an outer layer). Prompt versions can run as a canary on a share of real traffic.
> - **Evaluation:** golden prompt fixtures (`test/fixtures/prompts/`) pin every prompt variant, and 170+ unit tests cover routing and failure cases. Clean try-on results went from **85% to 91%** on real customer photos after the switch from Vertex AI.
>
> Stack: Node.js, Express, pg-boss on Postgres, OpenRouter, Google Cloud Storage, Docker, AWS ECS Fargate (CDK in `infra/`), GitHub Actions.

Virtual try-on generation. Give it a photo of a person and a garment image, and
it returns a generated try-on image made on OpenRouter: a router picks the
model per try-on (Seedream 5.0 Flash by default, GPT Image 2 for layered
outfits) from the product's category and a vision check of the photo.

**Base URL:** `https://vton.aeza.in`

It is an **async job service**: you submit a job, get an id back immediately,
and poll until it settles. Generation takes roughly **10–15 seconds**.

This service knows nothing about end users. It authenticates the *calling
service* with a shared-secret JWT — Clerk and end-user identity stay in the main
app. Nothing here should ever import or reference Clerk.

---

## Quick integration

```bash
# 1. Submit — person photo already in GCS (preferred: nothing is transferred)
curl -X POST https://vton.aeza.in/api/tryon \
  -H "Authorization: Bearer $SERVICE_JWT" \
  -F "personGcsUri=gs://aeza-vton/tryon/users/<userId>/persons/abc.jpg" \
  -F "productGcsUri=gs://aeza-vton/garments/shirt.png"

# ...or upload the bytes instead, if you don't have them in GCS
curl -X POST https://vton.aeza.in/api/tryon \
  -H "Authorization: Bearer $SERVICE_JWT" \
  -F "personImage=@person.jpg" \
  -F "productGcsUri=gs://aeza-vton/garments/shirt.png"
# → 202 {"job_id":"34af6d68-9167-4797-b685-2d2694a4486c"}

# 2. Poll every ~3s until status is completed or failed
curl https://vton.aeza.in/api/tryon/34af6d68-.../status \
  -H "Authorization: Bearer $SERVICE_JWT"
# → 200 {"status":"completed","result_url":"gs://aeza-vton/results/<jobId>/sample_0.png", ...}
```

The result is a **`gs://` URI**, not a public link. The caller signs it (or
otherwise serves it) using its own GCS credentials.

---

## Authentication

Every `/api/*` route requires a short-lived **HS256** JWT in the
`Authorization` header. `/health` is public.

```
Authorization: Bearer <token>
```

| Claim | Value |
|---|---|
| `iss` | `aeza-main-app` |
| `aud` | `vton-microservice` |
| `exp` | 60 seconds is plenty — mint one per call |
| alg | `HS256` (signed with the shared `VTON_SERVICE_SECRET`) |

Signature, expiry, issuer **and** audience are all verified. Minting one:

```js
const jwt = require('jsonwebtoken');

const token = jwt.sign({ sub: 'aeza-main-app' }, process.env.VTON_SERVICE_SECRET, {
  algorithm: 'HS256',
  expiresIn: 60,
  issuer: 'aeza-main-app',
  audience: 'vton-microservice',
});
```

The secret must match `VTON_SERVICE_SECRET` on both sides or every call is a
401. **Never ship this secret to a browser** — it is a service credential;
anyone holding it can submit unlimited jobs. Calls come from your backend only.

---

## Endpoints

### `GET /health`

Unauthenticated liveness probe (used by load balancers).

```json
{ "status": "ok", "uptime": 43.02 }
```

---

### `POST /api/tryon`

Submits a job. Returns immediately — it does **not** wait for generation.

**Content-Type:** `multipart/form-data`

| Field | Type | Required | Notes |
|---|---|---|---|
| `productGcsUri` | text | yes | `gs://bucket/object` of the garment. Must start with `gs://`. |
| `personGcsUri` | text | one of these two | `gs://bucket/object` of the person's photo. Used by reference — nothing is transferred. |
| `personImage` | file | one of these two | The person's photo as bytes. Max **10 MB**. JPEG, PNG, WebP, HEIC/HEIF. |

**Supply exactly one person source.** Sending neither, or both, is a `400`.

Prefer **`personGcsUri`** whenever the photo is already in GCS. Jobs refer to
both images by reference, so passing a URI skips an upload of the same bytes
and one duplicate object per try-on.

The service account must be able to **read** whatever buckets you reference.
Serving a garment from a CDN? Mirror it into GCS first — this endpoint takes a
reference, not a URL.

**Formats differ between the two paths**, which is the one thing to watch:

- `personImage` uploads are normalized server-side to JPEG q90 — EXIF rotation
  baked in, transparency flattened onto white, HEIC/AVIF decoded. Anything the
  whitelist accepts will work.
- `personGcsUri` objects are used **as-is**; nothing is fetched, so there is no
  normalization step. The object must already be a format the models read (JPEG,
  PNG or WebP) and be correctly oriented. A format it cannot read surfaces as a
  **failed job**, not a rejected request.

**`202 Accepted`**

```json
{ "job_id": "34af6d68-9167-4797-b685-2d2694a4486c" }
```

---

### `GET /api/tryon/:job_id/status`

Poll this until `status` is `completed` or `failed`. ~3s interval is sensible.

**`200 OK`**

```json
{
  "job_id": "34af6d68-9167-4797-b685-2d2694a4486c",
  "status": "completed",
  "result_url": "gs://aeza-vton/results/34af6d68-.../sample_0.png",
  "error_message": null,
  "created_at": "2026-09-07T05:33:42.123Z",
  "updated_at": "2026-09-07T05:33:54.881Z"
}
```

| `status` | Meaning |
|---|---|
| `queued` | Accepted, waiting for a worker. Usually milliseconds. |
| `processing` | A worker is running the try-on on OpenRouter. |
| `completed` | Done — `result_url` holds the `gs://` URI. |
| `failed` | Terminal — `error_message` says why. Not retried further. |

`result_url` is populated only when `completed`; `error_message` only when
`failed`. Both are `null` otherwise.

---

## Errors

Every error uses the same envelope:

```json
{ "error": { "code": "bad_request", "message": "productGcsUri is required" } }
```

| HTTP | `code` | Cause |
|---|---|---|
| 400 | `bad_request` | Missing or non-`gs://` `productGcsUri`; neither or both person sources given; non-`gs://` `personGcsUri`; empty upload; file > 10 MB; unsupported or corrupt image |
| 401 | `unauthorized` | Missing/malformed header, bad signature, wrong `iss`/`aud`, or expired token |
| 404 | `not_found` | Unknown `job_id`, or unknown route |
| 500 | `internal_error` | Unexpected — generic message; full detail is logged server-side, never returned |

A `failed` job is **not** an HTTP error: the status call returns `200` with
`status: "failed"`. Check the body, not just the status code.

---

## Job lifecycle

```
POST /api/tryon
   │  person by reference, or normalize+upload → insert row → enqueue
   ▼  202 { job_id }
queued ──► processing ──► completed   (result_url set)
                     └──► failed      (error_message set)
```

Jobs run on **pg-boss**, a Postgres-backed queue living in the same database as
the job rows — no Redis, no SQS. Workers are woken by `LISTEN/NOTIFY`, so
pickup is typically sub-second.

**Retries:** a job is never re-queued. Its retry is the route's fallback model
(e.g. Seedream 5.0 Flash, then Seedream 5.5), tried inside
`OPENROUTER_JOB_BUDGET_MS` (default 150 s) so the job settles before the
backend stops polling at 3 minutes. If no model produces an image the job is
marked `failed` with the last model's error code.

**Concurrency:** `QUEUE_CONCURRENCY` (default 3) jobs process in parallel per
node, regardless of who submitted them. No per-user blocking.

---

## Architecture

```
Caddy (:80, :443)  ── TLS, Let's Encrypt, auto-renew
  └─► api   (:8080, internal)   Express — accepts jobs, serves status
      worker (no ports)          pg-boss consumer — runs the OpenRouter try-on
        ├─► Postgres (Neon)      job rows + pg-boss queue
        ├─► OpenRouter           photo check (Gemini Flash Lite) + image model
        └─► GCS gs://aeza-vton   reads inputs, writes results/<jobId>/tryon_0.<ext>
```

Every result carries its generation record (model, route rule, prompt and
router version, attempts) as GCS object metadata.

```
src/
  api/routes/          Express routers; auth is mounted on all /api routes
  api/controllers/     Thin request handlers
  api/middleware/      auth (JWT) + global error handler
  services/            openrouter, photoCheck, imageProcessing, storage (GCS), jwt
  tryon/               categories, router, prompts/, the OpenRouter try-on
  queue/               boss.js (pg-boss), producer.js, consumer.js
  db/                  client, migrations/, repositories/
  config/              env loading + startup validation
  app.js / server.js   app is exported without listening, so it is testable
worker/index.js        Worker-only entrypoint (same image, different command)
```

---

## Configuration

Copy `.env.example` to `.env`. **Required** — the process refuses to start and
names anything missing:

| Var | Notes |
|---|---|
| `DATABASE_URL` | Postgres. **Use the DIRECT Neon string, never the pooled one** — pg-boss needs `LISTEN/NOTIFY`, which PgBouncer transaction pooling drops. |
| `VTON_SERVICE_SECRET` | Shared HS256 secret. Must match the caller. |
| `GOOGLE_CREDENTIALS_JSON` | Service-account JSON, single line. Needs read/write on the bucket. |
| `GCP_PROJECT_ID` | GCP project of the bucket. |
| `OPENROUTER_API_KEY` | OpenRouter key for the photo check and the image models. |

Useful optional vars: `PORT` (default 8080, container-internal), `GCS_BUCKET` (one bucket, folders), `GCS_UPLOAD_BUCKET`/`GCS_RESULTS_BUCKET` (overrides), `QUEUE_CONCURRENCY`,
`QUEUE_RETRY_LIMIT`, `LOG_LEVEL`.

---

## Build & deploy

One Docker image, two roles — the command decides which:

```bash
node src/server.js    # API
node worker/index.js  # worker
```

Deployed on **EC2** (`ap-south-1`, Elastic IP `13.127.31.162`) with
`docker compose`:

| Service | Role |
|---|---|
| `caddy` | Owns host 80/443, terminates TLS, proxies to `api:8080` |
| `api` | No host ports — reachable only inside the Docker network |
| `worker` | No ports |

TLS is handled entirely by Caddy: it obtains and renews the Let's Encrypt
certificate for `vton.aeza.in` with no certbot and no cron. The app itself only
ever speaks plain HTTP on 8080.

Certificates live in the `caddy_data` volume. **Do not run
`docker compose down -v`** — that deletes the volume and forces a re-issue,
which eats Let's Encrypt rate limits.

```bash
# deploy
git pull
# database migrations FIRST (job table; pg-boss creates its own schema):
# new code may read columns a migration adds (e.g. vton_jobs.error_code)
npm run migrate
docker compose up -d --build
docker compose ps
docker compose logs -f api
```

Both services are `restart: unless-stopped`, so they survive crashes and
instance reboots.

### Local development

```bash
cp .env.example .env    # fill in DATABASE_URL (direct) + GCP values
npm install
npm run migrate
npm start               # API + worker in one process, http://localhost:8080
npm test                # no running services needed
```

Split the roles the way production does:

```bash
RUN_WORKER=false npm start   # API only
npm run start:worker         # worker only
```

### One-command end-to-end test

```bash
./scripts/test-tryon.sh person.jpg gs://aeza-vton/garments/shirt.png
```

Mints a token, submits, prints each status transition, downloads the result into
`tmp-results/` and opens it. Point it elsewhere with
`API_URL=https://vton.aeza.in ./scripts/test-tryon.sh ...`.

---

## OpenRouter try-on: prompt versions

The try-on builds its prompts from versioned, frozen files in `src/tryon/prompts/`:

| Id | Used for |
|---|---|
| `tryon-v1` | The try-on prompt: Lab structure + report v5 rules and routed lines |
| `photo-check-v1` | The vision call that reads the person photo |

**A version never changes once registered.** Golden files in
`test/fixtures/prompts/` pin every word, and the unit tests fail if a
registered version's text moves. To change a prompt:

1. Copy the latest file (e.g. `tryon-v1.js` → `tryon-v2.js`), set its `id`, edit the copy.
2. Register it in `src/tryon/prompts/index.js`.
3. `UPDATE_PROMPT_GOLDEN=1 npm run test:unit` writes the new version's golden
   files (it never rewrites an existing version's), then review them.
4. Roll it out with `PROMPT_VERSION_CANARY=tryon-v2` and `PROMPT_CANARY_PERCENT=10`,
   compare, then set `PROMPT_VERSION=tryon-v2`. Rollback is a config change.

The routing rules carry their own version (`ROUTER_VERSION` in
`src/tryon/router.js`), bumped on any change to what a rule picks.

**Which result came from which prompt.** Each job writes one generation
record (`src/tryon/generationRecord.js`): prompt version and hash, router
version and rule, photo-check version, every model attempt with outcome, time
and cost. It is logged as one line and attached to the result image as GCS
metadata, so it needs no database column and is deleted with the image. It
never holds the prompt text or photo facts (both carry words from the user's
photo); the prompt is logged in full only at `LOG_LEVEL=debug`.

```
# CloudWatch Logs Insights, log group /ecs/aeza-vton
filter msg = "Try-on generation record"
| stats count(*) as jobs, avg(generation.totalDurationMs) as ms, sum(generation.totalCostUsd) as usd
  by generation.promptVersion, generation.rule, generation.outcome
```

```bash
# The record on one result image
gcloud storage objects describe gs://aeza-vton/results/<jobId>/<file> --format="value(metadata)"
```

---

## Known limitations

- **A malformed `job_id` returns 500 rather than 400/404** — a Postgres UUID
  cast error surfacing unhandled. Only reachable with a non-UUID id.
- **`personGcsUri` objects are not normalized.** See the format note under
  `POST /api/tryon`: a HEIC or AVIF object passed by reference will fail at
  generation time rather than at submit time.
