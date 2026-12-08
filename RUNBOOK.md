# BTC Ledger — ROUND 29 VPS Runbook

## ROUND 31 (R31) — lexicographic DP (added 2026-12-08)

R31 (`optimize32.js`, config name `R31`) is the successor search to
config A: same engine and width (250,000), but the frontier is culled
**final-maximal under a hard DD lock** (DD ≤ 5312 ppm pruned at the
transition level; culling ranks terminal value only, with peak/ratio
kept as a Pareto guard) and the search is seeded with BOTH R18 and the
R30 tie schedule, so its result can never end below the known tie
(score 1429528558583, final 1437163458941). It writes
`rounds/r31-best.json` **only** when a schedule beats the rank-1
cluster: score above 1429528558583, or that score with a higher final.
Design + local validation: `rounds/r31-validation.md` in the bot repo
(gates: validate 3/3, fdtest bit-exact, width-1000 full run reached
the tie exactly, resume == continuous proven).

**When to launch:** only when config A has ended or died — one
sequential DP at a time on this box (A + R31 together would halve
both and blow the CPU budget).

**Launch (from the repo root, after `git pull`):**

```sh
kill $(cat runs/reporter.pid) 2>/dev/null; bash run-vps.sh R31
```

(The `kill` restarts the reporter with the new script so it mirrors
R31's `r31-best.json` and manifest; the launch itself starts the
reporter if none is running.) Equivalent raw command inside
`runs/R31-work/`:
`DP32_TAG=R31 node optimize32.js dp32 5312 250000 2880 2048`.
Note the budget: **2880 min (48 h)** — one launch is meant to span
the whole remaining window; checkpoints every 24 boundaries make a
resume cheap if it still stops early.

**Expected pace / size:** ~7.5–12.5 min per boundary (config A's
observed pace at the same width), ~36–60 h for all 288 boundaries,
peak RSS ~1.5 GB (ceiling 2048 MB), backpointer file a few hundred MB
(boundaries × width × 8 B + seed chains). Log lines read
`dp32 bnd N/288: … seed(e/d/i)=… tie(e/d/i)=…` — both seeds must sum
to N at every boundary.

**Resume** (after a budget stop / kill / reboot; work copy and
backpointer file must still exist):

```sh
cd runs/R31-work && nohup env DP32_TAG=R31 node optimize32.js dp32resume 5312 250000 2880 2048 >> ../R31.log 2>&1 &
```

**Result:** the reporter mirrors `runs/R31-work/rounds/r31-best.json`
to `progress/best-R31.json` (and prints a `*** WIN CONDITION met ***`
line) within 15 minutes of the run finishing; fetch it from the repo.
No file = no win — the run's last log lines (`dp32 BEST terminal: …`)
say what it reached. As with R29, the in-run grade-local confirmation
will log a failure on the VPS (no kit CLI in this package) — expected
and non-fatal; any `r31-best.json` is re-graded locally before use.

## Round 29 design (the original runbook follows)

**What this is.** Round 29 of the BTC Ledger optimizer: R28's flat-memory /
disk-backed DP (proven design, converged on the incumbent exactly at width
55,000 with a 20-value pct grid), re-run with a genuinely expanded search
space:

- **FULL pct grid** — every integer 20..100 (81 values; R28 searched only 20).
- **Adaptive width** — each layer keeps ALL post-dominance states up to a
  hard cap; the peak-aware Pareto rank-cull fires only above the cap.
- Everything else is R28 verbatim: exact-key dominance, DD cap 5312 ppm,
  R18 seed protection (exact/dominated/injected per boundary), disk
  backpointers, layer checkpoints every 24 boundaries with round-trip
  verification, `validate()` + `fdtest` gates before any searching.

**The bar.** Incumbent R18 (live entry) = **1.429528558576**. A result only
matters if it is **strictly > 1.429528558583**. `r29-best.json` is written
*only* when a run clears that bar.

**The configs** (A launched first; B was launched with it but is being
replaced by P — see "Swap B → P" below):

