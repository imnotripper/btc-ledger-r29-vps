// microsweep31.mjs — POST-R31 Layer A: exhaustive micro-sweep around a
// near-cluster best (runs when polish lands in (R18, cluster]).
// Self-forking: the driver spawns this same file with --worker
// <class>:<shard>:<nshards> to parallelize the move space across cores.
// Early-stop: a candidate >= 1429528558584 raises
// rounds/post31-ms-stop.flag; all workers stop. The best is never worse
// than the seed. Output: rounds/post31-microsweep.json.
//
//   node microsweep31.mjs [--seed rounds/post31-polish-best.json]
//                         [--workers 8] [--no-insert]
//                         [--out rounds/post31-microsweep.json]
// ---------------------------------------------------------------------------
// Exact evaluator core — ported FAITHFULLY from optimize32.ts (BTC Ledger
// R31 engine): loadSteps + flat candle layout + fastEval + conversions.
// Do not approximate: every constant and floor division matches the engine.
// ---------------------------------------------------------------------------
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

const UNIT = 1_000_000_000_000n;
const START_BTC = 1_000_000_000_000n;
const STEP_MS = 900_000;
const ASSETS = ["ETH", "SOL", "RAY"];
const AIDX = new Map(ASSETS.map((a, i) => [a, i]));

const kitDir =
  new URL("./u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit", import.meta.url).pathname;
const repoDir = new URL(".", import.meta.url).pathname;

function loadSeries(symbol) {
  const raw = gunzipSync(readFileSync(`${kitDir}/dataset/candles/${symbol}.ndjson.gz`));
  return raw.toString("utf8").trim().split("\n").map((line) => {
    const r = JSON.parse(line);
    return { t: r.t, o: BigInt(r.o), h: BigInt(r.h), l: BigInt(r.l), c: BigInt(r.c) };
  });
}

function loadSteps() {
  const manifest = JSON.parse(readFileSync(`${kitDir}/dataset/manifest.json`, "utf8"));
  const btc = loadSeries("BTC");
  const btcByT = new Map(btc.map((cd) => [cd.t, cd]));
  const byAsset = new Map();
  for (const a of ASSETS) byAsset.set(a, new Map(loadSeries(a).map((cd) => [cd.t, cd])));
  const steps = [];
  for (let k = 0; k < manifest.window.steps; k++) {
    const closeT = manifest.window.start_ms + (k + 1) * STEP_MS;
    const b = btcByT.get(closeT);
    const step = [];
    if (b !== undefined) {
      for (const a of ASSETS) {
        const ac = byAsset.get(a).get(closeT);
        if (ac !== undefined) {
          step.push({ a: AIDX.get(a), t: closeT, o: (ac.o * UNIT) / b.o, c: (ac.c * UNIT) / b.c });
        }
      }
    }
    steps.push(step);
  }
  return steps;
}

const value = (q, p) => (q * p) / UNIT;
const afterFee = (x) => (x * 9_970n) / 10_000n;

const steps = loadSteps();
const NSTEPS = steps.length;
const stepOff = new Int32Array(NSTEPS);
const stepCnt = new Int32Array(NSTEPS);
let NC = 0;
for (let s = 0; s < NSTEPS; s++) { stepOff[s] = NC; stepCnt[s] = steps[s].length; NC += steps[s].length; }
const cAsset = new Int8Array(NC);
const cOpen = new Array(NC);
const cClose = new Array(NC);
const cT = new Array(NC);
const stepOpenA = [];
const stepCloseA = [];
{
  let gi = 0;
  for (let s = 0; s < NSTEPS; s++) {
    const rowO = [null, null, null];
    const rowC = [null, null, null];
    for (const cd of steps[s]) {
      cAsset[gi] = cd.a; cOpen[gi] = cd.o; cClose[gi] = cd.c; cT[gi] = cd.t;
      rowO[cd.a] = cd.o;
      rowC[cd.a] = cd.c;
      gi += 1;
    }
    stepOpenA.push(rowO);
    stepCloseA.push(rowC);
  }
}
const giOfTA = new Map();
for (let gi = 0; gi < NC; gi++) giOfTA.set(`${cT[gi]}|${cAsset[gi]}`, gi);

function giAt(a, s) {
  if (s < 0 || s >= NSTEPS) return -1;
  const off = stepOff[s];
  for (let k = 0; k < stepCnt[s]; k++) if (cAsset[off + k] === a) return off + k;
  return -1;
}

