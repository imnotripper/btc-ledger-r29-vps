// polish-worker31.mjs — POST-R31 polish worker (one process, a subset of
// seeds). LNS + fine pct annealing over (act,pct) arrays; the ported
// fastEval is the ONLY scorer. Acceptance is lexicographic on
// (score, final) with simulated-annealing escapes; the returned best is
// never worse than the seed. Deterministic per seed:
// mulberry32(31000 + seedIndex).
//
//   node polish-worker31.mjs --seeds rounds/post31-seeds.json \
//     --indices 0,3,6 --evals 3000000 --seconds 1800
// Writes rounds/post31-polish-<seedIndex>.json per seed.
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
// Worker logic.
// ---------------------------------------------------------------------------
import { writeFileSync, existsSync } from "node:fs";

const WIN_SCORE = 1429528558584n; // submittable WIN: strictly above the …583 cluster
const STOP_FLAG = `${repoDir}/rounds/post31-stop.flag`;

function argVal(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : dflt;
}
const SEEDS_PATH = argVal("--seeds", `${repoDir}/rounds/post31-seeds.json`);
const INDICES = argVal("--indices", "").split(",").filter((x) => x !== "").map(Number);
const EVALS = Number(argVal("--evals", "3000000"));
const SECONDS = Number(argVal("--seconds", "1800"));

const seedsFile = JSON.parse(readFileSync(SEEDS_PATH, "utf8"));
const clampPct = (p) => Math.max(20, Math.min(100, Math.round(p)));
const lexBetter = (a, b) => a.score > b.score || (a.score === b.score && a.finalBtc > b.finalBtc);
const lexEq = (a, b) => a.score === b.score && a.finalBtc === b.finalBtc;

function resultOf(ev, act, pct) {
  return { score: ev.score, finalBtc: ev.finalBtc, ddPpm: ev.ddPpm, trades: ev.trades, fees: ev.fees, act, pct };
}

