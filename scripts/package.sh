#!/usr/bin/env bash
# npm run package [-- --test-engine]; the release workflow uses the same path.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -gt 1 || ( $# == 1 && $1 != --test-engine ) ]]; then
  echo 'Usage: npm run package [-- --test-engine]' >&2
  exit 2
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
asset="dsh-pdf2zh-$(node -p "require('./package.json').version").tgz"
node build.mjs
node --test *.test.js
"${PYTHON:-python3}" -m venv "$work/builder"
builder="$work/builder/bin/python"
"$builder" -Im pip install --disable-pip-version-check --only-binary=:all: --require-hashes -r scripts/wheel-requirements.txt
"$builder" -I scripts/upstream.py verify --bundle
node "$npm_execpath" pack --silent --ignore-scripts --pack-destination "$work"
(
  cd "$work"
  tar -xzf "$asset"
  sha256sum "$asset" > SHA256SUMS
  cd package
  (cd engine/bundle && sha256sum -c SHA256SUMS)
  node --input-type=module <<'JS'
import { accessSync, readFileSync } from 'node:fs'
import './index.js'
import './launcher.js'
import './studio.js'
const pkg = JSON.parse(readFileSync('package.json'))
const shots = JSON.parse(readFileSync('screenshots.json'))
for (const file of [...Object.values(pkg.exports), pkg.dsh.bundle.patch, ...shots,
  'service.js', 'worker.py', 'engine/install.py', 'engine/constraints.txt', 'engine/pdf2zh-next.patch']) accessSync(file)
JS
)
if [[ ${1:-} == --test-engine ]]; then
  bash scripts/test-engine.sh "$work/package"
fi
mkdir -p dist
cp "$work/$asset" "$work/SHA256SUMS" dist/
(cd dist && sha256sum -c SHA256SUMS)
