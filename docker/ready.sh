#!/bin/sh
# Readiness of a self-hosted LayoutHero, as opposed to "the web server started" (/healthz).
# Ready means the app shell, the engine and the offline worker are really served.
# Usage: ready.sh [base-url]     exit 0 = ready, anything else = not ready (reason on stderr)
base="${1:-http://127.0.0.1:80}"
body="$(mktemp)" || exit 1
trap 'rm -f "$body"' EXIT

fetch() {
  if command -v wget >/dev/null 2>&1; then
    wget -q -T 3 -O "$body" "$base$1" 2>/dev/null
  else
    curl -fsS -m 3 -o "$body" "$base$1" 2>/dev/null
  fi
}

not_ready() {
  echo "not ready: $1" >&2
  exit 1
}

fetch /healthz || not_ready "the server does not answer /healthz"
fetch /index.html && grep -q 'id="root"' "$body" || not_ready "the app page is missing"
fetch /lh_adapter.wasm && [ "$(head -c 4 "$body" | od -An -c | tr -d ' ')" = '\0asm' ] ||
  not_ready "the engine (lh_adapter.wasm) is missing, so the editor cannot work"
fetch /sw.js && grep -q 'layouthero-shell-' "$body" || not_ready "the offline worker is missing"
echo ready
