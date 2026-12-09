// polish31.mjs — POST-R31 polish driver + cross-phase finalize.
//
// Run from INSIDE runs/R31-work/.
//   node polish31.mjs [--evals 3000000] [--seconds 1800] [--workers 8]
//                     [--seeds rounds/post31-seeds.json]
//     Reads rounds/post31-seeds.json, spawns up to --workers
//     polish-worker31.mjs processes round-robin over the seeds (workers
//     early-stop via rounds/post31-stop.flag the moment any candidate
//     reaches the WIN bar), aggregates rounds/post31-polish-<i>.json,
//     writes rounds/post31-polish-best.json + rounds/post31-summary.json.
//     A best >= WIN_SCORE also writes rounds/r31-best.json (engine format)
//     and prints `dp32 BEST POST31 ... phase=polish`.
//   node polish31.mjs --finalize
//     Cross-phase outcome routing (Bro, 2026-12-10 05:18 WIB): if no
//     phase reached the WIN bar but some phase's best is strictly above
//     R18, write rounds/post31-candidate.json (+ a copy in
//     <repo-root>/progress/) and print `dp32 BEST POST31-CANDIDATE ...`;
//     if nothing beat R18, print the FINAL DONE line. Always refreshes
//     rounds/post31-summary.json with per-phase bests and stamps
//     rounds/post31-finalized.json.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";

const R18_SCORE = 1429528558576n;
const WIN_SCORE = 1429528558584n; // strictly above the …583 cluster
const repoDir = new URL(".", import.meta.url).pathname;
const ROUNDS = `${repoDir}/rounds`;

function argVal(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : dflt;
}
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const lexCmp = (aScore, aFinal, bScore, bFinal) =>
  aScore !== bScore ? (aScore > bScore ? 1 : -1) : aFinal !== bFinal ? (aFinal > bFinal ? 1 : -1) : 0;