| Config | Width cap | Time budget | RSS ceiling | Backpointer file (worst case) |
|---|---|---|---|---|
| A | 250,000 (keep-all) | 1440 min | 2048 MB | ~0.6 GB |
| B | 2,000,000 (hard cap) | 2880 min | 5120 MB | ~4.6 GB |
| P | 2,000,000 (hard cap), parallel engine, 5 workers, `nice -n 10` | 2880 min | 5120 MB | ~4.6 GB |

Config P is `optimize31.js`: the same DP with per-boundary expansion +
dedup/dominance sharded across worker threads (dominance stays exact;
backpointers, checkpoints and the `r29-best.json` rule are unchanged).
Its log lines keep the `dp29` prefix, so the reporter and this runbook's
reading guide apply verbatim.

Assumes a VPS with **8 cores / 8 GB RAM** and **Node.js ≥ 20** (developed
and smoke-tested on Node v24.22.1; check with `node --version`).

---

## Bro's steps (complete list)

```bash
git clone git@github.com:imnotripper/btc-ledger-r29-vps.git
cd <repo-dir>            # the folder the clone created
bash run-vps.sh A
bash run-vps.sh B
```

Done. Each `run-vps.sh` call launches its DP in the background with
`nohup` (it keeps running after logout / terminal close — no tmux session
needs to stay open) inside its own work copy under `runs/<cfg>-work/`,
logging to `runs/<cfg>.log`. The first call also starts the **reporter**:
every 15 minutes it copies the log tails, checkpoint manifests and any
`r29-best.json` into `progress/`, commits and pushes. **The main agent
monitors the runs through `progress/` in this repo** — nothing else needs
to be sent anywhere.

## Swap B → P

Config B (single-threaded, width cap 2M) progresses at ~55 min per
boundary on this box and cannot finish 288 boundaries before the
deadline. Config P is the same search on the parallel engine. To swap:

```bash
cd <repo-dir>                 # the clone root
git pull                       # brings in optimize31.js + the updated run-vps.sh
kill "$(cat runs/B.pid)"       # stop config B (its checkpoints stay on disk, unused)
bash run-vps.sh P              # launches P in runs/P-work/, log runs/P.log
```

- **CPU policy:** Bro has previously received a provider fair-use
  warning for sustained 100% CPU on this VPS. P is therefore capped at
  **5 workers** (the `WORKERS_P` constant at the top of the P block in
  `run-vps.sh`) and launched under **`nice -n 10`**, so config A
  (1 core) + P (~5 cores) keeps total sustained load around 6/8 cores
  ≈ 75% max, typically less. If the provider complains, lower
  `WORKERS_P` to 3 and relaunch P — that is safe mid-campaign: **P's
  checkpoints do not depend on the worker count** (nothing
  worker-dependent is persisted; worker count only changes how the
  dedup table is sharded in memory). Resume P from its last checkpoint
  after the relaunch (see "Checkpoint / resume", using `dp31resume`).
  One precision: a resumed run always continues from the exact
  sha-verified checkpoint layer, but when shard mid-layer culls have
  fired, which states they discard depends on child arrival order —
  so a resumed run's later trajectory can differ from an uninterrupted
  run's (true for any worker count, including the same one). Both are
  equally valid searches; dominance between culls stays exact. (In
  no-cull regimes resume is bit-identical to continuous — verified.)
- **Config A is untouched by the swap** and keeps running
  single-threaded. A's in-flight run and checkpoints can NOT be taken
  over by the parallel engine (each run owns its backpointer file and
  node-id space) — do not restart A.

Optional, if you want to watch live in tmux instead:

```bash
tmux new -s r29
bash run-vps.sh A && bash run-vps.sh B
tail -f runs/A.log       # Ctrl-B d detaches; the runs continue regardless
```

## Checking status locally

```bash
tail -n 30 runs/A.log                      # or runs/B.log
grep "dp29 bnd" runs/A.log | tail -n 3     # latest boundary lines
cat progress/status.txt                    # reporter's latest summary
tail -n 20 runs/reporter.log               # reporter health (push ok/FAILED)
```