function polishSeed(seedIdx, seedEntry) {
  const rng = mulberry32(31000 + seedIdx);
  const seedDec = listToDec(seedEntry.schedule);
  const seedAct = seedDec.act, seedPct = seedDec.pct;
  let evals = 0;
  const evalArr = (act, pct) => { evals += 1; return fastEval(act, pct); };

  const seedEv = evalArr(seedAct, seedPct);
  let best = resultOf(seedEv, seedAct.slice(), seedPct.slice());
  let cur = resultOf(seedEv, seedAct.slice(), seedPct.slice());

  const seedOrders = []; // gis where the SEED has an order
  for (let gi = 0; gi < NC; gi++) if (seedAct[gi] !== 0) seedOrders.push(gi);
  // seed orders per step, for LNS repair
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

  const t0 = Date.now();
  const deadline = t0 + SECONDS * 1000;
  let lastFlagCheck = 0;
  // Early-stop (Bro, 2026-12-10): the moment any worker's best reaches the
  // WIN bar, it raises the shared flag; every worker checks the flag every
  // ~1024 evals and stops, writing its result file immediately.
  const stopRequested = () => {
    if (evals - lastFlagCheck < 1024) return false;
    lastFlagCheck = evals;
    if (best.score >= WIN_SCORE) {
      try { writeFileSync(STOP_FLAG, `win seed=${seedIdx} score=${best.score}\n`); } catch { /* flag write is best-effort */ }
      return true;
    }
    return existsSync(STOP_FLAG);
  };
  // Temperature in pBTC of score: geometric decay over the eval budget.
  const T0 = 3_000_000, T1 = 2_000;
  const tempAt = (n) => T0 * Math.pow(T1 / T0, Math.min(1, n / Math.max(1, EVALS)));

  const proposeJitter = () => {
    const act = cur.act.slice(), pct = cur.pct.slice();
    const gis = [];
    for (let gi = 0; gi < NC; gi++) if (act[gi] !== 0) gis.push(gi);
    if (!gis.length) return null;
    const gi = gis[(rng() * gis.length) | 0];
    const delta = [1, -1, 2, -2, 3, -3][(rng() * 6) | 0];
    pct[gi] = clampPct(pct[gi] + delta);
    if (pct[gi] === cur.pct[gi]) return null;
    return { act, pct };
  };

  const proposeLNS = () => {
    const len = 4 + ((rng() * 21) | 0); // window length 4..24 steps
    const w0 = (rng() * (NSTEPS - len)) | 0;
    const variants = [];
    for (let v = 0; v < 5; v++) {
      const act = cur.act.slice(), pct = cur.pct.slice();
      for (let s = w0; s < w0 + len; s++) for (const gi of gisByStep[s]) { act[gi] = 0; pct[gi] = 0; }
      // repair: re-insert the seed's own orders in the window, jittered
      for (let s = w0; s < w0 + len; s++) {
        for (const gi of seedByStep.get(s) ?? []) {
          act[gi] = seedAct[gi];
          pct[gi] = rng() < 0.6 ? seedPct[gi] : clampPct(seedPct[gi] + [1, -1, 2, -2, 3, -3][(rng() * 6) | 0]);
        }
      }
      if (v > 0 && rng() < 0.7) {
        // one extra random reinsertion inside the window
        const s = w0 + ((rng() * len) | 0);
        const row = gisByStep[s];
        const gi = row[(rng() * row.length) | 0];
        if (act[gi] === 0) { act[gi] = rng() < 0.5 ? 1 : 2; pct[gi] = 20 + ((rng() * 81) | 0); }
      }
      variants.push({ act, pct });
    }
    return variants;
  };

  const proposeToggle = () => {
    const act = cur.act.slice(), pct = cur.pct.slice();
    if (rng() < 0.5) {
      // drop one existing order
      const gis = [];
      for (let gi = 0; gi < NC; gi++) if (act[gi] !== 0) gis.push(gi);
      if (!gis.length) return null;
      const gi = gis[(rng() * gis.length) | 0];
      act[gi] = 0; pct[gi] = 0;
    } else {
      // re-add a seed order that is currently dropped / changed
      const missing = seedOrders.filter((gi) => act[gi] === 0);
      if (!missing.length) return null;
      const gi = missing[(rng() * missing.length) | 0];
      act[gi] = seedAct[gi];
      pct[gi] = rng() < 0.7 ? seedPct[gi] : clampPct(seedPct[gi] + [1, -1, 2, -2, 3, -3][(rng() * 6) | 0]);
    }
    return { act, pct };
  };

  const consider = (cand) => {
    if (!cand) return;
    const ev = evalArr(cand.act, cand.pct);
    const r = resultOf(ev, cand.act, cand.pct);
    if (lexBetter(r, best)) best = r;
    if (lexBetter(r, cur) || lexEq(r, cur)) { cur = r; return; }
    const dScore = Number(r.score - cur.score);
    if (dScore < 0 && rng() < Math.exp(dScore / tempAt(evals))) cur = r;
  };

  while (evals < EVALS && Date.now() < deadline) {
    if (stopRequested()) { console.log(`polish seed ${seedIdx}: early stop at evals=${evals} best=${best.score}`); break; }
    const roll = rng();
    if (roll < 0.55) {
      consider(proposeJitter());
    } else if (roll < 0.85) {
      const variants = proposeLNS();
      // best-of-k: score every variant, keep the best as the proposal
      let bestVar = null, bestEv = null;
      for (const v of variants) {
        const ev = evalArr(v.act, v.pct);
        if (!bestEv || ev.score > bestEv.score || (ev.score === bestEv.score && ev.finalBtc > bestEv.finalBtc)) { bestVar = v; bestEv = ev; }
        if (evals >= EVALS || Date.now() >= deadline) break;
      }
      if (bestVar) {
        const r = resultOf(bestEv, bestVar.act, bestVar.pct);
        if (lexBetter(r, best)) best = r;
        if (lexBetter(r, cur) || lexEq(r, cur)) cur = r;
        else {
          const dScore = Number(r.score - cur.score);
          if (dScore < 0 && rng() < Math.exp(dScore / tempAt(evals))) cur = r;
        }
      }
    } else {
      consider(proposeToggle());
    }
    // periodic restart from best-so-far (intensify around the incumbent best);
    // arrays are never mutated in place (proposals always slice first), so
    // sharing the best result object is safe.
    if (evals % 200000 < 6 && !lexEq(cur, best)) cur = best;
  }

  return { seedEv, best, evals, seconds: (Date.now() - t0) / 1000 };
}

for (const idx of INDICES) {
  const entry = seedsFile[idx];
  if (!entry) { console.error(`worker: seed index ${idx} out of range`); continue; }
  if (existsSync(STOP_FLAG)) {
    // Another worker already found a WIN candidate: do not start this seed.
    const dec = listToDec(entry.schedule);
    const ev0 = fastEval(dec.act, dec.pct);
    const out0 = {
      seed_index: idx, seed_score: ev0.score.toString(),
      best: {
        score_pbtc: ev0.score.toString(), final_pbtc: ev0.finalBtc.toString(),
        dd_ppm: Number(ev0.ddPpm), trades: ev0.trades, fees_pbtc: ev0.fees.toString(),
        schedule: entry.schedule,
      },
      evals: 0, seconds: 0, skipped: "stop-flag",
    };
    writeFileSync(`${repoDir}/rounds/post31-polish-${idx}.json`, JSON.stringify(out0, null, 2));
    console.log(`polish seed ${idx}: skipped (stop flag set)`);
    continue;
  }
  const { seedEv, best, evals, seconds } = polishSeed(idx, entry);
  const out = {
    seed_index: idx,
    seed_score: seedEv.score.toString(),
    best: {
      score_pbtc: best.score.toString(), final_pbtc: best.finalBtc.toString(),
      dd_ppm: Number(best.ddPpm), trades: best.trades, fees_pbtc: best.fees.toString(),
      schedule: decToList(best.act, best.pct),
    },
    evals, seconds: Math.round(seconds),
  };
  const path = `${repoDir}/rounds/post31-polish-${idx}.json`;
  writeFileSync(path, JSON.stringify(out, null, 2));
  console.log(`polish seed ${idx}: seed=${seedEv.score} best=${best.score} final=${best.finalBtc} evals=${evals} ${Math.round(seconds)}s -> ${path.split("/").pop()}`);
}
