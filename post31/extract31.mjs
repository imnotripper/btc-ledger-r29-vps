// extract31.mjs — POST-R31 seed extraction (BTC Ledger).
//
// Run from INSIDE runs/R31-work/ (kit dir, strategy.ts, rounds/ are
// siblings). Reads the R31 final checkpoint (rounds/r31-ckpt-<tag>-288.bin)
// + backpointers (rounds/r31-bp-<tag>.bin), scores every terminal state
// with flatTerminal, reconstructs the top paths, re-scores each EXACTLY
// with fastEval, filters by Bro's syarat (exact score >= --min-score AND
// structural difference vs R18 >= --min-diff steps), dedupes, and writes
// the top --keep seeds to rounds/post31-seeds.json.
//
//   node extract31.mjs [--tag R31] [--min-score 1429400000000]
//                      [--min-diff 5] [--top 300] [--keep 20]
//   node extract31.mjs --selftest   (score R18 + rounds/r31-tie.json and
//                                    assert the recorded values)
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
// Extraction logic.
// ---------------------------------------------------------------------------
import { openSync, readSync, closeSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const R18_SCORE = 1429528558576n;
const TIE_SCORE = 1429528558583n;
const TIE_FINAL = 1437163458941n;

function argVal(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : dflt;
}

if (process.argv.includes("--selftest")) {
  const inc = listToDec(loadIncumbent());
  const r18 = fastEval(inc.act, inc.pct);
  console.log(`selftest R18: score=${r18.score} final=${r18.finalBtc} ddPpm=${r18.ddPpm} trades=${r18.trades}`);
  const tieRaw = JSON.parse(readFileSync(`${repoDir}/rounds/r31-tie.json`, "utf8"));
  const tieList = tieRaw.schedule.map(([t, asset, act, pct]) => ({ t, a: AIDX.get(asset), act, pct }));
  const tieDec = listToDec(tieList);
  const tie = fastEval(tieDec.act, tieDec.pct);
  console.log(`selftest TIE: score=${tie.score} final=${tie.finalBtc} ddPpm=${tie.ddPpm} trades=${tie.trades}`);
  const ok = r18.score === R18_SCORE && tie.score === TIE_SCORE && tie.finalBtc === TIE_FINAL && tie.ddPpm === 5312n;
  console.log(ok ? "SELFTEST PASS" : "SELFTEST FAIL");
  process.exit(ok ? 0 : 1);
}

const TAG = argVal("--tag", process.env.DP32_TAG ?? "R31");
const MIN_SCORE = BigInt(argVal("--min-score", "1429400000000"));
const MIN_DIFF = Number(argVal("--min-diff", "5"));
const TOPN = Number(argVal("--top", "300"));
const KEEP = Number(argVal("--keep", "20"));
const ROUNDS = `${repoDir}/rounds`;

// --- locate checkpoint + manifest -----------------------------------------
function findCkpt(tag) {
  const exact = `${ROUNDS}/r31-ckpt-${tag}-288.bin`;
  if (existsSync(exact)) return { path: exact, boundary: 288 };
  let best = null;
  for (const f of readdirSync(ROUNDS)) {
    const m = f.match(/^r31-ckpt-(.+)-(\d+)\.bin$/);
    if (m && m[1] === tag) {
      const b = Number(m[2]);
      if (!best || b > best.boundary) best = { path: `${ROUNDS}/${f}`, boundary: b };
    }
  }
  return best;
}
const ck = findCkpt(TAG);
if (!ck) { console.error(`extract31: no checkpoint found for tag ${TAG} in ${ROUNDS}`); process.exit(1); }
if (ck.boundary !== 288) console.error(`extract31: WARNING checkpoint boundary=${ck.boundary} (not 288)`);

const buf = readFileSync(ck.path);
if (buf.toString("ascii", 0, 7) !== "R31CKPT") { console.error("extract31: bad checkpoint magic"); process.exit(1); }
const boundary = buf.readUInt32LE(8);
const layerCount = buf.readUInt32LE(12);
const STRIDE = 88;
if (buf.length !== 16 + layerCount * STRIDE) { console.error(`extract31: size mismatch ${buf.length} vs ${16 + layerCount * STRIDE}`); process.exit(1); }

let bpPath = `${ROUNDS}/r31-bp-${TAG}.bin`;
const manifestPath = `${ROUNDS}/r31-ckpt-manifest-${TAG}.json`;
if (existsSync(manifestPath)) {
  const man = JSON.parse(readFileSync(manifestPath, "utf8"));
  const hash = createHash("sha256").update(buf.subarray(16)).digest("hex");
  if (man.sha256 && hash !== man.sha256) { console.error("extract31: checkpoint sha256 MISMATCH vs manifest — refusing"); process.exit(1); }
  console.log(`extract31: manifest sha256 verified (boundary=${man.boundary} states=${man.layerCount})`);
  // bpPath in the manifest is an absolute path from the writing machine;
  // the file itself always sits in rounds/ under its basename. If that
  // basename is not on disk (renamed file, foreign manifest), fall back
  // to the tag-based default name.
  if (man.bpPath) {
    const named = `${ROUNDS}/${String(man.bpPath).split("/").pop()}`;
    if (existsSync(named)) bpPath = named;
  }
}
if (!existsSync(bpPath)) { console.error(`extract31: backpointer file missing: ${bpPath}`); process.exit(1); }
console.log(`extract31: checkpoint ${ck.path.split("/").pop()} boundary=${boundary} states=${layerCount}; bp=${bpPath.split("/").pop()}`);

// --- score all terminal states, keep top N ---------------------------------
const scored = [];
for (let i = 0; i < layerCount; i++) {
  const o = 16 + i * STRIDE;
  const t = flatTerminal(
    buf.readBigInt64LE(o), buf.readBigInt64LE(o + 8), buf.readBigInt64LE(o + 16),
    buf.readBigInt64LE(o + 24), buf.readBigInt64LE(o + 32), buf.readBigInt64LE(o + 40),
    buf.readBigInt64LE(o + 48),
  );
  scored.push({ score: t.score, finalBtc: t.finalBtc, ddPpm: t.ddPpm, node: buf.readUInt32LE(o + 84) });
}
scored.sort((x, y) => (y.score > x.score ? 1 : y.score < x.score ? -1 : y.finalBtc > x.finalBtc ? 1 : y.finalBtc < x.finalBtc ? -1 : 0));
const top = scored.slice(0, TOPN);
console.log(`extract31: terminal best=${scored[0].score} (node ${scored[0].node}); examining top ${top.length}`);

// --- backpointer reconstruction --------------------------------------------
const bpFd = openSync(bpPath, "r");
const recBuf = Buffer.allocUnsafe(8);
function bpRead(node) {
  readSync(bpFd, recBuf, 0, 8, node * 8);
  return { prev: recBuf.readUInt32LE(0), code: recBuf.readUInt32LE(4) };
}
function reconstruct(node) {
  const codes = [];
  let n = node;
  while (true) {
    if (codes.length > NSTEPS) throw new Error(`chain from node ${node} exceeded ${NSTEPS} steps`);
    const r = bpRead(n);
    if (r.prev === n) break;
    codes.push(r.code);
    n = r.prev;
  }
  codes.reverse();
  const act = new Int8Array(NC);
  const pct = new Int16Array(NC);
  for (let s = 0; s < codes.length; s++) {
    for (const code of unpackDec(codes[s])) {
      const p = code % 128;
      const rest = (code - p) / 128;
      const ac = rest % 4;
      const a = (rest - ac) / 4;
      const gi = giAt(a, s);
      if (gi >= 0) { act[gi] = ac; pct[gi] = p; }
    }
  }
  return { act, pct };
}

// --- structural difference vs R18 ------------------------------------------
function stepOrderSets(act, pct) {
  const sets = Array.from({ length: NSTEPS }, () => new Set());
  for (let gi = 0; gi < NC; gi++) {
    if (act[gi] !== 0) sets[stepOfGi(gi)].add(`${cAsset[gi]}:${act[gi]}:${pct[gi]}`);
  }
  return sets;
}
const incDec = listToDec(loadIncumbent());
const incSets = stepOrderSets(incDec.act, incDec.pct);
function structuralDiff(act, pct) {
  const sets = stepOrderSets(act, pct);
  let d = 0;
  for (let s = 0; s < NSTEPS; s++) {
    const A = sets[s], B = incSets[s];
    if (A.size !== B.size) { d += 1; continue; }
    let same = true;
    for (const x of A) if (!B.has(x)) { same = false; break; }
    if (!same) d += 1;
  }
  return d;
}

// --- reconstruct + exact-score + filter ------------------------------------
let mismatches = 0, examined = 0;
const seen = new Set();
const seeds = [];
for (const cand of top) {
  let dec;
  try { dec = reconstruct(cand.node); } catch (e) { console.error(`extract31: node ${cand.node} reconstruct failed: ${e.message}`); mismatches += 1; continue; }
  const ev = fastEval(dec.act, dec.pct);
  examined += 1;
  if (ev.score !== cand.score) { mismatches += 1; continue; }
  if (ev.score < MIN_SCORE) continue;
  const diff = structuralDiff(dec.act, dec.pct);
  if (diff < MIN_DIFF) continue;
  const schedule = decToList(dec.act, dec.pct);
  const sig = schedule.map((d) => `${d.t}|${d.a}|${d.act}|${d.pct}`).join(";");
  if (seen.has(sig)) continue;
  seen.add(sig);
  seeds.push({
    score_pbtc: ev.score.toString(), final_pbtc: ev.finalBtc.toString(),
    dd_ppm: Number(ev.ddPpm), trades: ev.trades, fees_pbtc: ev.fees.toString(),
    diff_steps: diff, node: cand.node, schedule,
  });
}
closeSync(bpFd);
console.log(`extract31: examined=${examined} exact-mismatches=${mismatches} passing=${seeds.length}`);
seeds.sort((x, y) => {
  const xs = BigInt(x.score_pbtc), ys = BigInt(y.score_pbtc);
  if (ys !== xs) return ys > xs ? 1 : -1;
  const xf = BigInt(x.final_pbtc), yf = BigInt(y.final_pbtc);
  return yf > xf ? 1 : yf < xf ? -1 : 0;
});
const kept = seeds.slice(0, KEEP).map(({ node, ...rest }) => rest);
writeFileSync(`${ROUNDS}/post31-seeds.json`, JSON.stringify(kept, null, 2));
writeFileSync(`${ROUNDS}/post31-extract.json`, JSON.stringify({
  terminal_best: scored[0].score.toString(), terminal_best_final: scored[0].finalBtc.toString(),
  terminal_best_dd_ppm: Number(scored[0].ddPpm), states: layerCount,
  examined, mismatches, passing: seeds.length, kept: kept.length,
  best_seed_score: kept.length ? kept[0].score_pbtc : null,
  min_score: MIN_SCORE.toString(), min_diff: MIN_DIFF,
  finished_at: new Date().toISOString(),
}, null, 2));
kept.forEach((s, i) => {
  console.log(`  seed ${i}: score=${s.score_pbtc} final=${s.final_pbtc} ddPpm=${s.dd_ppm} trades=${s.trades} diff=${s.diff_steps}`);
});
console.log(`POST31 EXTRACT: ${kept.length} seeds (best ${kept.length ? kept[0].score_pbtc : "none"})`);
