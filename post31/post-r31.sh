#!/usr/bin/env bash
# post-r31.sh — POST-R31 automatic pipeline wrapper (BTC Ledger).
#
# Waits for the R31 DP on Bro's VPS to exit, then runs the post-R31 flow
# (Bro, 2026-12-10 05:05 + 05:18 WIB):
#   engine-best check -> extract (top-20 diverse terminal paths)
#   -> polish (LNS + fine pct annealing, early-stop at the WIN bar)
#   -> polish best in (R18, cluster]  => Layer A microsweep
#   -> polish best <= R18            => Layer B crossover
#   -> finalize routing (polish31.mjs --finalize):
#        any phase >= 1429528558584  -> rounds/r31-best.json (WIN)
#        best phase > R18            -> rounds/post31-candidate.json
#                                       (+ copy in <repo-root>/progress/)
#        nothing above R18           -> FINAL DONE line, R18 stands
# All outcome lines land in runs/R31.log, which the existing reporter
# mirrors into progress/status.txt (and progress/best-R31.json when a
# WIN file appears). This script never submits anything.
#
# Usage (on the VPS):
#   bash post-r31.sh [REPO_ROOT]
# REPO_ROOT defaults to ~/btc-ledger-r29-vps — the LIVE repo clone whose
# runs/R31-work/ holds the running R31. The script cds there itself.
# The .mjs files are taken from this script's own directory.
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="${1:-$HOME/btc-ledger-r29-vps}"
cd "$ROOT" || { echo "post-r31: cannot cd to $ROOT" >&2; exit 1; }
ROOT="$PWD"
LOGF="$ROOT/runs/R31.log"
WORK="$ROOT/runs/R31-work"
ROUNDS="$WORK/rounds"

R18=1429528558576
CLUSTER=1429528558583

log_line() { echo "$1" >> "$LOGF"; }
run_work() { ( cd "$WORK" && node "$@" >> "$LOGF" 2>&1 ); }
json_score() { # $1=file $2=key — prints the integer score or 0
  node -e 'const fs=require("fs");try{const o=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const v=o[process.argv[2]];console.log(v==null?"0":String(v))}catch(e){console.log(0)}' "$1" "$2" 2>/dev/null || echo 0
}

# Idempotency: a completed flow leaves rounds/post31-finalized.json.
if [ -f "$ROUNDS/post31-finalized.json" ]; then
  echo "post-r31: post31-finalized.json already exists — flow already ran; nothing to do"
  exit 0
fi

# --- wait for R31 to exit ---------------------------------------------------
while true; do
  alive=0
  if [ -f "$ROOT/runs/R31.pid" ]; then
    pid="$(cat "$ROOT/runs/R31.pid" 2>/dev/null || echo "")"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then alive=1; fi
  fi
  done_line=0
  if [ -f "$LOGF" ] && grep -qE "dp32 DONE|dp32 ABORTED" "$LOGF"; then done_line=1; fi
  if [ "$alive" -eq 0 ] || [ "$done_line" -eq 1 ]; then break; fi
  sleep 120
done
# Let the engine's own terminal phase finish writing checkpoints/best.
sleep 60

if [ -f "$ROUNDS/post31-finalized.json" ]; then
  echo "post-r31: post31-finalized.json appeared while waiting — flow already ran; nothing to do"
  exit 0
fi

# --- engine already won? ------------------------------------------------------
if [ -f "$ROUNDS/r31-best.json" ]; then
  log_line "dp32 BEST POST31: engine already wrote r31-best.json"
  echo "post-r31: engine already wrote r31-best.json — nothing to do"
  exit 0
fi

# --- stage the scripts into the work dir --------------------------------------
for f in extract31.mjs polish31.mjs polish-worker31.mjs microsweep31.mjs crossover31.mjs; do
  if [ ! -f "$WORK/$f" ]; then
    cp "$SCRIPT_DIR/$f" "$WORK/$f" || { echo "post-r31: cannot copy $f into $WORK" >&2; exit 1; }
  fi
done

# --- extract seeds --------------------------------------------------------------
run_work extract31.mjs
if [ ! -f "$ROUNDS/post31-seeds.json" ]; then
  log_line "dp32 DONE POST31: EXTRACT ERROR — R18 stands"
  echo "post-r31: extraction produced no seeds file — see runs/R31.log" >&2
  exit 1
fi
nseeds="$(node -e 'const fs=require("fs");try{const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));console.log(Array.isArray(a)?a.length:0)}catch(e){console.log(0)}' "$ROUNDS/post31-seeds.json")"
if [ "$nseeds" = "0" ]; then
  run_work polish31.mjs --finalize
  echo "post-r31: 0 seeds passed the filter — finalized (R18 stands unless the terminal layer held a candidate)"
  exit 0
fi

# --- polish (early-stops itself at the WIN bar) ---------------------------------
run_work polish31.mjs
polish_best="$(json_score "$ROUNDS/post31-polish-best.json" score_pbtc)"

# --- Layer A / Layer B ------------------------------------------------------------
if [ "$polish_best" -gt "$CLUSTER" ]; then
  echo "post-r31: polish reached the WIN bar ($polish_best) — skipping Layer A/B"
elif [ "$polish_best" -gt "$R18" ]; then
  echo "post-r31: polish best $polish_best in (R18, cluster] — running Layer A microsweep"
  run_work microsweep31.mjs --seed "$ROUNDS/post31-polish-best.json"
else
  echo "post-r31: polish best $polish_best <= R18 — running Layer B crossover"
  run_work crossover31.mjs
fi

# --- finalize routing -------------------------------------------------------------
run_work polish31.mjs --finalize
echo "post-r31: flow finished — see progress/status.txt (reporter) and $ROUNDS/post31-summary.json"
exit 0
