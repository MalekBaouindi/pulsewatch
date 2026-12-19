#!/usr/bin/env bash
# End-to-end smoke test for a running PulseWatch stack (docker compose up).
#
#   BASE_URL=http://localhost:8080 ./scripts/smoke.sh
#
# Needs only curl and jq. Exits 0 when every step passes, non-zero with a message otherwise.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:8080}"
BASE_URL="${BASE_URL%/}"
TARGET_URL="${TARGET_URL:-https://example.com}"
WAIT_SECONDS="${WAIT_SECONDS:-90}"

for tool in curl jq; do
  command -v "$tool" >/dev/null 2>&1 || { echo "FAIL: $tool is required but not installed" >&2; exit 2; }
done

JAR="$(mktemp)"
BODY="$(mktemp)"
trap 'rm -f "$JAR" "$BODY"' EXIT

STEP=0
step() { STEP=$((STEP + 1)); printf '[%d] %s\n' "$STEP" "$*"; }
fail() { printf 'FAIL (step %d): %s\n' "$STEP" "$*" >&2; [ -s "$BODY" ] && printf '  last response: %s\n' "$(head -c 400 "$BODY")" >&2; exit 1; }

# api METHOD PATH [JSON_BODY] -> prints the HTTP status, leaves the response body in $BODY.
api() {
  local method="$1" path="$2" data="${3:-}"
  local args=(-sS -m 20 -X "$method" -b "$JAR" -c "$JAR" -o "$BODY" -w '%{http_code}' "$BASE_URL$path")
  [ -n "$data" ] && args+=(-H 'Content-Type: application/json' --data "$data")
  curl "${args[@]}" || { : >"$BODY"; echo 000; }
}

expect_status() { # expect_status ACTUAL EXPECTED WHAT
  [ "$1" = "$2" ] || fail "$3: expected HTTP $2, got $1"
}

EMAIL="smoke-$(date +%s)-$RANDOM@example.com"
PASSWORD="smoke-test-$RANDOM$RANDOM-pw"
SLUG="smoke-$(date +%s)-$RANDOM"

step "GET /api/health"
code="$(api GET /api/health)"
expect_status "$code" 200 "health"
[ "$(jq -r '.status' "$BODY")" = ok ] || fail "health status is not ok"
[ "$(jq -r '.db' "$BODY")" = up ] || fail "database is not up"

step "register $EMAIL"
code="$(api POST /api/auth/register "$(jq -nc --arg e "$EMAIL" --arg p "$PASSWORD" '{email:$e,password:$p}')")"
expect_status "$code" 201 "register"
grep -q 'pw_session' "$JAR" || fail "no pw_session cookie was set by register"

step "GET /api/auth/me"
code="$(api GET /api/auth/me)"
expect_status "$code" 200 "auth/me"
[ "$(jq -r '.email' "$BODY")" = "$EMAIL" ] || fail "auth/me returned a different email"

step "create a monitor for $TARGET_URL"
code="$(api POST /api/monitors "$(jq -nc --arg u "$TARGET_URL" '{name:"Smoke test",url:$u,intervalSeconds:60}')")"
expect_status "$code" 201 "create monitor"
MONITOR_ID="$(jq -r '.id' "$BODY")"
[ -n "$MONITOR_ID" ] && [ "$MONITOR_ID" != null ] || fail "monitor has no id"

step "wait up to ${WAIT_SECONDS}s for the first check (lastCheckedAt)"
deadline=$((SECONDS + WAIT_SECONDS))
checked=""
while [ "$SECONDS" -lt "$deadline" ]; do
  code="$(api GET "/api/monitors/$MONITOR_ID")"
  expect_status "$code" 200 "get monitor"
  checked="$(jq -r '.lastCheckedAt // empty' "$BODY")"
  [ -n "$checked" ] && break
  sleep 3
done
[ -n "$checked" ] || fail "the worker did not check the monitor within ${WAIT_SECONDS}s (is the worker container running?)"
printf '    status=%s lastCheckedAt=%s lastResponseMs=%s\n' \
  "$(jq -r '.status' "$BODY")" "$checked" "$(jq -r '.lastResponseMs // "null"' "$BODY")"

step "create and publish status page /status/$SLUG"
code="$(api PUT /api/status-page "$(jq -nc --arg s "$SLUG" --arg m "$MONITOR_ID" \
  '{slug:$s,title:"Smoke test status",description:"Created by scripts/smoke.sh",published:true,monitorIds:[$m]}')")"
expect_status "$code" 200 "put status page"
[ "$(jq -r '.published' "$BODY")" = true ] || fail "status page is not published"

step "GET /api/public/status/$SLUG (no cookie)"
code="$(curl -sS -m 20 -o "$BODY" -w '%{http_code}' "$BASE_URL/api/public/status/$SLUG" || echo 000)"
expect_status "$code" 200 "public status"
overall="$(jq -r '.overall // empty' "$BODY")"
case "$overall" in
  operational|degraded|outage) ;;
  *) fail "public status has no valid 'overall' (got '${overall}')" ;;
esac
[ "$(jq -r '.monitors | length' "$BODY")" = 1 ] || fail "public status should list exactly one monitor"
if grep -q "$TARGET_URL" "$BODY"; then fail "public status leaks the monitor URL"; fi
printf '    overall=%s\n' "$overall"

step "clean up and log out"
code="$(api DELETE "/api/monitors/$MONITOR_ID")"
expect_status "$code" 204 "delete monitor"
code="$(api POST /api/auth/logout)"
expect_status "$code" 204 "logout"
code="$(api GET /api/auth/me)"
expect_status "$code" 401 "auth/me after logout"

echo "OK: smoke test passed against $BASE_URL"
