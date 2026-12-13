#!/bin/bash
# Called from desktop/ for native macOS releases. Keep the project's dev venv untouched.
set -euo pipefail
cd "$(dirname "$0")/../desktop"
stage=dist/brain-runtime
venv="$PWD/target/brain-env"
UV_PROJECT_ENVIRONMENT="$venv" uv sync --project ../brain --python 3.13 --managed-python --frozen --no-dev --no-editable --reinstall-package tandem-brain
base=$("$venv/bin/python" -I -c 'import sys; print(sys.base_prefix)')
mkdir -p "$stage/bin" "$stage/lib" "$stage/lib/templates"
cp "$base/bin/python3.13" "$stage/bin/"
cp "$base/lib/libpython3.13.dylib" "$stage/lib/"
rsync -a --delete --exclude site-packages --exclude __pycache__ --exclude 'config-3.13-*' "$base/lib/python3.13" "$stage/lib/"
rsync -a --delete --exclude direct_url.json --exclude __pycache__ "$venv/lib/python3.13/site-packages" "$stage/lib/python3.13/"
rsync -a --delete ../templates/workspace "$stage/lib/templates/"
# Confirm the installed package contains data used at runtime before Tauri embeds it.
PATH=/usr/bin:/bin "$stage/bin/python3.13" -IB - <<'PY'
import tandem_brain.main
from tandem_brain.store import MIGRATIONS
from tandem_brain.tools.registry import SCHEMAS
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT
assert list(MIGRATIONS.glob("*.sql")) and list(SCHEMAS.glob("*.json")) and TEMPLATE_ROOT.is_dir()
PY
