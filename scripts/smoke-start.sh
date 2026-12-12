#!/bin/bash
# Starts and quits the debug app N times (default 5) and checks that it leaves nothing behind (Gate M3).
# Each start: the brain and senses must listen and refuse a call without the launch token (401). Each quit: the
# app, its brain (uv and python) and its senses must be gone within 10 s, and no more matching processes may be
# left than before (other copies, e.g. a test run's sidekick, may come and go meanwhile).
# Build first: ./scripts/build.sh dev. Usage: scripts/smoke-start.sh [cycles]
set -u
cd "$(dirname "$0")/.."
ROOT=$PWD
APP="$ROOT/desktop/target/debug/tandem"
CYCLES=${1:-5}
[ -x "$APP" ] || { echo "smoke-start: no debug build at $APP (run ./scripts/build.sh dev)"; exit 2; }

# Senses runs sidekick.mjs from the repo or from a bundled copy under desktop/target, so: any sidekick.mjs under $ROOT.
PATTERN="$APP|$ROOT/.*sidekick\.mjs|tandem_brain\.main"
ours() { pgrep -f "$PATTERN" | wc -l | tr -d ' '; }
listen_port() { lsof -nP -a -p "$1" -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR>1 {sub(/.*:/, "", $9); print $9; exit}'; }
refuses() { [ "$(curl -s -o /dev/null -w '%{http_code}' "127.0.0.1:$1/health")" = 401 ]; }

before=$(ours)
echo "smoke-start: $before matching processes before, $CYCLES cycles"
for i in $(seq "$CYCLES"); do
  tmp=$(mktemp -d)
  echo '{"onboarded":true,"setupVersion":2,"voice":false}' > "$tmp/sidekick.json"
  TANDEM_DATA_DIR="$tmp" "$APP" > "$tmp/app.log" 2>&1 &
  app=$!
  disown "$app"  # bash would print a "Terminated" line when it is quit
  brain='' senses='' bp='' sp=''
  for _ in $(seq 120); do
    sleep 0.25
    [ -z "$brain" ] && brain=$(pgrep -f "python.* -m tandem_brain.main" | while read -r p; do lsof -nP -a -p "$p" -iTCP -sTCP:LISTEN >/dev/null 2>&1 && echo "$p"; done | head -1)
    [ -z "$senses" ] && senses=$(pgrep -P "$app" -f "sidekick\.mjs" | head -1)
    [ -n "$brain" ] && bp=$(listen_port "$brain")
    [ -n "$senses" ] && sp=$(listen_port "$senses")
    [ -n "$bp" ] && [ -n "$sp" ] && refuses "$bp" && refuses "$sp" && break
  done
  if [ -z "$bp" ] || [ -z "$sp" ] || ! refuses "$bp" || ! refuses "$sp"; then
    echo "cycle $i: FAIL start (brain=${brain:-none} port=${bp:-none}, senses=${senses:-none} port=${sp:-none})"; tail -5 "$tmp/app.log"
    kill -TERM "$app" 2>/dev/null; exit 1
  fi
  uv=$(ps -o ppid= -p "$brain" | tr -d ' ')
  pids="$app $brain $uv $senses"
  t0=$(date +%s)
  kill -TERM "$app"
  alive() { for p in $pids; do kill -0 "$p" 2>/dev/null && echo "$p"; done; }
  for _ in $(seq 40); do sleep 0.25; [ -z "$(alive)" ] && break; done
  left=$(alive) after=$(ours)
  if [ -n "$left" ] || [ "$after" -gt "$before" ]; then
    echo "cycle $i: FAIL quit, still running: ${left:-none} ($after matching processes, began with $before)"; pgrep -fl "$PATTERN"
    exit 1
  fi
  echo "cycle $i: ok (brain :$bp and senses :$sp refused a call without token; all gone after quit, $(( $(date +%s) - t0 )) s)"
  rm -rf "$tmp"
done
echo "smoke-start: $CYCLES/$CYCLES clean"