Reading a boundary line:

```
dp29 bnd 137/288: frontierIn=248,913 cand=9,412,555 afterDom=250,402 kept=250,000
  cull=YES (afterDom>250000) midCulls=2 domDiscards=8,033,112 rss=812MB
  seed(e/d/i)=121/0/16 512,340 trans/s elapsed=4021s
```

- `frontierIn` — states entering the boundary; `cand` — transitions that
  passed the DD cap; `afterDom` — states after exact-key dominance;
  `kept` — states carried into the next layer.
- `cull=YES` means `afterDom` exceeded the width cap and the Pareto
  rank-cull fired. `cull=no` means the layer is **exact** (keep-all).
- `seed(e/d/i)` — the R18 seed state was found exact / dominated /
  injected at that many boundaries. The three numbers must always add up
  to the boundary count; if they stop moving, the run is stuck or dead.
- Every 24 boundaries a `dp29 ckpt @ boundary N ... roundTrip=OK` line
  appears and `rounds/r29-ckpt-manifest-<cfg>.json` (in the work copy) is
  rewritten.

Endings to look for in the log:

- `dp29 *** SUCCESS: ... STRICTLY EXCEEDS ...` → a winner exists;
  `r29-best.json` sits in `runs/<cfg>-work/rounds/` and the reporter
  mirrors it to `progress/best-<cfg>.json` within 15 minutes.
- `dp29 BEST terminal: score=...` + `dp29 DONE:` → the run finished all
  288 steps; if no SUCCESS line follows, nothing beat the bar.
- `dp29 ABORT: RSS ... exceeds the ... ceiling` → raise the RSS argument
  (see Launch commands) or accept the smaller config.
- `dp29: time budget exhausted ... (resume from the last checkpoint)` →
  resume, don't restart (below).

## Launch commands (what run-vps.sh actually runs)

From each config's work copy (`runs/<cfg>-work/`), after a one-time copy
of the package runtime files:

```bash
# config A
DP29_TAG=A node optimize30.js dp29 5312 250000  1440 2048
# config B
DP29_TAG=B node optimize30.js dp29 5312 2000000 2880 5120
# config P (parallel engine, nice + worker count — see "Swap B → P")
DP29_TAG=P nice -n 10 node optimize31.js dp31 5312 2000000 2880 5120 5
```

CLI shape: `node optimize30.js dp29 [capPpm] [widthCap] [minutes]
[rssCeilingMB]` — defaults `5312 / 2000000 / 110 / 6144`. Modes:
`validate`, `fdtest`, `dp29`, `dp29r` (same as dp29, logs to
`rounds/r29-restart.log`), `dp29resume`, `ckpttest`.
`optimize31.js` mirrors this as `dp31 / dp31r / dp31resume` with one
extra optional trailing arg: the worker count (default `cpus - 1`).
Env: `DP29_TAG` names the backpointer/checkpoint files; `DP29_STEPS=N`
limits the horizon (smoke tests only).

Recompiling (not needed — `optimize30.js` ships built): the exact command
that produced `optimize29.js` from `optimize29.ts`, reproduced and
verified byte-identical:

```bash
npx tsc optimize30.ts --target es2022 --module es2022 --moduleResolution bundler
```

(tsc prints type errors about missing `@types/node`; it still emits —
that is how the R28 build was made too.) `optimize31.js` was built from
`optimize31.ts` with the identical command.

## Checkpoint / resume

If a run stops mid-way (VPS reboot, OOM kill, budget exhausted), resume
from its last 24-boundary checkpoint — **do not restart from zero**.
From the repo root:

```bash
cd runs/A-work
nohup env DP29_TAG=A node optimize30.js dp29resume 5312 250000 1440 2048 >> ../A.log 2>&1 &
cd ../..
# config B: cd runs/B-work, DP29_TAG=B, args 5312 2000000 2880 5120, >> ../B.log
```

