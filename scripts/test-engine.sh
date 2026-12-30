#!/usr/bin/env bash
# Exercise the same installer as DSH and run the adapter tests against its wheel.
set -euo pipefail
plugin=$(realpath "${1:-$(dirname "$0")/..}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
export HOME="$work/home" GRADIO_ANALYTICS_ENABLED=False
mkdir -p "$HOME" integrations/dsh
"${PYTHON:-python3.12}" -I "$plugin/engine/install.py" "$work/engine"
git apply --include='tests/test_dsh*.py' "$plugin/engine/pdf2zh-next.patch"
cp "$plugin/worker.py" integrations/dsh/
engine/.venv/bin/python -I -m pip install --disable-pip-version-check --only-binary=:all: pytest
engine/.venv/bin/python -I -m pip check
engine/.venv/bin/python -m pytest -q tests/test_dsh*.py
