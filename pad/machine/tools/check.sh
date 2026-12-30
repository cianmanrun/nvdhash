#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p .cache/linux
if [ -x .cache/linux/node ]; then
  node=.cache/linux/node
elif command -v node >/dev/null && node -e 'process.exit(+process.versions.node.split(".")[0] < 24)'; then
  node=node
else
  echo 'Use Node.js 24 or run tools/check.ps1 on Windows.' >&2
  exit 1
fi
if [ ! -x .cache/dstack/dstack-simulator ]; then
  bash tools/simulator-build.sh
fi
case "${1:-}" in
  --local|--browser|--bench|--capacity) exec "$node" tools/check.mjs "$1" ;;
  --all|'') ;;
  *) echo 'Unexpected option.' >&2; exit 2 ;;
esac
if [ "${1:-}" = "--all" ]; then export SELORA_INTEL_FIXTURE=1 SELORA_GPU_FIXTURE=1; fi
"$node" --test --test-concurrency=1 test/*.test.mjs
"$node" tools/check.mjs
if [ "${1:-}" = "--all" ]; then
  "$node" tools/check.mjs --bench
  "$node" tools/check.mjs --capacity
fi