function stepOfGi(gi) {
  let lo = 0, hi = NSTEPS - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (stepOff[mid] <= gi) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// Final closes per asset (last close seen across all steps) — the
// latestBefore[NSTEPS] of the engine, used by flatTerminal.
const FINAL_CLOSE = [null, null, null];
for (const step of steps) for (const cd of step) FINAL_CLOSE[cd.a] = cd.c;

function flatTerminal(btc, q0, q1, q2, peak, worstE, worstPeak) {
  const lb = FINAL_CLOSE;
  const qs = [q0, q1, q2];
  let finalBtc = btc;
  for (let a = 0; a < 3; a++) {
    if (qs[a] > 0n && lb[a] !== null) finalBtc += afterFee(value(qs[a], lb[a]));
  }
  let pk = peak, we = worstE, wp = worstPeak;
  if (finalBtc > pk) pk = finalBtc;
  if (finalBtc * wp < we * pk) { we = finalBtc; wp = pk; }
  return { score: (finalBtc * we) / wp, finalBtc, ddPpm: ((wp - we) * 1_000_000n) / wp };
}

const _qty = [0n, 0n, 0n];
const _latest = [null, null, null];
const _curve = new Array(NSTEPS + 2);
const _pA = new Int8Array(8);
const _pSide = new Int8Array(8);
const _pSpend = new Array(8).fill(0n);
const _pQty = new Array(8).fill(0n);

function fastEval(decAct, decPct) {
  let btc = START_BTC;
  _qty[0] = 0n; _qty[1] = 0n; _qty[2] = 0n;
  _latest[0] = null; _latest[1] = null; _latest[2] = null;
  let trades = 0;
  let fees = 0n;
  let rejected = 0;
  const perAsset = [0, 0, 0];
  let pN = 0;
  _curve[0] = START_BTC;
  let ci = 1;
  const equity = () => {
    let e = btc;
    for (let a = 0; a < 3; a++) if (_qty[a] > 0n && _latest[a] !== null) e += value(_qty[a], _latest[a]);
    return e;
  };
  for (let s = 0; s < NSTEPS; s++) {
    const opens = stepOpenA[s];
    for (let i = 0; i < pN; i++) {
      const a = _pA[i];
      const open = opens[a];
      if (open === null) continue;
      if (_pSide[i] === 1) {
        const spend = _pSpend[i];
        const af = afterFee(spend);
        const got = (af * UNIT) / open;
        if (got > 0n) {
          fees += spend - af;
          btc -= spend; _qty[a] += got; trades += 1; perAsset[a] += 1;
        } else rejected += 1;
      } else {
        const gross = value(_pQty[i], open);
        const af = afterFee(gross);
        fees += gross - af;
        btc += af;
        _qty[a] -= _pQty[i];
        trades += 1; perAsset[a] += 1;
      }
    }
    pN = 0;
    const off = stepOff[s];
    const cnt = stepCnt[s];
    for (let k = 0; k < cnt; k++) {
      const gi = off + k;
      const a = cAsset[gi];
      _latest[a] = cClose[gi];
      const act = decAct[gi];
      if (act === 0) continue;
      if (decPct[gi] < 20 || decPct[gi] > 100) continue;
      const e = equity();
      const sized = (e * BigInt(decPct[gi])) / 100n;
      if (act === 1) {
        let committed = 0n;
        for (let i = 0; i < pN; i++) if (_pSide[i] === 1) committed += _pSpend[i];
        if (sized > btc - committed || sized <= 0n) { rejected += 1; continue; }
        _pA[pN] = a; _pSide[pN] = 1; _pSpend[pN] = sized; _pQty[pN] = 0n; pN += 1;
      } else {
        const held = _qty[a];
        let promised = 0n;
        for (let i = 0; i < pN; i++) if (_pSide[i] === 2 && _pA[i] === a) promised += _pQty[i];
        let q = (sized * UNIT) / cClose[gi];
        if (q >= held) q = held;
        if (q > held - promised) q = held - promised;
        if (q <= 0n) { rejected += 1; continue; }
        _pA[pN] = a; _pSide[pN] = 2; _pSpend[pN] = 0n; _pQty[pN] = q; pN += 1;
      }
    }
    _curve[ci] = equity(); ci += 1;
  }
  let finalBtc = btc;
  for (let a = 0; a < 3; a++) {
    if (_qty[a] > 0n && _latest[a] !== null) {
      const gross = value(_qty[a], _latest[a]);
      fees += gross - afterFee(gross);
      finalBtc += afterFee(gross);
    }
  }
  _curve[ci] = finalBtc; ci += 1;
  let peak = _curve[0], worstE = _curve[0], worstPeak = _curve[0];
  for (let i = 0; i < ci; i++) {
    const e = _curve[i];
    if (e > peak) peak = e;
    if (e * worstPeak < worstE * peak) { worstE = e; worstPeak = peak; }
  }
  return {
    score: (finalBtc * worstE) / worstPeak,
    finalBtc,
    ddPpm: ((worstPeak - worstE) * 1_000_000n) / worstPeak,
    trades, fees, rejected, perAsset,
  };
}

function listToDec(list) {
  const act = new Int8Array(NC);
  const pct = new Int16Array(NC);
  for (const d of list) {
    const gi = giOfTA.get(`${d.t}|${d.a}`);
    if (gi === undefined) throw new Error(`no candle at ${d.t}|${d.a}`);
    act[gi] = d.act === "buy" ? 1 : 2;
    pct[gi] = d.pct;
  }
  return { act, pct };
}

function decToList(act, pct) {
  const out = [];
  for (let gi = 0; gi < NC; gi++) {
    if (act[gi] !== 0) out.push({ t: cT[gi], a: cAsset[gi], act: act[gi] === 1 ? "buy" : "sell", pct: pct[gi] });
  }
  return out;
}

function loadIncumbent() {
  const src = readFileSync(`${repoDir}/strategy.ts`, "utf8");
  const out = [];
  const re = /\[(\d+),\s*"(ETH|SOL|RAY)",\s*"(buy|sell)",\s*(\d+)\]/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    out.push({ t: Number(m[1]), a: AIDX.get(m[2]), act: m[3], pct: Number(m[4]) });
  }
  return out;
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

function unpackDec(code) {
  if (code === 0) return [];
  const out = [];
  let c = code;
  while (c > 0) { out.unshift(c % 4096); c = Math.floor(c / 4096); }
  return out;
}


// ---------------------------------------------------------------------------
// Microsweep logic. Move classes (all exact-scored with fastEval):
//   pct    — every existing order x every integer pct 20..100
//   pair   — every pair of existing orders x delta combos in {-3..3}^2
//            minus (0,0), pct clamped to [20,100]
//   delete — every single order; every same-step pair of orders
//   insert — one new order at any (step, asset) slot with no existing
//            order, side buy/sell, pct in {25,50,70,100}
// Insert universe note: sim.ts (the bot package's simulator) drives the
// LedgerBot from strategy.ts — it cannot score an arbitrary schedule —
// and the kit dataset itself contains ONLY ETH/SOL/RAY candles
// (manifest "universe": [ETH, SOL, RAY]; strategy UNIVERSE likewise).
// There is no data for any other asset in this window, so inserts are
// restricted to ETH/SOL/RAY via fastEval. Recorded in the output JSON.
// ---------------------------------------------------------------------------
import { writeFileSync, existsSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";

const WIN_SCORE = 1429528558584n;
const ROUNDS = `${repoDir}/rounds`;
const STOP_FLAG = `${ROUNDS}/post31-ms-stop.flag`;

function argVal(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : dflt;
}
const SEED_PATH = argVal("--seed", `${ROUNDS}/post31-polish-best.json`);
const NO_INSERT = process.argv.includes("--no-insert");
const NWORKERS = Number(argVal("--workers", "8"));
const OUT_PATH = argVal("--out", `${ROUNDS}/post31-microsweep.json`);

const seedEntry = JSON.parse(readFileSync(SEED_PATH, "utf8"));
const seedDec = listToDec(seedEntry.schedule);
const seedAct = seedDec.act, seedPct = seedDec.pct;
const seedOrders = []; // {gi, act, pct}
for (let gi = 0; gi < NC; gi++) if (seedAct[gi] !== 0) seedOrders.push({ gi, act: seedAct[gi], pct: seedPct[gi] });
const orderIndexOfGi = new Map(seedOrders.map((o, i) => [o.gi, i]));

const entryOf = (ev, act, pct) => ({
  score_pbtc: ev.score.toString(), final_pbtc: ev.finalBtc.toString(),
  dd_ppm: Number(ev.ddPpm), trades: ev.trades, fees_pbtc: ev.fees.toString(),
  schedule: decToList(act, pct),
});
const better = (a, b) => !b || a.score > b.score || (a.score === b.score && a.finalBtc > b.finalBtc);

// Enumerate a class's moves as a flat index space; moveAt(class, idx)
// applies the idx-th move to fresh copies of the seed arrays.
function classSize(cls) {
  const n = seedOrders.length;
  if (cls === "pct") return n * 80;
  if (cls === "pair") return (n * (n - 1)) / 2 * 48;
  if (cls === "delete") {
    let sameStep = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if (stepOfGi(seedOrders[i].gi) === stepOfGi(seedOrders[j].gi)) sameStep += 1;
    }
    return n + sameStep;
  }
  if (cls === "insert") {
    let free = 0;
    for (let s = 0; s < NSTEPS; s++) for (let a = 0; a < 3; a++) {
      const gi = giAt(a, s);
      if (gi >= 0 && seedAct[gi] === 0) free += 1;
    }
    return free * 8; // 2 sides x 4 pcts
  }
  throw new Error(`unknown class ${cls}`);
}

function moveAt(cls, idx) {
  const act = seedAct.slice(), pct = seedPct.slice();
  const n = seedOrders.length;
  if (cls === "pct") {
    const oi = Math.floor(idx / 80);
    let p = 20 + (idx % 80);
    if (p >= seedOrders[oi].pct) p += 1; // skip the current pct
    pct[seedOrders[oi].gi] = p;
    return { act, pct };
  }
  if (cls === "pair") {
    const per = 48;
    const pairIdx = Math.floor(idx / per);
    const combo = idx % per;
    // decode pairIdx -> (i, j), i < j
    let i = 0, rem = pairIdx;
    while (rem >= n - 1 - i) { rem -= n - 1 - i; i += 1; }
    const j = i + 1 + rem;
    const deltas = [-3, -2, -1, 0, 1, 2, 3];
    let d1 = deltas[Math.floor(combo / 7)], d2 = deltas[combo % 7];
    if (combo >= 24) { // combos 0..47 map to 49 delta pairs minus (0,0) at flat index 24
      const flat = combo + 1;
      d1 = deltas[Math.floor(flat / 7)]; d2 = deltas[flat % 7];
    }
    const o1 = seedOrders[i], o2 = seedOrders[j];
    pct[o1.gi] = Math.max(20, Math.min(100, o1.pct + d1));
    pct[o2.gi] = Math.max(20, Math.min(100, o2.pct + d2));
    return { act, pct };
  }
  if (cls === "delete") {
    if (idx < n) {
      const o = seedOrders[idx];
      act[o.gi] = 0; pct[o.gi] = 0;
      return { act, pct };
    }
    let k = idx - n;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if (stepOfGi(seedOrders[i].gi) !== stepOfGi(seedOrders[j].gi)) continue;
      if (k === 0) {
        act[seedOrders[i].gi] = 0; pct[seedOrders[i].gi] = 0;
        act[seedOrders[j].gi] = 0; pct[seedOrders[j].gi] = 0;
        return { act, pct };
      }
      k -= 1;
    }
    return null;
  }
  if (cls === "insert") {
    const per = 8;
    let k = Math.floor(idx / per);
    const sub = idx % per;
    for (let s = 0; s < NSTEPS; s++) for (let a = 0; a < 3; a++) {
      const gi = giAt(a, s);
      if (gi < 0 || seedAct[gi] !== 0) continue;
      if (k === 0) {
        act[gi] = sub < 4 ? 1 : 2;
        pct[gi] = [25, 50, 70, 100][sub % 4];
        return { act, pct };
      }
      k -= 1;
    }
    return null;
  }
  throw new Error(`unknown class ${cls}`);
}

