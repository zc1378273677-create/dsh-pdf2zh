#!/usr/bin/env bash
# Reproduce the host platform check and add the packed plugin to a clean web
# profile. Desktop profiles belong to Electron and are never modified here.
set -euo pipefail
archive=$(realpath "$1")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [[ $# == 1 ]]; then
  npm install --ignore-scripts --no-audit --no-fund --no-package-lock --prefix "$work" \
    @deepseek-ai/dsh@0.3.0-rc.4 pnpm@11.7.0
fi
cd "${2:-$work}"
export PATH="$PWD/node_modules/.bin:$PATH" DSH_TELEMETRY_DISABLED=1
if [[ ${OS:-} == Windows_NT ]]; then
  export DSH_HOME="$(cygpath -w "$work/profile")"
else
  export DSH_HOME="$work/profile"
fi
node node_modules/@deepseek-ai/dsh/lib/bin.js plugin --profile web add "$archive"
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertBundlePlatform } from '@deepseek-ai/dsh-app-boot'
const profile = join(process.env.DSH_HOME, 'profiles', 'web')
const json = file => JSON.parse(readFileSync(join(profile, file), 'utf8'))
const pkg = json('node_modules/dsh-pdf2zh/package.json')
assert(json('package.json').dsh.profile.bundles.includes(pkg.name))
assertBundlePlatform(pkg.dsh.bundle.platforms, process.platform)
console.log(`DSH 0.3.0-rc.4: installed and enabled ${pkg.name}@${pkg.version} on ${process.platform}`)
JS
