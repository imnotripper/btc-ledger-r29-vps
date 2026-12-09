// crossover31.mjs — POST-R31 Layer B: block crossover of R18 with the
// top extracted R31 seeds + the R30 tie schedule, then a short
// LNS/pct-annealing pass on the best children. Runs when polish never
// beat R18. Self-forking workers; wall-capped (default 900s).
//
//   node crossover31.mjs [--seconds 900] [--workers 8]
//                        [--children 240] [--anneal-evals 150000]
//                        [--out rounds/post31-crossover.json]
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
// Crossover logic (Layer B — runs when polish never beat R18).
// Children: R18 backbone with contiguous step-blocks (8-48 steps, random
// cut points) replaced by the corresponding blocks of the top extracted
// R31 seeds and of the R30 tie schedule, plus a pure-R18 control child.
// Best children get a short LNS + fine-pct annealing pass (same machinery
// as polish31, small budget) in self-forked worker processes.
// Early-stop: a candidate >= 1429528558584 raises
// rounds/post31-xover-stop.flag. The returned best is >= R18 by
// construction (control child + never-worse annealing).
// ---------------------------------------------------------------------------
import { writeFileSync, existsSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";

const WIN_SCORE = 1429528558584n;
const R18_SCORE = 1429528558576n;
const ROUNDS = `${repoDir}/rounds`;
const STOP_FLAG = `${ROUNDS}/post31-xover-stop.flag`;

function argVal(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : dflt;
}
const SECONDS = Number(argVal("--seconds", "900"));
const NWORKERS = Number(argVal("--workers", "8"));
const NCHILDREN = Number(argVal("--children", "240"));
const ANNEAL_EVALS = Number(argVal("--anneal-evals", "150000"));
const OUT_PATH = argVal("--out", `${ROUNDS}/post31-crossover.json`);

const entryOf = (ev, act, pct) => ({
  score_pbtc: ev.score.toString(), final_pbtc: ev.finalBtc.toString(),
  dd_ppm: Number(ev.ddPpm), trades: ev.trades, fees_pbtc: ev.fees.toString(),
  schedule: decToList(act, pct),
});
const clampPct = (p) => Math.max(20, Math.min(100, Math.round(p)));

// Annealing over a starting (act,pct) — compact polish machinery.
function anneal(startAct, startPct, rngSeed, evalBudget, deadline) {
  const rng = mulberry32(rngSeed);
  let evals = 0;
  const evalArr = (act, pct) => { evals += 1; return fastEval(act, pct); };
  const startEv = evalArr(startAct, startPct);
  const pack = (ev, act, pct) => ({ score: ev.score, finalBtc: ev.finalBtc, ddPpm: ev.ddPpm, trades: ev.trades, fees: ev.fees, act, pct });
  let best = pack(startEv, startAct.slice(), startPct.slice());
  let cur = best;
  const seedOrders = [];
  for (let gi = 0; gi < NC; gi++) if (startAct[gi] !== 0) seedOrders.push(gi);
  const seedByStep = new Map();
  for (const gi of seedOrders) {
    const s = stepOfGi(gi);
    if (!seedByStep.has(s)) seedByStep.set(s, []);
    seedByStep.get(s).push(gi);
  }
  const gisByStep = [];
  for (let s = 0; s < NSTEPS; s++) {
    const row = [];
    for (let k = 0; k < stepCnt[s]; k++) row.push(stepOff[s] + k);
    gisByStep.push(row);
  }
  const T0 = 3_000_000, T1 = 2_000;
  const tempAt = (n) => T0 * Math.pow(T1 / T0, Math.min(1, n / Math.max(1, evalBudget)));
  let lastFlagCheck = 0;
  const consider = (cand) => {
    if (!cand) return;
    const ev = evalArr(cand.act, cand.pct);
    const r = pack(ev, cand.act, cand.pct);
    if (r.score > best.score || (r.score === best.score && r.finalBtc > best.finalBtc)) best = r;
    if (r.score > cur.score || (r.score === cur.score && r.finalBtc >= cur.finalBtc)) { cur = r; return; }
    const d = Number(r.score - cur.score);
    if (d < 0 && rng() < Math.exp(d / tempAt(evals))) cur = r;
  };
  while (evals < evalBudget && Date.now() < deadline) {
    if (evals - lastFlagCheck >= 1024) {
      lastFlagCheck = evals;
      if (best.score >= WIN_SCORE) {
        try { writeFileSync(STOP_FLAG, `crossover win score=${best.score}\n`); } catch { /* best-effort */ }
        break;
      }
      if (existsSync(STOP_FLAG)) break;
    }
    const roll = rng();
    if (roll < 0.55) {
      const gis = [];
      for (let gi = 0; gi < NC; gi++) if (cur.act[gi] !== 0) gis.push(gi);
      if (!gis.length) continue;
      const act = cur.act.slice(), pct = cur.pct.slice();
      const gi = gis[(rng() * gis.length) | 0];
      pct[gi] = clampPct(pct[gi] + [1, -1, 2, -2, 3, -3][(rng() * 6) | 0]);
      if (pct[gi] !== cur.pct[gi]) consider({ act, pct });
    } else if (roll < 0.85) {
      const len = 4 + ((rng() * 21) | 0);
      const w0 = (rng() * (NSTEPS - len)) | 0;
      let bestVar = null, bestEv = null;
      for (let v = 0; v < 5; v++) {
        const act = cur.act.slice(), pct = cur.pct.slice();
        for (let s = w0; s < w0 + len; s++) for (const gi of gisByStep[s]) { act[gi] = 0; pct[gi] = 0; }
        for (let s = w0; s < w0 + len; s++) {
          for (const gi of seedByStep.get(s) ?? []) {
            act[gi] = startAct[gi];
            pct[gi] = rng() < 0.6 ? startPct[gi] : clampPct(startPct[gi] + [1, -1, 2, -2, 3, -3][(rng() * 6) | 0]);
          }
        }
        const ev = evalArr(act, pct);
        if (!bestEv || ev.score > bestEv.score || (ev.score === bestEv.score && ev.finalBtc > bestEv.finalBtc)) { bestVar = { act, pct }; bestEv = ev; }
        if (evals >= evalBudget || Date.now() >= deadline) break;
      }
      if (bestVar) {
        const r = pack(bestEv, bestVar.act, bestVar.pct);
        if (r.score > best.score || (r.score === best.score && r.finalBtc > best.finalBtc)) best = r;
        if (r.score > cur.score || (r.score === cur.score && r.finalBtc >= cur.finalBtc)) cur = r;
        else {
          const d = Number(r.score - cur.score);
          if (d < 0 && rng() < Math.exp(d / tempAt(evals))) cur = r;
        }
      }
    } else {
      const act = cur.act.slice(), pct = cur.pct.slice();
      if (rng() < 0.5) {
        const gis = [];
        for (let gi = 0; gi < NC; gi++) if (act[gi] !== 0) gis.push(gi);
        if (!gis.length) continue;
        const gi = gis[(rng() * gis.length) | 0];
        act[gi] = 0; pct[gi] = 0;
      } else {
        const missing = seedOrders.filter((gi) => act[gi] === 0);
        if (!missing.length) continue;
        const gi = missing[(rng() * missing.length) | 0];
        act[gi] = startAct[gi]; pct[gi] = startPct[gi];
      }
      consider({ act, pct });
    }
  }
  return { best, evals };
}

// --- worker mode ---------------------------------------------------------------
const workerArg = argVal("--worker", null);
if (workerArg !== null) {
  const k = Number(workerArg);
  const child = JSON.parse(readFileSync(`${ROUNDS}/post31-xover-child-${k}.json`, "utf8"));
  const dec = listToDec(child.schedule);
  const budget = Number(argVal("--evals", String(ANNEAL_EVALS)));
  const deadline = Date.now() + Number(argVal("--seconds", "600")) * 1000;
  const { best, evals } = anneal(dec.act, dec.pct, 91000 + k, budget, deadline);
  const out = {
    child_index: k, child_score: child.score_pbtc,
    best: entryOf({ score: best.score, finalBtc: best.finalBtc, ddPpm: best.ddPpm, trades: best.trades, fees: best.fees }, best.act, best.pct),
    evals,
  };
  writeFileSync(`${ROUNDS}/post31-xover-${k}.json`, JSON.stringify(out, null, 2));
  console.log(`crossover worker ${k}: child=${child.score_pbtc} best=${out.best.score_pbtc} evals=${evals}`);
  process.exit(0);
}

// --- driver ----------------------------------------------------------------------
const t0 = Date.now();
const driverDeadline = t0 + SECONDS * 1000;
try { rmSync(STOP_FLAG); } catch { /* no stale flag */ }

const incDec = listToDec(loadIncumbent());
const r18Ev = fastEval(incDec.act, incDec.pct);
let totalEvals = 1;

const donors = [];
const seedList = existsSync(`${ROUNDS}/post31-seeds.json`) ? JSON.parse(readFileSync(`${ROUNDS}/post31-seeds.json`, "utf8")) : [];
seedList.slice(0, 3).forEach((s, i) => {
  const d = listToDec(s.schedule);
  donors.push({ label: `seed${i}`, act: d.act, pct: d.pct });
});
if (existsSync(`${ROUNDS}/r31-tie.json`)) {
  const tieRaw = JSON.parse(readFileSync(`${ROUNDS}/r31-tie.json`, "utf8"));
  const tieList = tieRaw.schedule.map(([t, asset, act, pct]) => ({ t, a: AIDX.get(asset), act, pct }));
  const d = listToDec(tieList);
  donors.push({ label: "tie", act: d.act, pct: d.pct });
}
console.log(`crossover31: donors=${donors.map((d) => d.label).join(",")} children=${NCHILDREN} wall=${SECONDS}s`);

function ordersByStep(act, pct) {
  const map = new Map();
  for (let gi = 0; gi < NC; gi++) {
    if (act[gi] === 0) continue;
    const s = stepOfGi(gi);
    if (!map.has(s)) map.set(s, []);
    map.get(s).push({ gi, act: act[gi], pct: pct[gi] });
  }
  return map;
}
const donorSteps = donors.map((d) => ordersByStep(d.act, d.pct));
const stepGis = [];
for (let s = 0; s < NSTEPS; s++) {
  const row = [];
  for (let k = 0; k < stepCnt[s]; k++) row.push(stepOff[s] + k);
  stepGis.push(row);
}

const children = [{ label: "control-R18", act: incDec.act.slice(), pct: incDec.pct.slice(), ev: r18Ev }];
for (let i = 1; i < NCHILDREN && donors.length > 0; i++) {
  const rng = mulberry32(77000 + i);
  const di = (i - 1) % donors.length;
  const donor = donors[di], dSteps = donorSteps[di];
  const act = incDec.act.slice(), pct = incDec.pct.slice();
  const nBlocks = 1 + ((rng() * 3) | 0);
  for (let b = 0; b < nBlocks; b++) {
    const len = 8 + ((rng() * 41) | 0); // 8..48 steps
    const start = (rng() * (NSTEPS - len)) | 0;
    for (let s = start; s < start + len; s++) {
      for (const gi of stepGis[s]) { act[gi] = 0; pct[gi] = 0; }
      for (const o of dSteps.get(s) ?? []) { act[o.gi] = o.act; pct[o.gi] = o.pct; }
    }
  }
  const ev = fastEval(act, pct); totalEvals += 1;
  children.push({ label: `child${i}<-${donor.label}`, act, pct, ev });
}
children.sort((x, y) => (y.ev.score > x.ev.score ? 1 : y.ev.score < x.ev.score ? -1 : y.ev.finalBtc > x.ev.finalBtc ? 1 : -1));
const bestChild = children[0];
console.log(`crossover31: best child ${bestChild.label} score=${bestChild.ev.score}`);

let globalBest = { score: r18Ev.score, finalBtc: r18Ev.finalBtc, entry: entryOf(r18Ev, incDec.act, incDec.pct) };
if (bestChild.ev.score > globalBest.score || (bestChild.ev.score === globalBest.score && bestChild.ev.finalBtc > globalBest.finalBtc)) {
  globalBest = { score: bestChild.ev.score, finalBtc: bestChild.ev.finalBtc, entry: entryOf(bestChild.ev, bestChild.act, bestChild.pct) };
}

const topK = children.slice(0, Math.min(NWORKERS, 6));
const annealSeconds = Math.max(20, Math.floor((driverDeadline - Date.now()) / 1000) - 30);
if (annealSeconds > 0 && globalBest.score < WIN_SCORE) {
  topK.forEach((c, k) => {
    writeFileSync(`${ROUNDS}/post31-xover-child-${k}.json`, JSON.stringify({
      label: c.label, score_pbtc: c.ev.score.toString(), schedule: decToList(c.act, c.pct),
    }, null, 2));
  });
  await Promise.all(topK.map((c, k) => new Promise((resolve) => {
    const child = spawn(process.execPath, [new URL("./crossover31.mjs", import.meta.url).pathname,
      "--worker", String(k), "--evals", String(ANNEAL_EVALS), "--seconds", String(annealSeconds),
    ], { stdio: "inherit" });
    child.on("error", (e) => { console.error(`crossover: spawn error: ${e.message}`); resolve(); });
    child.on("exit", () => resolve());
  })));
  for (let k = 0; k < topK.length; k++) {
    const p = `${ROUNDS}/post31-xover-${k}.json`;
    if (!existsSync(p)) { console.error(`crossover: missing worker result ${k}`); continue; }
    const r = JSON.parse(readFileSync(p, "utf8"));
    totalEvals += r.evals;
    const cand = { score: BigInt(r.best.score_pbtc), finalBtc: BigInt(r.best.final_pbtc), entry: r.best };
    if (cand.score > globalBest.score || (cand.score === globalBest.score && cand.finalBtc > globalBest.finalBtc)) globalBest = cand;
  }
}

const out = {
  best: globalBest.entry, evals: totalEvals, children_tested: children.length,
  donors: donors.map((d) => d.label),
  finished_at: new Date().toISOString(),
};
writeFileSync(OUT_PATH, JSON.stringify(out, null, 2));
if (globalBest.score >= WIN_SCORE) {
  const b = globalBest.entry;
  writeFileSync(`${ROUNDS}/r31-best.json`, JSON.stringify({
    score_pbtc: b.score_pbtc, final_pbtc: b.final_pbtc, dd_ppm: b.dd_ppm,
    trades: b.trades, fees_pbtc: b.fees_pbtc, schedule: b.schedule,
  }, null, 2));
  console.log(`dp32 BEST POST31 score=${b.score_pbtc} final=${b.final_pbtc} phase=crossover`);
}
console.log(`dp32 CROSSOVER POST31: best=${globalBest.entry.score_pbtc} children=${children.length} evals=${totalEvals}`);