// --- worker mode -------------------------------------------------------------
const workerSpec = argVal("--worker", null);
if (workerSpec) {
  const [cls, shardS, nShardsS] = workerSpec.split(":");
  const shard = Number(shardS), nShards = Number(nShardsS);
  const size = classSize(cls);
  let evals = 0, best = null;
  let lastFlagCheck = 0;
  for (let idx = shard; idx < size; idx += nShards) {
    if (evals - lastFlagCheck >= 1024) {
      lastFlagCheck = evals;
      if (existsSync(STOP_FLAG)) break;
    }
    const mv = moveAt(cls, idx);
    if (!mv) continue;
    const ev = fastEval(mv.act, mv.pct); evals += 1;
    if (!best || ev.score > best.score || (ev.score === best.score && ev.finalBtc > best.finalBtc)) {
      best = { score: ev.score, finalBtc: ev.finalBtc, entry: entryOf(ev, mv.act, mv.pct) };
      if (ev.score >= WIN_SCORE) {
        try { writeFileSync(STOP_FLAG, `microsweep win class=${cls} score=${ev.score}\n`); } catch { /* best-effort */ }
        break;
      }
    }
  }
  const out = { class: cls, shard, evals, best: best ? best.entry : null };
  writeFileSync(`${ROUNDS}/post31-ms-${cls}-${shard}.json`, JSON.stringify(out, null, 2));
  console.log(`microsweep worker ${cls}/${shard}: evals=${evals} best=${best ? best.entry.score_pbtc : "none"}`);
  process.exit(0);
}

