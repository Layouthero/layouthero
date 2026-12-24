#!/usr/bin/env bash
# Both checks of this folder. Usage: ci.sh <new output folder> [<approved pictures of the target branch>]
# Needs the built CLI (pnpm --filter @layouthero/cli run build), the engine WASM and Playwright's Chromium.
set -uo pipefail
cd "$(dirname "$0")/../.."
out="$1"
previous="${2:-}"
cli="packages/cli/dist/layouthero.mjs"
here="examples/design-check"
site="$(mktemp -d)"
trap 'rm -rf "$site"' EXIT
mkdir -p "$out"
cp "$here/site/index.html" benchmarks/native/text/fonts/Inter-Regular.ttf "$site/"

args=(check "$here/design.json" --baseline "$here/baseline" --out "$out/pictures")
if [ -n "$previous" ] && [ -d "$previous" ]; then args+=(--previous "$previous"); fi
node "$cli" "${args[@]}"
pictures=$?
node "$cli" code compare "$here/design.json" --frame Home --dir "$site" --widths 390,768 --revision 1 --out "$out/implementation"
implementation=$?
[ "$pictures" -eq 0 ] && [ "$implementation" -eq 0 ]