// ---------------------------------------------------------------------------
// --finalize: cross-phase routing.
// ---------------------------------------------------------------------------
if (process.argv.includes("--finalize")) {
  const phases = {};   // name -> {best_score, best_final} | null
  const sources = {};  // name -> full best entry (with schedule) | null

  const extract = readJson(`${ROUNDS}/post31-extract.json`);
  const seedList = readJson(`${ROUNDS}/post31-seeds.json`);
  if (Array.isArray(seedList) && seedList.length) {
    const b = seedList[0];
    phases.extract = { best_score: b.score_pbtc, best_final: b.final_pbtc };
    sources.extract = { ...b, phase: "extract" };
  } else if (extract) {
    phases.extract = { best_score: extract.terminal_best, best_final: extract.terminal_best_final };
    sources.extract = null; // terminal state has no reconstructable schedule here
  } else phases.extract = null;

  const polishBest = readJson(`${ROUNDS}/post31-polish-best.json`);
  phases.polish = polishBest ? { best_score: polishBest.score_pbtc, best_final: polishBest.final_pbtc } : null;
  sources.polish = polishBest ? { ...polishBest, phase: "polish" } : null;

  const micro = readJson(`${ROUNDS}/post31-microsweep.json`);
  phases.microsweep = micro?.best ? { best_score: micro.best.score_pbtc, best_final: micro.best.final_pbtc } : null;
  sources.microsweep = micro?.best ? { ...micro.best, phase: "microsweep" } : null;

  const xover = readJson(`${ROUNDS}/post31-crossover.json`);
  phases.crossover = xover?.best ? { best_score: xover.best.score_pbtc, best_final: xover.best.final_pbtc } : null;
  sources.crossover = xover?.best ? { ...xover.best, phase: "crossover" } : null;

  const engineBest = readJson(`${ROUNDS}/r31-best.json`);
  let verdict, candidate = null;
  if (engineBest) {
    verdict = "WIN";
  } else {
    let bestSrc = null;
    for (const name of ["extract", "polish", "microsweep", "crossover"]) {
      const s = sources[name];
      if (!s) continue;
      const sc = BigInt(s.score_pbtc), fi = BigInt(s.final_pbtc);
      if (sc <= R18_SCORE) continue;
      if (!bestSrc || lexCmp(sc, fi, BigInt(bestSrc.score_pbtc), BigInt(bestSrc.final_pbtc)) > 0) bestSrc = s;
    }
    if (bestSrc) {
      candidate = {
        score_pbtc: bestSrc.score_pbtc, final_pbtc: bestSrc.final_pbtc,
        dd_ppm: bestSrc.dd_ppm, trades: bestSrc.trades, fees_pbtc: bestSrc.fees_pbtc,
        schedule: bestSrc.schedule, phase: bestSrc.phase,
      };
      writeFileSync(`${ROUNDS}/post31-candidate.json`, JSON.stringify(candidate, null, 2));
      const progressDir = `${repoDir}/../../progress`;
      try {
        mkdirSync(progressDir, { recursive: true });
        writeFileSync(`${progressDir}/post31-candidate.json`, JSON.stringify(candidate, null, 2));
      } catch (e) { console.error(`finalize: progress copy failed: ${e.message}`); }
      console.log(`dp32 BEST POST31-CANDIDATE score=${candidate.score_pbtc} final=${candidate.final_pbtc} phase=${candidate.phase}`);
      verdict = "CANDIDATE";
    } else {
      console.log("dp32 DONE POST31 FINAL: no candidate above R18 — R18 stands");
      verdict = "NO WIN";
    }
  }
  const summary = {
    verdict,
    bar_win: WIN_SCORE.toString(), r18: R18_SCORE.toString(),
    phases: {
      extract: phases.extract, polish: phases.polish,
      microsweep: phases.microsweep, crossover: phases.crossover,
    },
    candidate: candidate ? { score_pbtc: candidate.score_pbtc, final_pbtc: candidate.final_pbtc, phase: candidate.phase } : null,
    engine_best: engineBest ? { score_pbtc: engineBest.score_pbtc, final_pbtc: engineBest.final_pbtc } : null,
    finished_at: new Date().toISOString(),
  };
  writeFileSync(`${ROUNDS}/post31-summary.json`, JSON.stringify(summary, null, 2));
  writeFileSync(`${ROUNDS}/post31-finalized.json`, JSON.stringify({ verdict, finished_at: summary.finished_at }, null, 2));
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Polish driver.
// ---------------------------------------------------------------------------
const EVALS = argVal("--evals", "3000000");
const SECONDS = argVal("--seconds", "1800");
const WORKERS = Number(argVal("--workers", "8"));
const SEEDS_PATH = argVal("--seeds", `${ROUNDS}/post31-seeds.json`);

const seeds = JSON.parse(readFileSync(SEEDS_PATH, "utf8"));

function finish(perSeed) {
  let bestEntry = null, polishBest = 0n;
  for (const r of perSeed) {
    if (!r) continue;
    const sc = BigInt(r.best.score_pbtc), fi = BigInt(r.best.final_pbtc);
    if (!bestEntry || lexCmp(sc, fi, BigInt(bestEntry.score_pbtc), BigInt(bestEntry.final_pbtc)) > 0) {
      bestEntry = { ...r.best };
    }
    if (sc > polishBest) polishBest = sc;
  }
  if (bestEntry) writeFileSync(`${ROUNDS}/post31-polish-best.json`, JSON.stringify(bestEntry, null, 2));
  const win = bestEntry !== null && BigInt(bestEntry.score_pbtc) >= WIN_SCORE;
  if (win) {
    const b = bestEntry;
    writeFileSync(`${ROUNDS}/r31-best.json`, JSON.stringify({
      score_pbtc: b.score_pbtc, final_pbtc: b.final_pbtc, dd_ppm: b.dd_ppm,
      trades: b.trades, fees_pbtc: b.fees_pbtc, schedule: b.schedule,
    }, null, 2));
    console.log(`dp32 BEST POST31 score=${b.score_pbtc} final=${b.final_pbtc} phase=polish`);
  }
  writeFileSync(`${ROUNDS}/post31-summary.json`, JSON.stringify({
    seeds: seeds.length, polish_best: polishBest.toString(), bar_win: WIN_SCORE.toString(),
    verdict: win ? "WIN" : "NO WIN",
    phases: { polish: bestEntry ? { best_score: bestEntry.score_pbtc, best_final: bestEntry.final_pbtc } : null },
    per_seed: perSeed.map((r) => r ? {
      seed_index: r.seed_index, seed_score: r.seed_score,
      best_score: r.best.score_pbtc, best_final: r.best.final_pbtc,
      best_dd_ppm: r.best.dd_ppm, best_trades: r.best.trades, evals: r.evals,
    } : null),
    finished_at: new Date().toISOString(),
  }, null, 2));
  console.log(`dp32 DONE POST31: seeds=${seeds.length} polish_best=${polishBest} bar=${WIN_SCORE} verdict=${win ? "WIN" : "NO WIN"}`);
}

if (!Array.isArray(seeds) || seeds.length === 0) {
  finish([]);
  process.exit(0);
}

const nWorkers = Math.max(1, Math.min(WORKERS, seeds.length));
const groups = Array.from({ length: nWorkers }, () => []);
seeds.forEach((_, i) => groups[i % nWorkers].push(i));
console.log(`polish31: ${seeds.length} seeds over ${nWorkers} workers, evals/seed=${EVALS}, seconds/seed=${SECONDS}`);

const workerPath = new URL("./polish-worker31.mjs", import.meta.url).pathname;
await Promise.all(groups.map((idxs, w) => new Promise((resolve) => {
  if (!idxs.length) return resolve();
  const child = spawn(process.execPath, [workerPath,
    "--seeds", SEEDS_PATH, "--indices", idxs.join(","),
    "--evals", EVALS, "--seconds", SECONDS,
  ], { stdio: "inherit" });
  child.on("error", (e) => { console.error(`polish31: worker ${w} spawn error: ${e.message}`); resolve(); });
  child.on("exit", (code) => { if (code !== 0) console.error(`polish31: worker ${w} exited ${code}`); resolve(); });
})));

const perSeed = [];
for (let i = 0; i < seeds.length; i++) {
  const p = `${ROUNDS}/post31-polish-${i}.json`;
  if (!existsSync(p)) { console.error(`polish31: missing result for seed ${i}`); perSeed.push(null); continue; }
  perSeed.push(JSON.parse(readFileSync(p, "utf8")));
}
finish(perSeed);
