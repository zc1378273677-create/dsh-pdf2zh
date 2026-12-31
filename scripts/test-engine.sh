#!/usr/bin/env bash
# Exercise the packaged installer and adapter in isolation (Bash or Git Bash).
set -euo pipefail
scripts=$(realpath "$(dirname "$0")")
plugin=$(realpath "${1:-$scripts/..}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
export HOME="$work/home" GRADIO_ANALYTICS_ENABLED=False PYTHONUTF8=1
mkdir -p "$HOME" integrations/dsh
if [[ ${OS:-} == Windows_NT ]]; then
  export USERPROFILE="$(cygpath -w "$HOME")"
  system=${PYTHON:-python}
  bin=Scripts/python.exe
else
  system=${PYTHON:-python3.12}
  bin=bin/python
fi
engine=$(node --input-type=module -e 'import {pathToFileURL} from "node:url"; const {Engine} = await import(pathToFileURL(process.argv[1])); console.log(new Engine(".").root)' "$plugin/engine.js")
python="$engine/.venv/$bin"
"$system" -I "$scripts/test-progress.py" "$plugin/engine/install.py"
# Keep Git available to the test harness only, not to the installer or pip.
installer_python=$(command -v "$system")
mkdir "$work/empty-path"
PATH="$work/empty-path" "$installer_python" -I "$plugin/engine/install.py" "$work/$engine"
"$python" -I "$scripts/test-sources.py" "$plugin/engine/sources.py"
git apply --include='tests/test_dsh*.py' "$plugin/engine/pdf2zh-next.patch"
cp "$plugin/worker.py" integrations/dsh/
"$python" -I -m pip install --disable-pip-version-check --only-binary=:all: pytest
"$python" -I -m pip check
"$python" -m pytest -q tests/test_dsh*.py
node "$scripts/test-runtime.mjs" "$plugin"
