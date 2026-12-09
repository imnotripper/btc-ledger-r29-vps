# POST-R31 pipeline — BTC Ledger

Automatic follow-through for when the R31 lexicographic DP on the VPS
exits (Bro's instruction, 2026-12-10 05:05 + 05:18 WIB). R31 itself is
never touched while it runs. The pipeline only **prepares and reports** —
any submission is decided and executed by the main agent after its own
grade-local verification.

## What each piece does

| File | Role |
|---|---|
| `post-r31.sh` | Wrapper. Waits for R31 to exit (pid dead or `dp32 DONE`/`dp32 ABORTED` in `runs/R31.log`, +60 s settle), then runs the phases below in order. Idempotent: a finished flow leaves `rounds/post31-finalized.json`; re-running is a no-op. |
| `extract31.mjs` | Scores every state of R31's final checkpoint (`rounds/r31-ckpt-R31-288.bin`, sha256-checked against the manifest) with the engine's `flatTerminal`, reconstructs the top 300 paths from `rounds/r31-bp-R31.bin`, re-scores each **exactly** with the ported `fastEval` (mismatches discarded), keeps paths with exact score ≥ 1.4294 **and** ≥ 5 steps structurally different from R18, dedupes, writes the top 20 to `rounds/post31-seeds.json` (+ stats in `rounds/post31-extract.json`). |
| `polish31.mjs` + `polish-worker31.mjs` | LNS + fine pct annealing (integer pct 20..100, jitter ±1..±3, window LNS, order toggle) over the seeds, up to 8 workers in parallel, ~3M evals / 1800 s per seed by default. **Early-stop:** the moment any candidate reaches the WIN bar, the worker raises `rounds/post31-stop.flag` and all workers stop. Never returns worse than a seed. Writes `rounds/post31-polish-best.json` + per-seed files. Also hosts `--finalize` (routing below). |
| `microsweep31.mjs` | **Layer A** — runs only when polish's best lands in (R18, cluster]. One exhaustive micro-sweep from that best schedule: every 1-order pct change (20..100), every pair jitter (deltas −3..3, clamped), every single/same-step-pair delete, and single inserts at every free (step, asset) slot (buy/sell × pct {25,50,70,100}). Parallel across 8 processes, early-stop at the WIN bar. Inserts are ETH/SOL/RAY only: sim.ts drives the strategy.ts bot rather than arbitrary schedules, and the kit dataset contains only ETH/SOL/RAY candles — there is no data for any other asset in this window. Output: `rounds/post31-microsweep.json`. |
| `crossover31.mjs` | **Layer B** — runs only when polish never beat R18. Block crossover: R18 backbone with contiguous 8–48-step blocks replaced by blocks of the top-3 extracted seeds and the R30 tie schedule (240 children, incl. a pure-R18 control), then a short LNS/pct-annealing pass on the best children. Wall cap ~15 min on 8 cores. Output: `rounds/post31-crossover.json`. Best is ≥ R18 by construction. |

All scorers are the engine's exact `fastEval` ported from `optimize32.ts`
(validated: R18 = 1429528558576, tie = 1429528558583 / final
1437163458941 / DD 5312 ppm, to the pico).

## Arming (on the VPS, while R31 is still running)

Use a **separate clone** for the pipeline code — do NOT checkout the
branch inside the live repo, whose working tree the reporter commits
`progress/` from on `main`:

```bash
cd ~
git clone https://github.com/imnotripper/btc-ledger-r29-vps.git btc-post31-src
cd btc-post31-src && git checkout post-r31
nohup bash post31/post-r31.sh ~/btc-ledger-r29-vps >> ~/post31-arm.log 2>&1 &
```

(Adjust the last argument if the live clone lives at a different path.)
The wrapper waits on its own; nothing else needs to be started. It
reports exclusively through the existing channels: lines appended to
`runs/R31.log` (mirrored by the reporter into `progress/status.txt`) and
`rounds/r31-best.json` (mirrored to `progress/best-R31.json`).

## Outcome lines in progress/status.txt — what they mean

- `dp32 BEST POST31 score=<s> final=<f> phase=<polish|microsweep|crossover>`
  — a phase found a candidate **≥ 1429528558584** (strictly above the
  …583 cluster). `runs/R31-work/rounds/r31-best.json` is written in the
  engine format. **Main agent:** fetch it, grade-local, submit.
- `dp32 BEST POST31: engine already wrote r31-best.json`
  — R31 itself won; the pipeline stood down. Same main-agent follow-up.
- `dp32 BEST POST31-CANDIDATE score=<s> final=<f> phase=<extract|polish|microsweep|crossover>`
  — no WIN, but the best candidate across all phases is **strictly
  above R18** (…577–…583 range). Written to
  `runs/R31-work/rounds/post31-candidate.json` and copied once to
  `progress/post31-candidate.json`. This is Bro's climb-into-the-cluster
  candidate (prize-split / DQ anticipation) — **main agent decides**;
  nothing is auto-submitted.
- `dp32 DONE POST31 FINAL: no candidate above R18 — R18 stands`
  — clean stop. Per-phase bests are in
  `runs/R31-work/rounds/post31-summary.json`. R18 (1429528558576) remains
  the live entry; no polish output is used.
- `dp32 DONE POST31: seeds=<n> polish_best=<s> ...` — informational
  mid-flow line from the polish phase (not a final verdict).
- `dp32 DONE POST31: EXTRACT ERROR — R18 stands` — extraction failed
  (missing/corrupt checkpoint or backpointers); nothing was polished.

## Phase order (fixed)

engine-best check → extract → (0 seeds → finalize) → polish →
polish best in (R18, …583] → microsweep → polish best ≤ R18 →
crossover → finalize. Microsweep and crossover never both run.