`dp29resume` re-runs `fdtest`, verifies the checkpoint file's sha256
against the manifest on load, truncates the backpointer file to the
manifest offset, and continues. Width cap and capPpm **must** match the
manifest (`width` / `capPpm` fields) or it aborts. Optional pre-flight
proof that checkpointing is sound on this machine (runs ~25 min at width
20,000): `node optimize30.js ckpttest` — the verdict line must say
`RESUME == CONTINUOUS`.

Config P resumes the same way from its own work copy with the parallel
engine (worker count may differ from the original launch — checkpoints
do not depend on it):

```bash
cd runs/P-work
nohup env DP29_TAG=P nice -n 10 node optimize31.js dp31resume 5312 2000000 2880 5120 5 >> ../P.log 2>&1 &
cd ../..
```

Note: `node optimize31.js ckpttest` (width 20,000) is expected to print
a MISMATCH verdict — at that width shard culls fire and the parallel
engine is nondeterministic in the cull regime (two identical continuous
runs also produce different layer hashes; verified 2026-12-07). The
parallel engine's resume soundness was verified in the no-cull regime
instead: at cap 2,000, a 0→48 continuous run and a 24→resume→48 run
produced the identical layer hash, seed accounting and backpointer
offset. The `optimize30.js ckpttest` verdict above remains the gate for
the sequential engine.

## Expected artifacts

Per config, under `runs/<cfg>-work/rounds/`:

- `r29-bp-<cfg>.bin` — backpointers, 8 B per kept state (large; stays on
  the VPS, never committed — `runs/` is gitignored).
- `r29-ckpt-<cfg>-<boundary>.bin` + `r29-ckpt-manifest-<cfg>.json` —
  latest layer checkpoint + manifest (boundary, layer hash, seed
  accounting, `roundTripOk`).
- `r29-best.json` — **only if the final best score > 1429528558583**
  (contains the full winning schedule). Mirrored to
  `progress/best-<cfg>.json` by the reporter.
- `r29.log` — the DP's own log file (same lines as `runs/<cfg>.log`).

In the repo root: `progress/status.txt`, `progress/A.log.tail`,
`progress/B.log.tail`, `progress/P.log.tail`, `progress/manifest-A.json`,
`progress/manifest-B.json`, `progress/manifest-P.json`,
`progress/best-*.json` — committed + pushed by the reporter every
15 minutes.

## Package contents (standalone — no other files needed)

```
optimize30.ts / optimize30.js   the optimizer (source + compiled)
optimize31.ts / optimize31.js   the parallel engine (config P; workers
                                spawn from optimize31.js itself — no
                                separate worker file)
sim.ts                          reference simulator (prelude source lineage)
strategy.ts                     the incumbent R18 strategy (seed + grade target)
main.ts                         entry point used by grade-local confirmation
u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit/
  dataset/manifest.json
  dataset/candles/{BTC,ETH,SOL,RAY}.ndjson.gz   the practice-window data
run-vps.sh                      launcher + reporter (this runbook's commands)
RUNBOOK.md                      this file
.gitignore                      keeps runs/ out of git
rounds/                         output dir for manual (non-wrapper) runs;
  r4-best.json / r6-best.json / r10-best.json — reference schedules that
  validate() must reproduce to the pico before any mode runs (do not delete)
```

The kit CLI is intentionally not included: the terminal phase's
grade-local confirmation will log a failure to run on the VPS, which is
expected and non-fatal — the winning schedule is re-graded on the main
machine before anything is submitted.

## Notes / gotchas

- **Never `git add -A` by hand** — `runs/` holds gigabytes. The reporter
  only ever adds `progress/`.
- If the reporter's pushes keep failing (see `runs/reporter.log`), check
  `git remote -v` and that the VPS SSH key is the one registered on
  GitHub @imnotripper; the loop retries every 15 minutes on its own and
  the DPs are unaffected either way.
- Two configs share the box: if the VPS starts swapping, config B's RSS
  ceiling (5120 MB) aborts it safely at a checkpoint boundary — resume it
  after A finishes rather than raising the ceiling.
- Deadline context: the competition closes **11 Dec 2026, 19:00 WIB**.
  A finished run that finds nothing is still a complete result — the
  incumbent stands.
