#!/usr/bin/env bash
# run-vps.sh — BTC Ledger ROUND 29 VPS launcher + progress reporter.
#
#   bash run-vps.sh A    config A: width cap 250,000 (keep-all frontier)
#   bash run-vps.sh B    config B: width cap 2,000,000 (hard cap)
#   bash run-vps.sh P    config P: width cap 2,000,000, PARALLEL engine
#                        (optimize31, worker_threads) under nice -n 10
#                        with WORKERS_P workers — replaces config B.
#   bash run-vps.sh R31  config R31: ROUND 31 lexicographic DP
#                        (optimize32, sequential): DD lock 5312 ppm +
#                        final-maximal culling, dual seed R18 + R30
#                        tie; width cap 250,000 like A, budget 2880
#                        min so one launch spans to the deadline.
#                        Launch ONLY when config A has ended or died
#                        (one sequential DP at a time on this box).
#
# Each launch starts the DP in the background with nohup (it survives
# logout / tmux close) inside its OWN work copy of the package
# (runs/<cfg>-work/), so configs A and B never share backpointer,
# checkpoint, log or best files. Console output goes to runs/<cfg>.log.
#
# The first launch also starts a single shared REPORTER loop
# (runs/reporter.pid). Every 15 minutes it mirrors the tail of each
# run log, the checkpoint manifests and any r29-best.json into
# progress/, commits and git-pushes them — that folder is how the main
# agent follows the runs. A failed push is logged and retried on the
# next cycle; the reporter never touches the DP processes.
#
# Internal: `bash run-vps.sh __reporter` runs the reporter loop in the
# foreground (the wrapper starts it under nohup; do not call directly).
set -u
cd "$(dirname "$0")"
ROOT="$PWD"

reporter_loop() {
  # Repo-local git identity, only if unset (commits are the progress
  # channel; never prompt, never fail the loop over git).
  git config user.name  >/dev/null 2>&1 || git config user.name  "imnotripper"       || true
  git config user.email >/dev/null 2>&1 || git config user.email "imnotripper@gmail.com" || true
  echo "[reporter] loop started $(date -Is), cycle = 900s"
  while true; do
    mkdir -p progress
    {
      echo "BTC Ledger R29 progress — updated $(date -Is)"
      for c in A B P R31; do
        echo "== config $c =="
        if [ -f "runs/$c.log" ]; then
          tail -n 300 "runs/$c.log" > "progress/$c.log.tail"
          grep -E "dp29 bnd|dp32 bnd" "runs/$c.log" | tail -n 1 || echo "(no boundary lines yet)"
          grep -E "SUCCESS|dp29 BEST|dp32 BEST|ABORT|FATAL|SMOKE DONE|dp29 DONE|dp32 DONE" "runs/$c.log" | tail -n 2 || true
        else
          echo "(not launched)"
        fi
        m="runs/$c-work/rounds/r29-ckpt-manifest-$c.json"
        [ -f "$m" ] && cp "$m" "progress/manifest-$c.json"
        m31="runs/$c-work/rounds/r31-ckpt-manifest-$c.json"
        [ -f "$m31" ] && cp "$m31" "progress/manifest-$c.json"
        b="runs/$c-work/rounds/r29-best.json"
        if [ -f "$b" ]; then
          cp "$b" "progress/best-$c.json"
          echo "*** r29-best.json EXISTS for config $c — score above the submit bar ***"
        fi
        b31="runs/$c-work/rounds/r31-best.json"
        if [ -f "$b31" ]; then
          cp "$b31" "progress/best-$c.json"
          echo "*** r31-best.json EXISTS for config $c — WIN CONDITION met (beats the rank-1 cluster) ***"
        fi
      done
    } > progress/status.txt.tmp 2>/dev/null
    mv progress/status.txt.tmp progress/status.txt
    git add progress >/dev/null 2>&1 || true
    if ! git diff --cached --quiet >/dev/null 2>&1; then
      git commit -m "r29 progress $(date -u +%FT%TZ)" >/dev/null 2>&1 \
        || echo "[reporter] commit failed $(date -Is) — will retry next cycle"
    fi
    # Push every cycle, even with no new commit: this is also the retry
    # for a push that failed after its commit landed.
    if timeout 120 git push > runs/.push.out 2>&1; then
      echo "[reporter] push ok $(date -Is)"
    else
      echo "[reporter] push FAILED $(date -Is) — will retry next cycle; git said:"
      tail -n 3 runs/.push.out || true
    fi
    sleep 900
  done
}