// --- driver ------------------------------------------------------------------
const classes = NO_INSERT ? ["pct", "pair", "delete"] : ["pct", "pair", "delete", "insert"];
try { rmSync(STOP_FLAG); } catch { /* no stale flag */ }
const seedEv = fastEval(seedAct, seedPct);
console.log(`microsweep31: seed score=${seedEv.score} orders=${seedOrders.length} classes=${classes.join(",")}`);
const jobs = [];
for (const cls of classes) for (let sh = 0; sh < NWORKERS; sh++) jobs.push({ cls, shard: sh });

let cursor = 0;
const running = new Set();
await new Promise((resolveAll) => {
  const pump = () => {
    while (running.size < NWORKERS && cursor < jobs.length) {
      const job = jobs[cursor]; cursor += 1;
      const child = spawn(process.execPath, [new URL("./microsweep31.mjs", import.meta.url).pathname,
        "--seed", SEED_PATH, "--worker", `${job.cls}:${job.shard}:${NWORKERS}`,
        ...(NO_INSERT ? ["--no-insert"] : []),
      ], { stdio: "inherit" });
      running.add(child);
      child.on("error", (e) => { console.error(`microsweep: spawn error: ${e.message}`); running.delete(child); pump(); });
      child.on("exit", () => { running.delete(child); pump(); });
    }
    if (cursor >= jobs.length && running.size === 0) resolveAll();
  };
  pump();
});

