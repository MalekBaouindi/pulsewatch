#!/usr/bin/env bash
# Seeds a public demo status page at /s/demo that watches a few well-known sites.
# Usage: BASE_URL=http://localhost:8080 ./scripts/seed-demo.sh
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:8080}"
SLUG="${DEMO_SLUG:-demo}"
EMAIL="demo-owner-$(date +%s)@example.com"
PASSWORD="$(openssl rand -hex 16)"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT

api() { # method path [json-body]
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl -fsS -X "$method" -b "$JAR" -c "$JAR" -H 'Content-Type: application/json' -d "$body" "$BASE_URL/api$path"
  else
    curl -fsS -X "$method" -b "$JAR" -c "$JAR" "$BASE_URL/api$path"
  fi
}

if curl -fsS -o /dev/null "$BASE_URL/api/public/status/$SLUG" 2>/dev/null; then
  echo "A public page already exists at $BASE_URL/s/$SLUG, nothing to do."
  exit 0
fi

api POST /auth/register "$(jq -n --arg e "$EMAIL" --arg p "$PASSWORD" '{email:$e,password:$p}')" >/dev/null

ids=()
while IFS='|' read -r name url interval; do
  id="$(api POST /monitors "$(jq -n --arg n "$name" --arg u "$url" --argjson i "$interval" '{name:$n,url:$u,intervalSeconds:$i}')" | jq -r .id)"
  ids+=("$id")
  echo "monitor: $name"
done <<'EOF'
Example.com|https://example.com|60
Wikipedia|https://www.wikipedia.org|60
GitHub|https://github.com|60
Cloudflare|https://www.cloudflare.com|60
EOF

api PUT /status-page "$(jq -n --arg s "$SLUG" --argjson ids "$(printf '%s\n' "${ids[@]}" | jq -R . | jq -s .)" \
  '{slug:$s,title:"PulseWatch Demo",description:"A live demo page, watching a few well-known sites every minute.",published:true,monitorIds:$ids}')" >/dev/null

echo "Done: $BASE_URL/s/$SLUG"