if [ "${1:-}" = "__reporter" ]; then
  reporter_loop
  exit 0
fi

CFG="${1:-}"
# --- config P CPU policy (EDIT ME) ---------------------------------------
# Bro has previously received a provider fair-use warning for sustained
# 100% CPU on this VPS. Config P therefore runs under `nice -n 10` with
# WORKERS_P worker threads: config A (1 core) + P (~WORKERS_P cores)
# keeps total sustained load around 6/8 cores ≈ 75% max, typically less.
# If the provider complains, lower WORKERS_P to 3-4 and relaunch P (its
# checkpoints do NOT depend on the worker count — see RUNBOOK "Swap B → P").
WORKERS_P=5
case "$CFG" in
  A) CAP=250000;  MINUTES=1440; RSS=2048 ;;
  B) CAP=2000000; MINUTES=2880; RSS=5120 ;;
  P) CAP=2000000; MINUTES=2880; RSS=5120 ;;
  R31) CAP=250000; MINUTES=2880; RSS=2048 ;;
  *) echo "usage: bash run-vps.sh A|B|P|R31" >&2; exit 2 ;;
esac

WORK="runs/$CFG-work"
LOGF="runs/$CFG.log"
PIDF="runs/$CFG.pid"
mkdir -p runs progress

# --- launch the DP ------------------------------------------------------
if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF")" 2>/dev/null; then
  echo "config $CFG already running (pid $(cat "$PIDF")) — not launching twice"
else
  if [ ! -d "$WORK" ]; then
    mkdir -p "$WORK/rounds"
    # Standalone copy of the package runtime, so A and B get fully
    # separate rounds/ trees (backpointers can grow to GBs on B).
    # The three reference schedules MUST ride along: validate() reads
    # them from <workdir>/rounds/ before any mode is allowed to run.
    cp optimize30.js optimize30.ts sim.ts strategy.ts main.ts "$WORK/"
    if [ "$CFG" = "P" ]; then
      # The parallel engine ships alongside; optimize31.js spawns its
      # workers from its own file, so no extra worker file is needed.
      cp optimize31.js optimize31.ts "$WORK/"
    fi
    if [ "$CFG" = "R31" ]; then
      # The R31 lexicographic engine (sequential, optimize30 lineage).
      cp optimize32.js optimize32.ts "$WORK/"
    fi
    cp rounds/r4-best.json rounds/r6-best.json rounds/r10-best.json rounds/r31-tie.json "$WORK/rounds/"
    cp -r u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit "$WORK/"
  fi
  echo "[run-vps] launching config $CFG: widthCap=$CAP minutes=$MINUTES rssCeiling=${RSS}MB tag=$CFG at $(date -Is)" >> "$LOGF"
  if [ "$CFG" = "P" ]; then
    ( cd "$WORK" && nohup env DP29_TAG="$CFG" nice -n 10 node optimize31.js dp31 5312 "$CAP" "$MINUTES" "$RSS" "$WORKERS_P" >> "$ROOT/$LOGF" 2>&1 & echo $! > "$ROOT/$PIDF" )
  elif [ "$CFG" = "R31" ]; then
    ( cd "$WORK" && nohup env DP32_TAG="$CFG" node optimize32.js dp32 5312 "$CAP" "$MINUTES" "$RSS" >> "$ROOT/$LOGF" 2>&1 & echo $! > "$ROOT/$PIDF" )
  else
    ( cd "$WORK" && nohup env DP29_TAG="$CFG" node optimize30.js dp29 5312 "$CAP" "$MINUTES" "$RSS" >> "$ROOT/$LOGF" 2>&1 & echo $! > "$ROOT/$PIDF" )
  fi
  echo "config $CFG launched (pid $(cat "$PIDF")); log: $LOGF"
fi

# --- reporter (single instance, shared by both configs) ----------------
RPIDF="runs/reporter.pid"
if [ -f "$RPIDF" ] && kill -0 "$(cat "$RPIDF")" 2>/dev/null; then
  echo "reporter already running (pid $(cat "$RPIDF"))"
else
  nohup bash run-vps.sh __reporter >> runs/reporter.log 2>&1 &
  echo $! > "$RPIDF"
  echo "reporter launched (pid $(cat "$RPIDF")); log: runs/reporter.log"
fi