let globalBest = { score: seedEv.score, finalBtc: seedEv.finalBtc, entry: entryOf(seedEv, seedAct, seedPct) };
const perClass = {};
let totalEvals = 0;
for (const cls of classes) {
  let classBest = null, classEvals = 0;
  for (let sh = 0; sh < NWORKERS; sh++) {
    const p = `${ROUNDS}/post31-ms-${cls}-${sh}.json`;
    if (!existsSync(p)) { console.error(`microsweep: missing worker result ${cls}/${sh}`); continue; }
    const r = JSON.parse(readFileSync(p, "utf8"));
    classEvals += r.evals;
    if (r.best) {
      const cand = { score: BigInt(r.best.score_pbtc), finalBtc: BigInt(r.best.final_pbtc), entry: r.best };
      if (better(cand, classBest)) classBest = cand;
    }
  }
  perClass[cls] = { best_score: classBest ? classBest.entry.score_pbtc : null, evals: classEvals };
  totalEvals += classEvals;
  if (classBest && better(classBest, globalBest)) globalBest = classBest;
}
if (NO_INSERT) perClass.insert = { disabled: true, evals: 0, best_score: null };

const out = {
  seed_score: seedEv.score.toString(), seed_final: seedEv.finalBtc.toString(),
  best: globalBest.entry, evals: totalEvals, per_class: perClass,
  insert_assets: ["ETH", "SOL", "RAY"],
  insert_note: "sim.ts drives the strategy.ts LedgerBot (UNIVERSE = ETH/SOL/RAY) and cannot score arbitrary schedules; the kit dataset contains only ETH/SOL/RAY candles (manifest universe), so inserts are restricted to ETH/SOL/RAY via fastEval.",
  finished_at: new Date().toISOString(),
};
writeFileSync(OUT_PATH, JSON.stringify(out, null, 2));
if (globalBest.score >= WIN_SCORE) {
  const b = globalBest.entry;
  writeFileSync(`${ROUNDS}/r31-best.json`, JSON.stringify({
    score_pbtc: b.score_pbtc, final_pbtc: b.final_pbtc, dd_ppm: b.dd_ppm,
    trades: b.trades, fees_pbtc: b.fees_pbtc, schedule: b.schedule,
  }, null, 2));
  console.log(`dp32 BEST POST31 score=${b.score_pbtc} final=${b.final_pbtc} phase=microsweep`);
}
console.log(`dp32 MICROSWEEP POST31: seed=${seedEv.score} best=${globalBest.entry.score_pbtc} evals=${totalEvals}`);
