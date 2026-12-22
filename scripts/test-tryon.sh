#!/usr/bin/env bash
# Local end-to-end test of the async try-on flow.
#
#   ./scripts/test-tryon.sh person.jpg gs://aeza-vton/garments/shirt.png
#
# Submits the job, polls status every 2s until completed/failed, then downloads
# the result from GCS, saves it to tmp-results/ and opens it.
set -euo pipefail

PERSON="${1:-}"
PRODUCT_GCS_URI="${2:-}"
API_URL="${API_URL:-http://localhost:8080}"
POLL_INTERVAL="${POLL_INTERVAL:-2}"
POLL_TIMEOUT="${POLL_TIMEOUT:-180}"

if [[ -z "$PERSON" || -z "$PRODUCT_GCS_URI" ]]; then
  echo "usage: $0 <person-image> <gs://bucket/garment.png>" >&2
  exit 1
fi

cd "$(dirname "$0")/.."

[[ -f "$PERSON" ]] || { echo "error: person image not found: $PERSON" >&2; exit 1; }
[[ "$PRODUCT_GCS_URI" == gs://* ]] || { echo "error: product must be a gs:// URI" >&2; exit 1; }

if ! curl -sf -m 5 "$API_URL/health" > /dev/null; then
  echo "error: no service at $API_URL - start it with 'npm start'" >&2
  exit 1
fi

TOKEN="$(npm run --silent generate-test-token -- 900)"

echo "Submitting job..."
SUBMIT="$(curl -s -X POST "$API_URL/api/tryon" \
  -H "Authorization: Bearer $TOKEN" \
  -F "personImage=@$PERSON" \
  -F "productGcsUri=$PRODUCT_GCS_URI")"

JOB_ID="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).job_id || "")' "$SUBMIT" 2>/dev/null || true)"
if [[ -z "$JOB_ID" ]]; then
  echo "submit failed: $SUBMIT" >&2
  exit 1
fi
echo "job_id: $JOB_ID"

STARTED=$(date +%s)
LAST_STATUS=""
while true; do
  BODY="$(curl -s -H "Authorization: Bearer $TOKEN" "$API_URL/api/tryon/$JOB_ID/status")"
  STATUS="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).status || "?")' "$BODY" 2>/dev/null || echo '?')"
  ELAPSED=$(( $(date +%s) - STARTED ))

  if [[ "$STATUS" != "$LAST_STATUS" ]]; then
    echo "  [${ELAPSED}s] $STATUS"
    LAST_STATUS="$STATUS"
  else
    echo "  [${ELAPSED}s] $STATUS ..."
  fi

  case "$STATUS" in
    completed) break ;;
    failed)
      echo "job failed:" >&2
      node -e 'const b=JSON.parse(process.argv[1]);console.error("  "+(b.error_message||"(no message)"))' "$BODY" >&2
      exit 1
      ;;
  esac

  if (( ELAPSED > POLL_TIMEOUT )); then
    echo "timed out after ${POLL_TIMEOUT}s (last status: $STATUS)" >&2
    exit 1
  fi
  sleep "$POLL_INTERVAL"
done

RESULT_URI="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).result_url || "")' "$BODY")"
echo "result: $RESULT_URI"

OUT_DIR="tmp-results"
mkdir -p "$OUT_DIR"
OUT_FILE="$OUT_DIR/$(date +%Y%m%d-%H%M%S)-$JOB_ID.webp"

# Vertex writes PNG to GCS; download and compress to WebP for viewing.
node -e '
const storage = require("./src/services/storage.service");
const sharp = require("sharp");
const fs = require("fs");
const [uri, out] = process.argv.slice(1);
storage.downloadFromGCS(uri)
  .then((buf) => sharp(buf).webp({ quality: 80 }).toBuffer())
  .then((webp) => { fs.writeFileSync(out, webp); })
  .catch((err) => { console.error(err.message); process.exit(1); });
' "$RESULT_URI" "$OUT_FILE"

echo "wrote $OUT_FILE ($(( $(wc -c < "$OUT_FILE") / 1024 )) KB)"

case "$(uname -s)" in
  Darwin) OPENER=open ;;
  Linux)  OPENER=xdg-open ;;
  MINGW*|MSYS*|CYGWIN*) OPENER=start ;;
  *) OPENER="" ;;
esac
if [[ -n "$OPENER" ]] && command -v "$OPENER" > /dev/null 2>&1; then
  "$OPENER" "$OUT_FILE"
fi
