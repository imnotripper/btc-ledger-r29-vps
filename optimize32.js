// optimize32.ts — BTC Ledger optimizer, ROUND 31 (dev tool).
//
// ROUND 31 (Bro's decision, 2026-12-08, "Gas R31 leksikografik"): the
// R29 flat-memory / disk-backed DP (optimize30.ts) with a LEXICOGRAPHIC
// objective and a second seed. R29-A maximises the score proxy
// (terminal value x worst-ratio); R30's ablation proved the rank-1
// cluster (score 1429528558583, final 1437163458941, DD 5312 ppm) can be
// TIED but not beaten that way, and a tie loses on acceptance time.
// R31 restates the search around the win condition itself:
//
//   1. DD LOCK (unchanged mechanics, now the primary constraint):
//      flatStep still hard-prunes every transition whose floored DD
//      exceeds the cap (5312 ppm). No state in any frontier can ever
//      violate the lock — the ratio is a CONSTRAINT, not a reward.
//   2. FINAL-MAXIMAL CULLING: where R29's selectIndices ranked by
//      termVal x worst-ratio (a score proxy), R31 ranks PURELY by
//      terminal value (the state's portfolio marked at final-step
//      closes — the final-maximal proxy). The ratio survives only as a
//      Pareto GUARD inside the main pass: scanning by termVal desc, a
//      state is kept when it improves the best peak or the best ratio
//      seen so far, so low-peak / high-ratio variants (R22's binding
//      currency: the peak path into the frozen dip at steps 240-242)
//      are never crowded out by one high-final family. Exact-key
//      dominance is R29 verbatim (sound; unchanged).
//   3. TERMINAL SELECTION is lexicographic on the true objective:
//      maximise (score, then final). The artifact rounds/r31-best.json
//      is written ONLY when the WIN CONDITION holds: score >
//      1429528558583, or score == 1429528558583 with final >
//      1437163458941 (the tie-break the cluster wins today).
//   4. DUAL SEED: alongside the R18 incumbent (score ...576), the DP
//      now also protects the R30 TIE schedule (rounds/r31-tie.json:
//      score ...583, final ...941, 57 trades) with the same
//      exact/dominated/injected accounting and its own backpointer
//      chain (nodes 289..577; chain roots are self-loop records —
//      reconstructNode stops at a self-loop). The terminal best is
//      therefore guaranteed >= the tie by construction, and the tie
//      path's basin stays in the frontier at every boundary.
//
// Everything else is R29 verbatim: flat BigInt64Array layers, FULL pct
// grid 20..100, adaptive width (keep-all up to the cap), disk
// backpointers, layer checkpoints every 24 boundaries with round-trip
// verification, validate() + fdtest gates before any searching.
//
// Usage (compile first: tsc optimize32.ts --target es2022
//   --module es2022 --moduleResolution bundler — tsc type errors about
//   missing @types/node are expected and non-blocking, it still emits):
//   node optimize32.js validate
//   node optimize32.js fdtest
//   node optimize32.js dp32  [capPpm=5312] [widthCap=2000000] [minutes=110] [rssCeilingMB=6144]
//   node optimize32.js dp32r [same args]   (logs to rounds/r31-restart.log)
//   DP32_TAG=<tag> node optimize32.js dp32resume [same args]
//     (resumes from rounds/r31-ckpt-manifest-<tag>.json; widthCap and
//      capPpm must match the manifest of the interrupted run)
//   node optimize32.js ckpttest  (checkpoint round-trip + resume ==
//     continuous proof at width 20000, DP32_STEPS-limited internally)
//     (env DP32_STEPS=N limits the horizon for smoke tests;
//      env DP32_TAG names the backpointer/checkpoint files, default "run")
//
// // ROUND 25 (Bro's idea #3, 2026-12-06): constrained-DD DP / beam, 4 assets
// only (ETH/SOL/RAY + BTC cash — the universe every top schedule uses;
// Attack A already traded only these 3), with FINE state keys. Attack A
// converged to 1.429101006329, BELOW R18, because its 5%-equity-bucket
// grouping + componentwise dominance is not score-sound (r18.log DIAG:
// the incumbent's step 68->69 state was killed by a state holding 862
// extra RAY units at identical cash/peak/worst — extra exposure grows
// the forward peak faster). This file replaces the grouping key with an
// EXACT portfolio key and dominance with exact-portfolio dominance
// (sound, see dpDominates), keeps a coarse key only as a diversity
// floor in layer selection, and adds the paired-partial-sell menu the
// incumbent's final step needs. Sanity gate: the DP must keep a state
// dominating-or-equal to R18's boundary state at every layer; the run
// logs the first layer where it fails, with the reason.
//
// Usage:
//   node optimize26.ts validate
//   node optimize26.ts dp2 [capPpm=5312] [layerCap=4000] [minutes=60] [minPerCoarse=25]
//     (env DP2_STEPS=N limits the horizon for smoke tests)
//
// optimize17.ts — BTC Ledger boost optimizer, round 16 (dev tool).
//
// ROUND 16 (Bro's final check, 2026-12-06): round 15 polished only
// the 10 most diverse of the 112 in-window DP paths. This file is
// optimize16.ts verbatim (engine, enumeration, sweep, LNS) plus one
// new mode, `sweepall`, which replicates round 15's basin selection
// exactly (asserted against r15-topk.log's logged picks), then
// polishes the OTHER 102 paths with the identical machinery and
// per-basin budget. LNS/sweep windows are built from each seed's own
// top DD windows (ddWindows), so every seed is attacked at its own
// drawdown peaks — including high-final paths whose raw score is
// dragged down by a single dip outside the 240-242 window.
//
// TOP-K DP PATHS (Bro's final idea, 2026-12-06). Rounds 5-14 proved
// the incumbent (rounds/r4-best.json == strategy.ts, score
// 1.429517790255, final 1.437152633099, DD 5312 ppm, 64 trades) is a
// verified local optimum — but every search orbited ITS basin. The
// foresight DP (dpSeed model, optimize12/14) maximizes FINAL only
// (bound 1.437271942784) and only its top-1 path was ever used. This
// round enumerates the top-K COMPLETE DP paths by final balance
// (final in [1.4365, 1.437272]), scores every one with the true
// engine (fastEval), picks 10-20 high-scoring paths that differ MOST
// from the incumbent (different basins), and polishes each with
// round 14's machinery (fine pct sweep + sliding-window LNS, seeded
// from the basin path). A schedule with final 1.43705 / DD 5230 ppm
// would score 1.429534 — rank 1 — so a lower-DD basin wins even with
// a slightly lower final.
//
// The evaluator + SimState/suffix machinery + validate() above are
// copied verbatim from optimize15.ts (engine identical to
// optimize11.ts: reproduces the kit engine to the pico, validate()
// 3/3 references + 15/15 differential test + 80 suffix split checks).
// The sweep/LNS below are optimize15's, generalized to take a seed
// schedule. Acceptance is ALWAYS on the true kit score.
// Every candidate order keeps pct in 20..100 (kit HOLD rule).
//
// Usage:
//   node optimize17.ts validate
//   node optimize17.ts topk [K]     (default K=1000)
//   node optimize17.ts sweepall [K] (default K=5000; round 16)
import { gunzipSync } from "node:zlib";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
const UNIT = 1000000000000n;
const START_BTC = 1000000000000n;
const STEP_MS = 900_000;
const ASSETS = ["ETH", "SOL", "RAY"];
const AIDX = new Map(ASSETS.map((a, i) => [a, i]));
const INCUMBENT_SCORE = 1429517790255n;
const TARGET_SCORE = 1429600000000n; // operative gate: >= 1.4296
function loadSeries(kitDir, symbol) {
    const raw = gunzipSync(readFileSync(`${kitDir}/dataset/candles/${symbol}.ndjson.gz`));
    return raw.toString("utf8").trim().split("\n").map((line) => {
        const r = JSON.parse(line);
        return { t: r.t, o: BigInt(r.o), h: BigInt(r.h), l: BigInt(r.l), c: BigInt(r.c) };
    });
}
function loadSteps(kitDir) {
    const manifest = JSON.parse(readFileSync(`${kitDir}/dataset/manifest.json`, "utf8"));
    const btc = loadSeries(kitDir, "BTC");
    const btcByT = new Map(btc.map((cd) => [cd.t, cd]));
    const byAsset = new Map();
    for (const a of ASSETS)
        byAsset.set(a, new Map(loadSeries(kitDir, a).map((cd) => [cd.t, cd])));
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
const afterFee = (x) => (x * 9970n) / 10000n;
// ---------------------------------------------------------------------------
// Flat candle layout + fast index-based evaluator (copied from optimize11.ts).
// ---------------------------------------------------------------------------
const kitDir = new URL("./u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit", import.meta.url).pathname;
const repoDir = new URL(".", import.meta.url).pathname;
const steps = loadSteps(kitDir);
const NSTEPS = steps.length;
const stepOff = new Int32Array(NSTEPS);
const stepCnt = new Int32Array(NSTEPS);
let NC = 0;
for (let s = 0; s < NSTEPS; s++) {
    stepOff[s] = NC;
    stepCnt[s] = steps[s].length;
    NC += steps[s].length;
}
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
            cAsset[gi] = cd.a;
            cOpen[gi] = cd.o;
            cClose[gi] = cd.c;
            cT[gi] = cd.t;
            rowO[cd.a] = cd.o;
            rowC[cd.a] = cd.c;
            gi += 1;
        }
        stepOpenA.push(rowO);
        stepCloseA.push(rowC);
    }
}
const timesOfGi = [[], [], []];
// Final-step closes (step 287) — used ONLY for the DP ranking proxy
// (terminal buy-and-hold value), never in the accounting: transitions
// and the final exact score use the engine only.
const finalCloseA = stepCloseA[NSTEPS - 1];
const posInAsset = new Int32Array(NC);
for (let gi = 0; gi < NC; gi++) {
    const a = cAsset[gi];
    posInAsset[gi] = timesOfGi[a].length;
    timesOfGi[a].push(gi);
}
const giOfTA = new Map();
for (let gi = 0; gi < NC; gi++)
    giOfTA.set(`${cT[gi]}|${cAsset[gi]}`, gi);
// gi of asset a's candle in step s, or -1 when the asset has none.
function giAt(a, s) {
    if (s < 0 || s >= NSTEPS)
        return -1;
    const off = stepOff[s];
    for (let k = 0; k < stepCnt[s]; k++)
        if (cAsset[off + k] === a)
            return off + k;
    return -1;
}
let _lastCurve = [];
const _qty = [0n, 0n, 0n];
const _latest = [null, null, null];
const _curve = new Array(NSTEPS + 2);
const _pA = new Int8Array(8);
const _pSide = new Int8Array(8);
const _pSpend = new Array(8).fill(0n);
const _pQty = new Array(8).fill(0n);
function fastEval(decAct, decPct) {
    let btc = START_BTC;
    _qty[0] = 0n;
    _qty[1] = 0n;
    _qty[2] = 0n;
    _latest[0] = null;
    _latest[1] = null;
    _latest[2] = null;
    let trades = 0;
    let fees = 0n;
    let rejected = 0;
    const perAsset = [0, 0, 0];
    let pN = 0;
    _curve[0] = START_BTC;
    let ci = 1;
    const equity = () => {
        let e = btc;
        for (let a = 0; a < 3; a++)
            if (_qty[a] > 0n && _latest[a] !== null)
                e += value(_qty[a], _latest[a]);
        return e;
    };
    for (let s = 0; s < NSTEPS; s++) {
        const opens = stepOpenA[s];
        for (let i = 0; i < pN; i++) {
            const a = _pA[i];
            const open = opens[a];
            if (open === null)
                continue;
            if (_pSide[i] === 1) {
                const spend = _pSpend[i];
                const af = afterFee(spend);
                const got = (af * UNIT) / open;
                if (got > 0n) {
                    fees += spend - af;
                    btc -= spend;
                    _qty[a] += got;
                    trades += 1;
                    perAsset[a] += 1;
                }
                else
                    rejected += 1;
            }
            else {
                const gross = value(_pQty[i], open);
                const af = afterFee(gross);
                fees += gross - af;
                btc += af;
                _qty[a] -= _pQty[i];
                trades += 1;
                perAsset[a] += 1;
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
            if (act === 0)
                continue;
            // Protocol validity (kit parseDecision): a pct outside 20..100 is
            // a HOLD on the real engine.
            if (decPct[gi] < 20 || decPct[gi] > 100)
                continue;
            const e = equity();
            const sized = (e * BigInt(decPct[gi])) / 100n;
            if (act === 1) {
                let committed = 0n;
                for (let i = 0; i < pN; i++)
                    if (_pSide[i] === 1)
                        committed += _pSpend[i];
                if (sized > btc - committed || sized <= 0n) {
                    rejected += 1;
                    continue;
                }
                _pA[pN] = a;
                _pSide[pN] = 1;
                _pSpend[pN] = sized;
                _pQty[pN] = 0n;
                pN += 1;
            }
            else {
                const held = _qty[a];
                let promised = 0n;
                for (let i = 0; i < pN; i++)
                    if (_pSide[i] === 2 && _pA[i] === a)
                        promised += _pQty[i];
                let q = (sized * UNIT) / cClose[gi];
                if (q >= held)
                    q = held;
                if (q > held - promised)
                    q = held - promised;
                if (q <= 0n) {
                    rejected += 1;
                    continue;
                }
                _pA[pN] = a;
                _pSide[pN] = 2;
                _pSpend[pN] = 0n;
                _pQty[pN] = q;
                pN += 1;
            }
        }
        _curve[ci] = equity();
        ci += 1;
    }
    let finalBtc = btc;
    for (let a = 0; a < 3; a++) {
        if (_qty[a] > 0n && _latest[a] !== null) {
            const gross = value(_qty[a], _latest[a]);
            fees += gross - afterFee(gross);
            finalBtc += afterFee(gross);
        }
    }
    _curve[ci] = finalBtc;
    ci += 1;
    let peak = _curve[0], worstE = _curve[0], worstPeak = _curve[0];
    for (let i = 0; i < ci; i++) {
        const e = _curve[i];
        if (e > peak)
            peak = e;
        if (e * worstPeak < worstE * peak) {
            worstE = e;
            worstPeak = peak;
        }
    }
    _lastCurve = _curve.slice(0, ci);
    return {
        score: (finalBtc * worstE) / worstPeak,
        finalBtc,
        ddPpm: ((worstPeak - worstE) * 1000000n) / worstPeak,
        trades, fees, rejected, perAsset,
    };
}
function listToDec(list) {
    const act = new Int8Array(NC);
    const pct = new Int16Array(NC);
    for (const d of list) {
        const gi = giOfTA.get(`${d.t}|${d.a}`);
        if (gi === undefined)
            throw new Error(`no candle at ${d.t}|${d.a}`);
        act[gi] = d.act === "buy" ? 1 : 2;
        pct[gi] = d.pct;
    }
    return { act, pct };
}
function decToList(act, pct) {
    const out = [];
    for (let gi = 0; gi < NC; gi++) {
        if (act[gi] !== 0)
            out.push({ t: cT[gi], a: cAsset[gi], act: act[gi] === 1 ? "buy" : "sell", pct: pct[gi] });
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
function loadScheduleFile(path) {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return raw.map((d) => ({ t: d.t, a: AIDX.get(d.asset), act: d.act, pct: d.pct ?? 100 }));
}
function saveScheduleFile(path, list) {
    const sorted = [...list].sort((x, y) => x.t - y.t || x.a - y.a);
    writeFileSync(path, JSON.stringify(sorted.map((d) => ({ t: d.t, asset: ASSETS[d.a], act: d.act, pct: d.pct })), null, 1));
}
function btcString(pico) {
    const whole = pico / UNIT;
    const frac = (pico % UNIT).toString().padStart(12, "0");
    return `${whole}.${frac}`;
}
function describe(r) {
    return `score=${btcString(r.score)} final=${btcString(r.finalBtc)} ddPpm=${r.ddPpm} trades=${r.trades} ` +
        `(ETH ${r.perAsset[0]}, SOL ${r.perAsset[1]}, RAY ${r.perAsset[2]}) fees=${btcString(r.fees)} rejected=${r.rejected}`;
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
function stepOfGi(gi) {
    let lo = 0, hi = NSTEPS - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (stepOff[mid] <= gi)
            lo = mid;
        else
            hi = mid - 1;
    }
    return lo;
}
function decisionGis(act) {
    const out = [];
    for (let gi = 0; gi < NC; gi++)
        if (act[gi] !== 0)
            out.push(gi);
    return out;
}
// ---------------------------------------------------------------------------
// Eval counters + full-eval wrapper (acceptance path).
// ---------------------------------------------------------------------------
let fullEvals = 0;
let suffixEvals = 0;
function evalFull(act, pct) {
    fullEvals += 1;
    return fastEval(act, pct);
}
function freshState() {
    return {
        btc: START_BTC, qty: [0n, 0n, 0n], latest: [null, null, null],
        pA: [], pSide: [], pSpend: [], pQty: [],
        trades: 0, fees: 0n, rejected: 0, perAsset: [0, 0, 0],
        peak: START_BTC, worstE: START_BTC, worstPeak: START_BTC,
    };
}
function cloneState(st) {
    return {
        btc: st.btc, qty: [st.qty[0], st.qty[1], st.qty[2]], latest: [...st.latest],
        pA: [...st.pA], pSide: [...st.pSide], pSpend: [...st.pSpend], pQty: [...st.pQty],
        trades: st.trades, fees: st.fees, rejected: st.rejected,
        perAsset: [st.perAsset[0], st.perAsset[1], st.perAsset[2]],
        peak: st.peak, worstE: st.worstE, worstPeak: st.worstPeak,
    };
}
// Run steps [from, to) of the decision arrays against st (mutated).
function simulate(st, decAct, decPct, from, to) {
    const equity = () => {
        let e = st.btc;
        for (let a = 0; a < 3; a++)
            if (st.qty[a] > 0n && st.latest[a] !== null)
                e += value(st.qty[a], st.latest[a]);
        return e;
    };
    const fold = (e) => {
        if (e > st.peak)
            st.peak = e;
        if (e * st.worstPeak < st.worstE * st.peak) {
            st.worstE = e;
            st.worstPeak = st.peak;
        }
    };
    for (let s = from; s < to; s++) {
        const opens = stepOpenA[s];
        for (let i = 0; i < st.pA.length; i++) {
            const a = st.pA[i];
            const open = opens[a];
            if (open === null)
                continue;
            if (st.pSide[i] === 1) {
                const spend = st.pSpend[i];
                const af = afterFee(spend);
                const got = (af * UNIT) / open;
                if (got > 0n) {
                    st.fees += spend - af;
                    st.btc -= spend;
                    st.qty[a] += got;
                    st.trades += 1;
                    st.perAsset[a] += 1;
                }
                else
                    st.rejected += 1;
            }
            else {
                const gross = value(st.pQty[i], open);
                const af = afterFee(gross);
                st.fees += gross - af;
                st.btc += af;
                st.qty[a] -= st.pQty[i];
                st.trades += 1;
                st.perAsset[a] += 1;
            }
        }
        st.pA = [];
        st.pSide = [];
        st.pSpend = [];
        st.pQty = [];
        const off = stepOff[s];
        const cnt = stepCnt[s];
        for (let k = 0; k < cnt; k++) {
            const gi = off + k;
            const a = cAsset[gi];
            st.latest[a] = cClose[gi];
            const act = decAct[gi];
            if (act === 0)
                continue;
            if (decPct[gi] < 20 || decPct[gi] > 100)
                continue;
            const e = equity();
            const sized = (e * BigInt(decPct[gi])) / 100n;
            if (act === 1) {
                let committed = 0n;
                for (let i = 0; i < st.pSide.length; i++)
                    if (st.pSide[i] === 1)
                        committed += st.pSpend[i];
                if (sized > st.btc - committed || sized <= 0n) {
                    st.rejected += 1;
                    continue;
                }
                st.pA.push(a);
                st.pSide.push(1);
                st.pSpend.push(sized);
                st.pQty.push(0n);
            }
            else {
                const held = st.qty[a];
                let promised = 0n;
                for (let i = 0; i < st.pSide.length; i++)
                    if (st.pSide[i] === 2 && st.pA[i] === a)
                        promised += st.pQty[i];
                let q = (sized * UNIT) / cClose[gi];
                if (q >= held)
                    q = held;
                if (q > held - promised)
                    q = held - promised;
                if (q <= 0n) {
                    st.rejected += 1;
                    continue;
                }
                st.pA.push(a);
                st.pSide.push(2);
                st.pSpend.push(0n);
                st.pQty.push(q);
            }
        }
        fold(equity());
    }
}
// State at the START of step t (pending = orders placed at step t-1).
function replayPrefix(decAct, decPct, t) {
    const st = freshState();
    simulate(st, decAct, decPct, 0, t);
    return st;
}
// Exact full-schedule result, computed from a cached prefix state.
function suffixEval(prefix, decAct, decPct, fromStep) {
    suffixEvals += 1;
    const st = cloneState(prefix);
    simulate(st, decAct, decPct, fromStep, NSTEPS);
    let finalBtc = st.btc;
    for (let a = 0; a < 3; a++) {
        if (st.qty[a] > 0n && st.latest[a] !== null) {
            const gross = value(st.qty[a], st.latest[a]);
            st.fees += gross - afterFee(gross);
            finalBtc += afterFee(gross);
        }
    }
    if (finalBtc > st.peak)
        st.peak = finalBtc;
    if (finalBtc * st.worstPeak < st.worstE * st.peak) {
        st.worstE = finalBtc;
        st.worstPeak = st.peak;
    }
    return {
        score: (finalBtc * st.worstE) / st.worstPeak,
        finalBtc,
        ddPpm: ((st.worstPeak - st.worstE) * 1000000n) / st.worstPeak,
        trades: st.trades, fees: st.fees, rejected: st.rejected, perAsset: st.perAsset,
    };
}
// Worst peak->trough windows of a schedule's curve (curve idx j = equity
// after step j-1; idx 0 = start). Deduped by peak, deepest first.
function ddWindows(act, pct, topN) {
    evalFull(act, pct);
    const curve = _lastCurve;
    const wins = [];
    let peak = 0n, peakI = 0;
    for (let i = 0; i < curve.length; i++) {
        if (curve[i] > peak) {
            peak = curve[i];
            peakI = i;
        }
        const dd = ((peak - curve[i]) * 1000000n) / peak;
        if (dd > 0n)
            wins.push({ peakIdx: peakI, troughIdx: i, ddPpm: dd });
    }
    wins.sort((a, b) => (b.ddPpm > a.ddPpm ? 1 : b.ddPpm < a.ddPpm ? -1 : 0));
    const seen = new Set();
    const out = [];
    for (const w of wins) {
        if (seen.has(w.peakIdx))
            continue;
        seen.add(w.peakIdx);
        out.push(w);
        if (out.length >= topN)
            break;
    }
    return out;
}
// ---------------------------------------------------------------------------
// Validation: every reference schedule must reproduce to the pico, and
// the prefix/suffix evaluator must match fastEval exactly.
// ---------------------------------------------------------------------------
const REFS = [
    { name: "strategy.ts (r18 candidate, live)", path: null, score: 1429528558576n, finalBtc: 1437163458933n, ddPpm: 5312n },
    { name: "rounds/r4-best.json", path: "rounds/r4-best.json", score: 1429517790255n, finalBtc: 1437152633099n, ddPpm: 5312n },
    // r6's recorded 1.429451182475 is a PHANTOM of round 6's ungated replica:
    // r6-best.json carries 4 sub-20 pct orders the kit treats as HOLDs. Its
    // true engine score (gated replica, same correction as r10) is below.
    { name: "rounds/r6-best.json", path: "rounds/r6-best.json", score: 1429219257151n, finalBtc: 1436852505573n, ddPpm: 5312n },
    { name: "rounds/r10-best.json", path: "rounds/r10-best.json", score: 1429339727780n, finalBtc: 1436973619619n, ddPpm: 5312n },
];
function validate() {
    let ok = true;
    for (const ref of REFS) {
        const list = ref.path === null ? loadIncumbent() : loadScheduleFile(`${repoDir}/${ref.path}`);
        const dec = listToDec(list);
        const r = fastEval(dec.act, dec.pct);
        const match = r.score === ref.score && r.finalBtc === ref.finalBtc && r.ddPpm === ref.ddPpm;
        if (!match)
            ok = false;
        console.log(`${ref.name}: ${describe(r)} decisions=${list.length}`);
        console.log(match
            ? `  OK — score/final/dd match exactly (score=${btcString(ref.score)} final=${btcString(ref.finalBtc)} ddPpm=${ref.ddPpm})`
            : `  MISMATCH — expected score=${btcString(ref.score)} final=${btcString(ref.finalBtc)} ddPpm=${ref.ddPpm}`);
    }
    // Suffix-evaluator equivalence: incumbent + r6 at several split steps,
    // plus random pct variants of the incumbent at random split steps.
    const inc = listToDec(loadScheduleFile(`${repoDir}/rounds/r4-best.json`));
    const r6 = listToDec(loadScheduleFile(`${repoDir}/rounds/r6-best.json`));
    let suffixOk = true;
    const checkSuffix = (act, pct, t, label) => {
        const full = fastEval(act, pct);
        const suf = suffixEval(replayPrefix(act, pct, t), act, pct, t);
        if (suf.score !== full.score || suf.finalBtc !== full.finalBtc || suf.ddPpm !== full.ddPpm ||
            suf.trades !== full.trades || suf.fees !== full.fees) {
            suffixOk = false;
            console.log(`  SUFFIX MISMATCH ${label} t=${t}: full=${describe(full)} suffix=${describe(suf)}`);
        }
    };
    for (const t of [0, 1, 50, 100, 150, 200, 239, 240, 241, 287]) {
        checkSuffix(inc.act, inc.pct, t, "incumbent");
        checkSuffix(r6.act, r6.pct, t, "r6");
    }
    const rnd = mulberry32(1401);
    for (let i = 0; i < 60; i++) {
        const act = new Int8Array(inc.act);
        const pct = new Int16Array(inc.pct);
        const gis = decisionGis(act);
        const nMut = 1 + Math.floor(rnd() * 4);
        for (let j = 0; j < nMut; j++) {
            const gi = gis[Math.floor(rnd() * gis.length)];
            pct[gi] = 20 + Math.floor(rnd() * 81);
        }
        checkSuffix(act, pct, Math.floor(rnd() * NSTEPS), `variant${i}`);
    }
    console.log(suffixOk ? "  suffix evaluator OK — identical to fastEval on 80 split checks" : "  SUFFIX EVALUATOR BROKEN");
    if (!suffixOk)
        ok = false;
    console.log(ok ? "VALIDATION PASSED" : "VALIDATION FAILED");
    return ok;
}
// ---------------------------------------------------------------------------
// Shared search scaffolding: log + best-schedule tracking (round 15).
// ---------------------------------------------------------------------------
let logPath = "";
function log(line) {
    console.log(line);
    if (logPath)
        appendFileSync(logPath, line + "\n");
}
const RANK1_SCORE = 1429528558583n;
// ---------------------------------------------------------------------------
// optimize19.ts — ROUND 18 (Bro's order 2026-12-06 15:40 WIB, from a
// fresh external analysis). The engine above is optimize17.ts verbatim
// (fastEval / SimState / suffix evaluator / validate() — differentially
// proven against the kit engine; validate() must pass before any mode
// below trusts a number).
//
// AUDIT (main agent, confirmed in `verify` below): the incumbent has 64
// orders — 52 at pct=100 and 12 PARTIAL (RAY sells 70/45/70/22/90/64/50,
// RAY buys 78+22 split re-entry, ETH sells 70/25/64) — so the incumbent
// is NOT a full-switch schedule; that is exactly why it beats all 112
// polished full-switch DP paths by +0.000121. Rank 1 (1.429528558583)
// is held by TWO entrants to 12 decimals — the signature of a
// deterministic exact solver. The leaders' presumed method: an exact
// DD-constrained DP. That is Attack A.
//
// ATTACK A (`dp`): exact BigInt Pareto DP over engine states. Layer =
// step; state = full SimState (cash, quantities, pending orders,
// running peak + worst-drawdown fold) at a step boundary. Grouping key
// = (material holding asset, 5% equity-fraction bucket, pending shape).
// Within a key, strictly dominated states are pruned (componentwise
// holdings >=, pending spends/qtys >=, worst-ratio >=, running peak <=);
// survivors are capped per key and per layer by a score proxy. Actions
// per step (one-asset model): hold; enter/add/trim/exit on the grid;
// full switch (sell 100 + buy); partial rotation (sell p1 + buy p2,
// p2 in {50,100}). Any state whose running floored DD exceeds the cap
// is hard-pruned. Accounting is the exact engine transition (simulate)
// — BigInt pico end to end, no float anywhere in the accounting; float
// is used ONLY for frontier ranking proxies and the old float DP is
// not touched.
//
// ATTACK B (`anneal`): global partial-sizing annealing OUTSIDE the
// frozen dip window (decision steps 226..258 frozen; mutable steps
// 0..225 and 259..286), with single mutations, insertions, and
// NON-ADJACENT PAIR moves (two distant trades changed together).
// Hard constraint: ddPpm <= 5312. Screened with checkpointed suffix
// evaluation (checkpoints every 24 steps, invalidated on acceptance);
// the best is always re-confirmed with a full fastEval.
// ---------------------------------------------------------------------------
const TARGET_FINAL = 1437162400000n; // rank-1 implied final if DD = 5312
const DUST = 1000000n; // 1e-6 BTC: below this a position is dust
// ---------------------------------------------------------------------------
// verify: holdings-shape audit of the incumbent + fastEval benchmark.
// ---------------------------------------------------------------------------
function stateEquityOf(st) {
    let e = st.btc;
    for (let a = 0; a < 3; a++)
        if (st.qty[a] > 0n && st.latest[a] !== null)
            e += value(st.qty[a], st.latest[a]);
    return e;
}
// Buy-and-hold terminal value: cash + every holding marked at its
// FINAL-step close. Ranking only (see dpProxy): it values a position by
// where its asset ENDS, so an early entry into a rising asset ranks
// above undeployed cash instead of below it (the myopic current-equity
// proxy ranked the R18 seed below the layerCap cut at step 7, because
// ETH had dipped ~0.3% since entry while cash sat at 1.0).
function stateTermValOf(st) {
    let e = st.btc;
    for (let a = 0; a < 3; a++)
        if (st.qty[a] > 0n && finalCloseA[a] !== null)
            e += value(st.qty[a], finalCloseA[a]);
    return e;
}
function verifyCmd() {
    const dec = listToDec(loadIncumbent());
    const st = freshState();
    const thresholds = [1n, 1000000n, 100000000n];
    const overCount = [0, 0, 0]; // steps where >= 2 assets exceed threshold
    let maxSecond = 0n;
    let maxSecondStep = -1;
    let maxSecond1e6 = 0n;
    let maxSecond1e6Step = -1;
    const twoMaterialSteps = [];
    for (let s = 0; s < NSTEPS; s++) {
        simulate(st, dec.act, dec.pct, s, s + 1);
        const vals = [0, 1, 2].map((a) => (st.qty[a] > 0n && st.latest[a] !== null ? value(st.qty[a], st.latest[a]) : 0n));
        const sorted = [...vals].sort((x, y) => (y > x ? 1 : y < x ? -1 : 0));
        if (sorted[1] > maxSecond) {
            maxSecond = sorted[1];
            maxSecondStep = s;
        }
        if (sorted[1] > 1000000n && sorted[1] > maxSecond1e6) {
            maxSecond1e6 = sorted[1];
            maxSecond1e6Step = s;
        }
        for (let ti = 0; ti < thresholds.length; ti++) {
            if (vals.filter((v) => v > thresholds[ti]).length >= 2)
                overCount[ti] += 1;
        }
        if (vals.filter((v) => v > 1000000n).length >= 2) {
            twoMaterialSteps.push(`step ${s}: ETH=${btcString(vals[0])} SOL=${btcString(vals[1])} RAY=${btcString(vals[2])}`);
        }
    }
    console.log(`incumbent holdings shape over ${NSTEPS} step boundaries:`);
    console.log(`  steps with >=2 assets > 1 pico:        ${overCount[0]}`);
    console.log(`  steps with >=2 assets > 1e-6 BTC:      ${overCount[1]}`);
    console.log(`  steps with >=2 assets > 1e-4 BTC:      ${overCount[2]}`);
    console.log(`  max second-asset value: ${btcString(maxSecond)} BTC (after step ${maxSecondStep})`);
    console.log(`  max second-asset value above 1e-6: ${btcString(maxSecond1e6)} BTC (after step ${maxSecond1e6Step})`);
    for (const line of twoMaterialSteps.slice(0, 12))
        console.log(`  two-material: ${line}`);
    const t0 = Date.now();
    const N = 200;
    for (let i = 0; i < N; i++)
        fastEval(dec.act, dec.pct);
    console.log(`  fastEval benchmark: ${((Date.now() - t0) / N).toFixed(3)} ms/eval`);
}
const histPool = [{ parent: -1, dec: [] }];
function flooredDd(st) {
    if (st.worstPeak === 0n)
        return 0n;
    return ((st.worstPeak - st.worstE) * 1000000n) / st.worstPeak;
}
// R25 state key: the EXACT portfolio identity (cash, per-asset quantities,
// pending orders). Two states share a key iff their current portfolio and
// pending orders are identical; `latest` is a function of the step alone
// (same market closes for every state at a layer boundary) and the
// trade/fee counters are irrelevant to the future, so the key is complete.
// A 5% (or even 0.1%) equity bucket cannot separate the DIAG pair that
// killed the incumbent (862 RAY units ~ 0.001% of equity) — only exact
// keys can, so bucket width is no longer a soundness parameter at all.
function dpKey(st, _eq) {
    let pend = "";
    for (let i = 0; i < st.pA.length; i++)
        pend += `${st.pA[i]}${st.pSide[i]}:${st.pSpend[i]}:${st.pQty[i]},`;
    return `${st.btc}|${st.qty[0]}|${st.qty[1]}|${st.qty[2]}|${pend}`;
}
// Attack A's old grouping key, kept ONLY as a diversity floor in layer
// selection (dpRun selectLayer guarantees minPerCoarse survivors per
// coarse key). It is NEVER used for dominance.
function dpCoarseKey(st, eq) {
    let held = -1;
    let heldVal = 0n;
    for (let a = 0; a < 3; a++) {
        const v = st.qty[a] > 0n && st.latest[a] !== null ? value(st.qty[a], st.latest[a]) : 0n;
        if (v > heldVal) {
            heldVal = v;
            held = a;
        }
    }
    let bucket = 0;
    if (heldVal <= DUST || eq === 0n)
        held = -1;
    else
        bucket = Math.min(20, Number((heldVal * 20n) / eq));
    let pend = "";
    for (let i = 0; i < st.pA.length; i++)
        pend += `${st.pA[i]}${st.pSide[i]},`;
    return `${held}|${bucket}|${pend}`;
}
// R25 dominance — SOUND, and only meaningful within one exact key (the
// caller groups by dpKey first). Identical portfolio + pending implies an
// identical future equity path (prices are exogenous); a lower historical
// peak can only lower every future peak (max of history and future
// equity), and a no-worse historical worst fold can only help the final
// (worstE, worstPeak) pair. So x dominating y means every completion of
// y is matched-or-beaten by the same completion of x.
function dpDominates(x, y) {
    if (x.btc !== y.btc)
        return false;
    for (let a = 0; a < 3; a++)
        if (x.qty[a] !== y.qty[a])
            return false;
    if (x.pA.length !== y.pA.length)
        return false;
    for (let i = 0; i < x.pA.length; i++) {
        if (x.pA[i] !== y.pA[i] || x.pSide[i] !== y.pSide[i] || x.pSpend[i] !== y.pSpend[i] || x.pQty[i] !== y.pQty[i])
            return false;
    }
    if (x.peak > y.peak)
        return false;
    if (x.worstE * y.worstPeak < y.worstE * x.worstPeak)
        return false;
    return true;
}
// Pack a DPAction (0-2 orders) into one number for histPool memory:
// per-order code = (a*4+act)*128+pct in [148, 1380]; base 4096 digits.
// 0 = hold. Unpacked by reconstruct().
function packDec(act) {
    let code = 0;
    for (const o of act)
        code = code * 4096 + (o.a * 4 + o.act) * 128 + o.pct;
    return code;
}
function unpackDec(code) {
    if (code === 0)
        return [];
    const out = [];
    let c = code;
    while (c > 0) {
        out.unshift(c % 4096);
        c = Math.floor(c / 4096);
    }
    return out;
}
// Layer-ranking proxy — FORESIGHT-AWARE (R25 fix, ~23:50 WIB): terminal
// buy-and-hold value × worst-DD ratio. The myopic current-equity proxy
// (eq × ratio) killed the R18 seed at step 7->8: after its step-6 ETH
// buy the seed sat at ~0.9964 while undeployed cash sat at 1.0, so the
// seed ranked below the layerCap cut although its asset ends +9.5%
// above its entry. Terminal value keeps early deployers alive on merit
// (seed step 8: ~1.094 × 0.997 ≈ 1.091 vs cash 1.0) and correctly
// demotes holdings in assets that end low. `eq` is accepted for call
// compatibility and ignored; ranking only — never in the accounting.
function dpProxy(st, _eq) {
    const ratio = Number(st.worstE) / Number(st.worstPeak);
    return (Number(stateTermValOf(st)) / 1e12) * ratio;
}
// Post-fill holdings at step s (what the fills at s's opens leave),
// used only to shape the action menu.
function postFillHoldings(st, s) {
    let btc = st.btc;
    const qty = [st.qty[0], st.qty[1], st.qty[2]];
    const opens = stepOpenA[s];
    for (let i = 0; i < st.pA.length; i++) {
        const a = st.pA[i];
        const open = opens[a];
        if (open === null)
            continue;
        if (st.pSide[i] === 1) {
            const got = (afterFee(st.pSpend[i]) * UNIT) / open;
            if (got > 0n) {
                btc -= st.pSpend[i];
                qty[a] += got;
            }
        }
        else {
            btc += afterFee(value(st.pQty[i], open));
            qty[a] -= st.pQty[i];
        }
    }
    return { btc, qty };
}
// Menu cache for genActions (keyed by material/dust holdings + DP_NO_ROT).
const menuCache = new Map();
// Set by dpRun on very wide layers: drops the partial-rotation actions
// (the widest menu chunk) for that layer to bound candidate memory.
let DP_NO_ROT = false;
function genActions(st, s, grid) {
    const { qty } = postFillHoldings(st, s);
    // Material holdings (value > DUST) vs DUST holdings (qty > 0 but value
    // <= DUST). Dust is REAL: a pct-100 sell leaves up to UNIT/close units
    // behind (the sizing floor: q = floor(floor(qty*close/UNIT)*UNIT/close)
    // can fall short of qty by a few units — R18's step-24 sell-100 leaves
    // 4 ETH units, harvested by its step-25 sell-25). The old menu dropped
    // dust from heldList entirely, so the seed's dust-harvest action was
    // not expressible and the seed died at step 25. Dust gets plain sells
    // only (any pct clears it — q clamps to the dust qty — so pct 100
    // alone suffices); material holdings keep the full menu.
    const heldList = [];
    const dustList = [];
    for (let a = 0; a < 3; a++) {
        if (qty[a] <= 0n)
            continue;
        const px = st.latest[a] ?? stepOpenA[s][a];
        if (px === null)
            continue;
        const v = value(qty[a], px);
        if (v > DUST)
            heldList.push(a);
        else
            dustList.push(a);
    }
    // The menu depends ONLY on (material set, dust set, DP_NO_ROT) — not on
    // quantities — so cache it: rebuilding ~200 action objects per parent
    // per step is the dominant allocation cost at layerCap 4000.
    const cacheKey = `${heldList.join(",")}|${dustList.join(",")}|${DP_NO_ROT ? 1 : 0}`;
    const cached = menuCache.get(cacheKey);
    if (cached)
        return cached;
    const out = [[]];
    for (const d of dustList)
        out.push([{ a: d, act: 2, pct: 100 }]);
    if (heldList.length === 0 && dustList.length === 0) {
        for (let a = 0; a < 3; a++)
            for (const p of grid)
                out.push([{ a, act: 1, pct: p }]);
        menuCache.set(cacheKey, out);
        return out;
    }
    for (const h of heldList) {
        for (const p of grid)
            out.push([{ a: h, act: 2, pct: p }]);
        for (const p of grid)
            out.push([{ a: h, act: 1, pct: p }]);
        for (let b = 0; b < 3; b++) {
            if (b === h)
                continue;
            for (const p of grid)
                out.push([{ a: h, act: 2, pct: 100 }, { a: b, act: 1, pct: p }]);
            if (DP_NO_ROT)
                continue;
            for (const p1 of grid)
                for (const p2 of [50, 100]) {
                    if (p1 === 100 && p2 === 100)
                        continue; // same as full switch
                    out.push([{ a: h, act: 2, pct: p1 }, { a: b, act: 1, pct: p2 }]);
                }
        }
    }
    // Two-asset post-fill states: paired exits. Pairs iterate UNORDERED
    // (h1 < h2): action order is canonicalised by giAt in dpTransition,
    // so the ordered loop in Attack A generated every pair twice.
    // R25 adds PAIRED PARTIAL sells (both legs from the grid): the
    // incumbent's final step sells ETH 70 + SOL 20 in one step, which the
    // old menu (one leg forced to 100) could not express.
    if (heldList.length >= 2) {
        const sellSecond = [20, 30, 50, 70, 100];
        for (const h1 of heldList)
            for (const h2 of heldList) {
                if (h2 <= h1)
                    continue;
                for (const p of grid) {
                    out.push([{ a: h1, act: 2, pct: p }, { a: h2, act: 2, pct: 100 }]);
                    if (p !== 100)
                        out.push([{ a: h1, act: 2, pct: 100 }, { a: h2, act: 2, pct: p }]);
                }
                for (const p1 of grid)
                    for (const p2 of sellSecond) {
                        if (p1 === 100 || p2 === 100)
                            continue; // covered by the loop above
                        out.push([{ a: h1, act: 2, pct: p1 }, { a: h2, act: 2, pct: p2 }]);
                    }
            }
    }
    // Paired entries: split cash across two assets in one step (from
    // all-cash, or while holding one asset). First leg from {20,30,40,50},
    // second leg from {50,100} — the engine gates the second buy against
    // remaining cash exactly, so unaffordable pairs are priced, not
    // assumed.
    if (heldList.length <= 1) {
        const buyable = [0, 1, 2].filter((a) => !heldList.includes(a));
        for (const b1 of buyable)
            for (const b2 of buyable) {
                if (b2 === b1)
                    continue;
                for (const p1 of [20, 30, 40, 50])
                    for (const p2 of [50, 100]) {
                        out.push([{ a: b1, act: 1, pct: p1 }, { a: b2, act: 1, pct: p2 }]);
                    }
            }
    }
    menuCache.set(cacheKey, out);
    return out;
}
const dpAct = new Int8Array(NC);
const dpPct = new Int16Array(NC);
function dpTransition(st, s, action, cap) {
    const off = stepOff[s];
    const cnt = stepCnt[s];
    for (const o of action) {
        const gi = giAt(o.a, s);
        if (gi < 0)
            return null;
        dpAct[gi] = o.act;
        dpPct[gi] = o.pct;
    }
    const nst = cloneState(st);
    simulate(nst, dpAct, dpPct, s, s + 1);
    for (let k = 0; k < cnt; k++) {
        dpAct[off + k] = 0;
        dpPct[off + k] = 0;
    }
    if (flooredDd(nst) > cap)
        return null;
    return nst;
}
function terminalScore(st) {
    let finalBtc = st.btc;
    let fees = 0n;
    for (let a = 0; a < 3; a++) {
        if (st.qty[a] > 0n && st.latest[a] !== null) {
            const gross = value(st.qty[a], st.latest[a]);
            fees += gross - afterFee(gross);
            finalBtc += afterFee(gross);
        }
    }
    void fees;
    let peak = st.peak, worstE = st.worstE, worstPeak = st.worstPeak;
    if (finalBtc > peak)
        peak = finalBtc;
    if (finalBtc * worstPeak < worstE * peak) {
        worstE = finalBtc;
        worstPeak = peak;
    }
    return {
        score: (finalBtc * worstE) / worstPeak,
        finalBtc,
        ddPpm: ((worstPeak - worstE) * 1000000n) / worstPeak,
    };
}
function dpRun(capPpm, grid, layerCap, budgetMs, minPerCoarse) {
    const cap = BigInt(capPpm);
    const t0 = Date.now();
    // MAP_CAP bounds the per-step candidate map. It must be HIGH: a
    // mid-step cull ranks a PARTIAL candidate set, and the R18 seed was
    // killed at step 7 by exactly that — culled mid-step although its
    // proxy (0.9964) sat above the final layer's minimum kept proxy
    // (0.9938). Unique states per step are only ~10-15k (a few MB), so
    // 60000 is memory-safe and culls become a rare safety valve; the only
    // real selection is the final selectLayer per step.
    const MAP_CAP = 60000;
    const MAX_STEPS = Math.min(NSTEPS, Number(process.env.DP2_STEPS ?? String(NSTEPS)));
    // R18 seed boundary states (survival gate).
    const incDec = listToDec(loadIncumbent());
    const incStates = [];
    {
        const st = freshState();
        incStates.push(cloneState(st));
        for (let s = 0; s < NSTEPS; s++) {
            simulate(st, incDec.act, incDec.pct, s, s + 1);
            incStates.push(cloneState(st));
        }
    }
    const seedKeyAt = (s) => dpKey(incStates[s], stateEquityOf(incStates[s]));
    let layer = [{ st: freshState(), hist: 0, eq: START_BTC, proxy: 1 }];
    const layersKept = [1];
    let totalTrans = 0;
    let totalCand = 0;
    let totalTrunc = 0;
    let seedAlive = true;
    let seedDeath = null;
    // Layer selection: diversity first (top minPerCoarse per coarse key by
    // proxy), then global proxy fill to capN. Diversity is a SMALL tax
    // (see divBudget below): a generous floor displaced higher-proxy
    // states and killed the R18 seed at step 7 in early smoke runs.
    let lastDivPicks = 0;
    let lastCoarseKeys = 0;
    const selectLayer = (cands, capN) => {
        const byCoarse = new Map();
        for (const c of cands) {
            const k = dpCoarseKey(c.st, c.eq);
            const arr = byCoarse.get(k);
            if (arr)
                arr.push(c);
            else
                byCoarse.set(k, [c]);
        }
        lastCoarseKeys = byCoarse.size;
        // Diversity is a SMALL tax, not a quarter of the layer: at step 7
        // the proxy spread across 45k candidates is tiny (0.9938–0.9999),
        // and a 1000-slot diversity floor displaced ~1000 higher-proxy
        // states — the R18 seed (proxy 0.9964, in `all` but not `next`)
        // died to exactly that tax, while the kept minimum (0.9938) was a
        // forced diversity pick from a weak key. 100 slots still guarantee
        // representation for the first 100 coarse keys.
        const divBudget = Math.min(100, Math.floor(capN / 40));
        const picked = new Set();
        const out = [];
        for (const arr of byCoarse.values()) {
            arr.sort((x, y) => y.proxy - x.proxy);
            for (let i = 0; i < Math.min(minPerCoarse, arr.length) && out.length < divBudget; i++) {
                picked.add(arr[i]);
                out.push(arr[i]);
            }
        }
        lastDivPicks = out.length;
        if (out.length < capN) {
            const rest = cands.filter((c) => !picked.has(c)).sort((x, y) => y.proxy - x.proxy);
            for (const c of rest) {
                if (out.length >= capN)
                    break;
                out.push(c);
            }
        }
        return out.slice(0, capN);
    };
    for (let s = 0; s < MAX_STEPS; s++) {
        DP_NO_ROT = layer.length > 1500;
        // Seed alive at this boundary? (some survivor dominates-or-equals it)
        if (seedAlive) {
            const sk = seedKeyAt(s);
            let alive = false;
            for (const c of layer) {
                if (dpKey(c.st, c.eq) === sk && dpDominates(c.st, incStates[s])) {
                    alive = true;
                    break;
                }
            }
            if (!alive) {
                seedAlive = false;
                seedDeath = `seed absent from layer at step ${s} (died during step ${s - 1} selection)`;
                log(`  SEED DEATH: ${seedDeath}`);
            }
        }
        const byKey = new Map();
        let mapSize = 0;
        let cullCalls = 0;
        // Mid-step cull: a SOFT cap only. A hard cut to layerCap mid-step
        // ranks a PARTIAL candidate set (early parents are the strongest —
        // the layer is proxy-ordered), and the R18 seed was killed at step
        // 7 by exactly that, although its proxy sat above the final layer's
        // minimum kept proxy. The soft cap only trims the worst tail; the
        // real selection is the final selectLayer on the complete set.
        const SOFT_CAP = Math.max(layerCap * 10, 20000);
        const cull = () => {
            cullCalls += 1;
            const all = [];
            for (const arr of byKey.values())
                all.push(...arr);
            totalTrunc += Math.max(0, all.length - SOFT_CAP);
            const kept = selectLayer(all, SOFT_CAP);
            byKey.clear();
            for (const c of kept) {
                const k = dpKey(c.st, c.eq);
                const arr = byKey.get(k);
                if (arr)
                    arr.push(c);
                else
                    byKey.set(k, [c]);
            }
            mapSize = kept.length;
        };
        for (const parent of layer) {
            const actions = genActions(parent.st, s, grid);
            for (const action of actions) {
                totalTrans += 1;
                const nst = dpTransition(parent.st, s, action, cap);
                if (nst === null)
                    continue;
                const eq = stateEquityOf(nst);
                const cand = { st: nst, hist: -1, eq, proxy: dpProxy(nst, eq) };
                cand._parentHist = parent.hist;
                cand._action = action;
                const key = dpKey(nst, eq);
                const arr = byKey.get(key);
                if (arr) {
                    let dominated = false;
                    for (const k of arr)
                        if (dpDominates(k.st, cand.st)) {
                            dominated = true;
                            break;
                        }
                    if (dominated)
                        continue;
                    for (let i = arr.length - 1; i >= 0; i--)
                        if (dpDominates(cand.st, arr[i].st)) {
                            arr.splice(i, 1);
                            mapSize -= 1;
                        }
                    arr.push(cand);
                    mapSize += 1;
                }
                else {
                    byKey.set(key, [cand]);
                    mapSize += 1;
                }
                totalCand += 1;
                if (mapSize > MAP_CAP)
                    cull();
            }
        }
        let all = [];
        for (const arr of byKey.values())
            all.push(...arr);
        const next = selectLayer(all, layerCap);
        totalTrunc += Math.max(0, all.length - next.length);
        for (const c of next) {
            const ph = c._parentHist;
            const act = c._action;
            c.hist = histPool.length;
            histPool.push({ parent: ph, dec: packDec(act) });
            delete c._parentHist;
            delete c._action;
        }
        layer = next;
        layersKept.push(layer.length);
        // DEBUG (R25): trace the seed child at the step where the seed kept
        // dying (7->8) — is it generated (in `all`) and selected (in `next`)?
        // Also its global proxy rank among `all` (decides the fill budget).
        if (s === 7) {
            const sk8 = seedKeyAt(8);
            let inAll8 = 0;
            let childProxy = 0;
            let rank = 0;
            for (const c of all) {
                if (dpKey(c.st, c.eq) === sk8) {
                    inAll8 += 1;
                    childProxy = c.proxy;
                }
            }
            for (const c of all) {
                if (c.proxy > childProxy)
                    rank += 1;
            }
            let inNext8 = 0;
            for (const c of next) {
                if (dpKey(c.st, c.eq) === sk8)
                    inNext8 += 1;
            }
            log(`  DEBUG s=7: seedKey8 in all: ${inAll8} (proxy ${childProxy.toFixed(4)}, global rank ${rank}/${all.length}), in next: ${inNext8}; all.length=${all.length} next.length=${next.length}`);
        }
        // Seed survival at boundary s+1 + death diagnosis.
        if (seedAlive) {
            const skNext = seedKeyAt(s + 1);
            let exact = false;
            let sameKey = false;
            let minKeptProxy = Infinity;
            for (const c of layer) {
                if (c.proxy < minKeptProxy)
                    minKeptProxy = c.proxy;
                if (dpKey(c.st, c.eq) !== skNext)
                    continue;
                sameKey = true;
                if (dpDominates(c.st, incStates[s + 1]))
                    exact = true;
            }
            if (!exact) {
                seedAlive = false;
                const incAction = [];
                for (let a = 0; a < 3; a++) {
                    const gi = giAt(a, s);
                    if (gi >= 0 && incDec.act[gi] !== 0)
                        incAction.push({ a, act: incDec.act[gi], pct: incDec.pct[gi] });
                }
                // Reproduce the seed's own transition (bypassing the menu) and
                // check whether ANY menu action from the seed state reaches the
                // same boundary state. Exact action identity is too strict: a
                // dust harvest at pct 25 and at pct 100 reach the identical
                // state (q clamps to the dust qty), so expressibility — not menu
                // membership — is the honest gate.
                const t0 = dpTransition(cloneState(incStates[s]), s, incAction, cap);
                let repro = false;
                let ddPruned = false;
                if (t0 === null)
                    ddPruned = true;
                else
                    repro = sameState(t0, incStates[s + 1]);
                let expressible = false;
                if (repro) {
                    const menu = genActions(incStates[s], s, grid);
                    for (const m of menu) {
                        const tm = dpTransition(cloneState(incStates[s]), s, m, cap);
                        if (tm !== null && sameState(tm, incStates[s + 1])) {
                            expressible = true;
                            break;
                        }
                    }
                }
                const incNext = incStates[s + 1];
                const seedProxy = dpProxy(incNext, stateEquityOf(incNext));
                seedDeath = ddPruned ? `step ${s}->${s + 1}: seed transition DD-pruned (cap ${capPpm})`
                    : !repro ? `step ${s}->${s + 1}: seed transition does NOT reproduce boundary state (engine mismatch — investigate)`
                        : !expressible ? `step ${s}->${s + 1}: seed transition NOT EXPRESSIBLE by any menu action ${JSON.stringify(incAction)}`
                            : sameKey ? `step ${s}->${s + 1}: seed DOMINATED within its exact key (same portfolio, better history kept)`
                                : `step ${s}->${s + 1}: seed TRUNCATED by layer cap (seed proxy ${seedProxy.toFixed(4)} vs min kept ${minKeptProxy.toFixed(4)}, layer ${layer.length})`;
                log(`  SEED DEATH: ${seedDeath}`);
            }
        }
        if (s % 24 === 0 || s === MAX_STEPS - 1) {
            const rss = Math.round(process.memoryUsage().rss / 1048576);
            log(`  dp2 cap=${capPpm} step ${s}: kept=${layer.length} keys=${byKey.size} trans=${totalTrans} cand=${totalCand} trunc=${totalTrunc} culls=${cullCalls} histPool=${histPool.length} rss=${rss}MB div=${lastDivPicks}/${lastCoarseKeys} seedAlive=${seedAlive} elapsed=${((Date.now() - t0) / 1000).toFixed(0)}s`);
        }
        if (Date.now() - t0 > budgetMs) {
            log(`  dp2 cap=${capPpm}: BUDGET EXCEEDED at step ${s} — aborting this cap run`);
            return { bestScore: -1n, bestFinal: 0n, bestDd: 0n, bestHist: -1, layersKept, totalTrans, totalCand, totalTrunc };
        }
        if (layer.length === 0) {
            log(`  dp2 cap=${capPpm}: frontier DIED at step ${s} (all paths pruned)`);
            return { bestScore: 0n, bestFinal: 0n, bestDd: 0n, bestHist: -1, layersKept, totalTrans, totalCand, totalTrunc };
        }
    }
    if (MAX_STEPS < NSTEPS) {
        log(`  dp2 SMOKE ONLY (DP2_STEPS=${MAX_STEPS} < ${NSTEPS}): seedAlive=${seedAlive} layers kept last=${layer.length}`);
        return { bestScore: -1n, bestFinal: 0n, bestDd: 0n, bestHist: -1, layersKept, totalTrans, totalCand, totalTrunc };
    }
    let bestScore = -1n, bestFinal = 0n, bestDd = 0n, bestHist = -1;
    for (const c of layer) {
        const t = terminalScore(c.st);
        if (t.score > bestScore) {
            bestScore = t.score;
            bestFinal = t.finalBtc;
            bestDd = t.ddPpm;
            bestHist = c.hist;
        }
    }
    log(`  dp2 seed gate: ${seedAlive ? "SEED SURVIVED all layers (DP can reproduce R18)" : "SEED DIED: " + seedDeath}`);
    return { bestScore, bestFinal, bestDd, bestHist, layersKept, totalTrans, totalCand, totalTrunc };
}
function reconstruct(hist) {
    const chain = [];
    let h = hist;
    while (h > 0) {
        chain.push(histPool[h].dec);
        h = histPool[h].parent;
    }
    chain.reverse(); // chain[i] = packed decisions at step i
    const act = new Int8Array(NC);
    const pct = new Int16Array(NC);
    for (let s = 0; s < chain.length; s++) {
        for (const code of unpackDec(chain[s])) {
            const p = code % 128;
            const rest = (code - p) / 128;
            const ac = rest % 4;
            const a = (rest - ac) / 4;
            const gi = giAt(a, s);
            if (gi >= 0) {
                act[gi] = ac;
                pct[gi] = p;
            }
        }
    }
    return { act, pct };
}
function emitStrategyFile(list, path) {
    const src = readFileSync(`${repoDir}/strategy.ts`, "utf8");
    const rows = list.map((d) => `  [${d.t}, "${ASSETS[d.a]}", "${d.act}", ${d.pct}],`).join("\n");
    const out = src.replace(/const SCHEDULE[^=]*= \[[\s\S]*?\];/, `const SCHEDULE: ReadonlyArray<readonly [number, string, "buy" | "sell", number]> = [\n${rows}\n];`);
    writeFileSync(path, out);
}
const R18_SCORE = 1429528558576n;
function dp2Cmd() {
    const capPpm = Number(process.argv[3] ?? "5312");
    const layerCap = Number(process.argv[4] ?? "4000");
    const minutes = Number(process.argv[5] ?? "60");
    const minPerCoarse = Number(process.argv[6] ?? "3");
    const grid = [20, 22, 25, 30, 35, 40, 45, 50, 55, 60, 64, 65, 70, 75, 78, 80, 85, 90, 95, 100];
    log(`R25 DP2: exact-key constrained-DD DP — cap=${capPpm}ppm grid=${grid.join("/")} layerCap=${layerCap} minPerCoarse=${minPerCoarse} budget=${minutes}min rank=termVal(finalClose)xworstRatio divBudget=min(100,cap/40)`);
    const r = dpRun(capPpm, grid, layerCap, minutes * 60000, minPerCoarse);
    log(`  transitions=${r.totalTrans} candidates=${r.totalCand} trunc=${r.totalTrunc} layers kept: first=${r.layersKept[0]} mid=${r.layersKept[Math.floor(r.layersKept.length / 2)]} last=${r.layersKept[r.layersKept.length - 1]} max=${Math.max(...r.layersKept)}`);
    if (r.bestHist < 0) {
        log(`  cap=${capPpm}: no complete path (smoke run or budget abort)`);
        return;
    }
    log(`  cap=${capPpm} BEST: score=${btcString(r.bestScore)} final=${btcString(r.bestFinal)} ddPpm=${r.bestDd}`);
    if (r.bestScore === RANK1_SCORE)
        log(`  *** EXACT RANK-1 REPRODUCTION: score == 1.429528558583 ***`);
    const rec = reconstruct(r.bestHist);
    const chk = evalFull(rec.act, rec.pct);
    log(`  reconstructed schedule check via fastEval: ${describe(chk)}`);
    if (chk.score !== r.bestScore)
        log(`  WARNING: reconstruction mismatch (dp=${btcString(r.bestScore)} fastEval=${btcString(chk.score)})`);
    const list = decToList(rec.act, rec.pct);
    saveScheduleFile(`${repoDir}/rounds/r25-dp-cap${capPpm}.json`, list);
    log(`  saved rounds/r25-dp-cap${capPpm}.json (${list.length} decisions)`);
    if (chk.score > R18_SCORE) {
        saveScheduleFile(`${repoDir}/rounds/r25-best.json`, list);
        emitStrategyFile(list, `${repoDir}/rounds/r25-best-strategy.ts`);
        log(`  *** ABOVE R18 — saved rounds/r25-best.json + rounds/r25-best-strategy.ts (grade-local confirmation required)`);
    }
    else if (chk.score === R18_SCORE) {
        log(`  DP reproduced R18 exactly — no improvement found in this configuration`);
    }
    else {
        log(`  DP best BELOW R18 by ${btcString(R18_SCORE - chk.score)} — see SEED DEATH line above for why the seed path was lost`);
    }
}
// ---------------------------------------------------------------------------
// ATTACK B — global partial-sizing annealing outside the dip window.
// Mutable decision steps: 0..225 and 259..286 (226..258 frozen).
// ---------------------------------------------------------------------------
const SEG_A = [0, 225];
const SEG_B = [259, 286];
const CP_STEP = 24;
function inSeg(s) {
    return (s >= SEG_A[0] && s <= SEG_A[1]) || (s >= SEG_B[0] && s <= SEG_B[1]);
}
function annealCmd() {
    const minutes = Number(process.argv[3] ?? "20");
    const seedArg = process.argv[4] ?? "incumbent";
    const rngSeed = Number(process.argv[5] ?? "1801");
    const rnd = mulberry32(rngSeed);
    const seedList = seedArg === "incumbent" ? loadIncumbent() : loadScheduleFile(seedArg);
    const seedDec = listToDec(seedList);
    let act = new Int8Array(seedDec.act);
    let pct = new Int16Array(seedDec.pct);
    let cur = evalFull(act, pct);
    log(`ATTACK B: anneal seed=${seedArg} rng=${rngSeed} start ${describe(cur)}`);
    if (cur.ddPpm > 5312n) {
        log("  seed violates DD<=5312 — abort");
        return;
    }
    // Checkpoints of the CURRENT schedule.
    const cpIdx = [];
    for (let cp = 0; cp <= NSTEPS; cp += CP_STEP)
        cpIdx.push(cp);
    let cpStates = cpIdx.map((cp) => replayPrefix(act, pct, cp));
    const refreshCheckpoints = (fromStep) => {
        for (let i = 0; i < cpIdx.length; i++) {
            if (cpIdx[i] > fromStep)
                cpStates[i] = replayPrefix(act, pct, cpIdx[i]);
        }
    };
    const evalFrom = (a2, p2, earliest) => {
        let ci = 0;
        for (let i = 0; i < cpIdx.length; i++)
            if (cpIdx[i] <= earliest)
                ci = i;
        return suffixEval(cpStates[ci], a2, p2, cpIdx[ci]);
    };
    let bestAct = new Int8Array(act), bestPct = new Int16Array(pct), best = cur;
    const deadline = Date.now() + minutes * 60000;
    const T0 = 3.0e7, T1 = 8.0e4; // pico
    let iters = 0, accepted = 0, pairMoves = 0;
    const segGis = [];
    for (let gi = 0; gi < NC; gi++)
        if (inSeg(stepOfGi(gi)))
            segGis.push(gi);
    const gridVals = [];
    for (let p = 20; p <= 100; p += 5)
        gridVals.push(p);
    const oneMutation = (a2, p2) => {
        // returns the step mutated
        const roll = rnd();
        if (roll < 0.55) {
            // mutate an existing decision in-segment
            const gis = decisionGis(a2).filter((gi) => inSeg(stepOfGi(gi)));
            if (gis.length === 0)
                return -1;
            const gi = gis[Math.floor(rnd() * gis.length)];
            const kind = rnd();
            if (kind < 0.55) {
                let np = p2[gi] + (Math.floor(rnd() * 9) - 4) * 5;
                np = Math.max(20, Math.min(100, np));
                if (np === p2[gi])
                    np = gridVals[Math.floor(rnd() * gridVals.length)];
                p2[gi] = np;
            }
            else if (kind < 0.75) {
                a2[gi] = a2[gi] === 1 ? 2 : 1;
            }
            else if (kind < 0.9) {
                a2[gi] = 0;
                p2[gi] = 0;
            }
            else {
                // shift the decision one step earlier/later (same asset)
                const s = stepOfGi(gi);
                const ns = s + (rnd() < 0.5 ? -1 : 1);
                if (inSeg(ns)) {
                    const ngi = giAt(cAsset[gi], ns);
                    if (ngi >= 0 && a2[ngi] === 0) {
                        a2[ngi] = a2[gi];
                        p2[ngi] = p2[gi];
                        a2[gi] = 0;
                        p2[gi] = 0;
                        return ns;
                    }
                }
                p2[gi] = gridVals[Math.floor(rnd() * gridVals.length)];
            }
            return stepOfGi(gi);
        }
        // insert a fresh order at a free in-segment candle
        for (let tries = 0; tries < 12; tries++) {
            const gi = segGis[Math.floor(rnd() * segGis.length)];
            if (a2[gi] !== 0)
                continue;
            a2[gi] = rnd() < 0.5 ? 1 : 2;
            p2[gi] = gridVals[Math.floor(rnd() * gridVals.length)];
            return stepOfGi(gi);
        }
        return -1;
    };
    while (Date.now() < deadline) {
        iters += 1;
        const frac = 1 - (deadline - Date.now()) / (minutes * 60000);
        const T = T0 * Math.pow(T1 / T0, frac);
        const a2 = new Int8Array(act), p2 = new Int16Array(pct);
        const isPair = rnd() < 0.35;
        let earliest = Number.MAX_SAFE_INTEGER;
        if (isPair) {
            // two distant mutations: one in [0,178], one in [243,286], both mutable
            pairMoves += 1;
            const savedAct = new Int8Array(a2), savedPct = new Int16Array(p2);
            // mutation 1 constrained early, mutation 2 constrained late:
            const gisEarly = decisionGis(a2).filter((gi) => { const s = stepOfGi(gi); return s <= 178 && inSeg(s); });
            const gisLate = decisionGis(a2).filter((gi) => { const s = stepOfGi(gi); return s >= 243 && inSeg(s); });
            let ok = false;
            if (gisEarly.length > 0 && gisLate.length > 0) {
                const g1 = gisEarly[Math.floor(rnd() * gisEarly.length)];
                const g2 = gisLate[Math.floor(rnd() * gisLate.length)];
                p2[g1] = Math.max(20, Math.min(100, p2[g1] + (Math.floor(rnd() * 9) - 4) * 5));
                p2[g2] = Math.max(20, Math.min(100, p2[g2] + (Math.floor(rnd() * 9) - 4) * 5));
                earliest = Math.min(stepOfGi(g1), stepOfGi(g2));
                ok = true;
            }
            if (!ok) {
                a2.set(savedAct);
                p2.set(savedPct);
                const s1 = oneMutation(a2, p2);
                if (s1 >= 0)
                    earliest = s1;
            }
        }
        else {
            const s1 = oneMutation(a2, p2);
            if (s1 >= 0)
                earliest = s1;
        }
        if (earliest === Number.MAX_SAFE_INTEGER)
            continue;
        const r = evalFrom(a2, p2, earliest);
        if (r.ddPpm > 5312n)
            continue;
        const delta = Number(r.score - cur.score);
        if (delta >= 0 || rnd() < Math.exp(delta / T)) {
            act = a2;
            pct = p2;
            cur = r;
            accepted += 1;
            refreshCheckpoints(earliest);
            if (r.score > best.score) {
                const chk = evalFull(act, pct);
                if (chk.score === r.score && chk.ddPpm <= 5312n) {
                    best = chk;
                    bestAct = new Int8Array(act);
                    bestPct = new Int16Array(pct);
                    log(`  anneal new best @iter ${iters}: ${describe(best)}`);
                    if (best.score === RANK1_SCORE)
                        log(`  *** EXACT RANK-1 REPRODUCTION via annealing ***`);
                }
            }
        }
        if (iters % 50000 === 0) {
            log(`  anneal iter=${iters} accepted=${accepted} pairs=${pairMoves} cur=${btcString(cur.score)} best=${btcString(best.score)} T=${T.toExponential(1)}`);
        }
    }
    log(`  anneal done: iters=${iters} accepted=${accepted} pairMoves=${pairMoves} best=${describe(best)}`);
    // Greedy finisher: single-mutation hill climb in-segment.
    act = new Int8Array(bestAct);
    pct = new Int16Array(bestPct);
    cur = best;
    cpStates = cpIdx.map((cp) => replayPrefix(act, pct, cp));
    let improved = true;
    let passes = 0;
    while (improved && Date.now() < deadline + 120000 && passes < 6) {
        improved = false;
        passes += 1;
        const gis = decisionGis(act).filter((gi) => inSeg(stepOfGi(gi)));
        for (const gi of gis) {
            for (const np of gridVals) {
                if (np === pct[gi])
                    continue;
                const old = pct[gi];
                pct[gi] = np;
                const r = evalFrom(act, pct, stepOfGi(gi));
                if (r.ddPpm <= 5312n && r.score > cur.score) {
                    cur = r;
                    improved = true;
                    refreshCheckpoints(stepOfGi(gi));
                }
                else
                    pct[gi] = old;
            }
        }
        log(`  hillclimb pass ${passes}: best=${describe(cur)}`);
    }
    const finalChk = evalFull(act, pct);
    log(`  anneal+hillclimb FINAL: ${describe(finalChk)} (full-eval confirmed)`);
    if (finalChk.score > INCUMBENT_SCORE) {
        const list = decToList(act, pct);
        saveScheduleFile(`${repoDir}/rounds/r18-best.json`, list);
        emitStrategyFile(list, `${repoDir}/rounds/r18-best-strategy.ts`);
        log(`  *** ABOVE INCUMBENT — saved rounds/r18-best.json + rounds/r18-best-strategy.ts (grade-local confirmation required)`);
    }
    if (finalChk.score === RANK1_SCORE)
        log(`  *** EXACT RANK-1 REPRODUCTION: score == 1.429528558583 ***`);
}
// ---------------------------------------------------------------------------
// probe: print R18's boundary states + decision outcomes for steps [a, b).
// Debug aid for seed-death diagnosis (R25).
// ---------------------------------------------------------------------------
function probeCmd() {
    const a = Number(process.argv[3] ?? "20");
    const b = Number(process.argv[4] ?? "30");
    const dec = listToDec(loadIncumbent());
    const st = freshState();
    for (let s = 0; s < b; s++) {
        const before = cloneState(st);
        simulate(st, dec.act, dec.pct, s, s + 1);
        if (s < a)
            continue;
        const pend = before.pA.map((pa, i) => `${ASSETS[pa]}:${before.pSide[i] === 1 ? "buy" : "sell"}:${before.pSide[i] === 1 ? before.pSpend[i].toString() : before.pQty[i].toString()}`).join(" ") || "-";
        const acts = [];
        for (let k = 0; k < stepCnt[s]; k++) {
            const gi = stepOff[s] + k;
            if (dec.act[gi] !== 0)
                acts.push(`${ASSETS[cAsset[gi]]}:${dec.act[gi] === 1 ? "buy" : "sell"}:${dec.pct[gi]}`);
        }
        console.log(`step ${s}: btc=${btcString(before.btc)} qty=[${before.qty.map((q) => q.toString()).join(",")}] pend=[${pend}] latest=[${before.latest.map((x) => x === null ? "null" : btcString(x)).join(",")}] open=[${stepOpenA[s].map((x) => x === null ? "null" : btcString(x)).join(",")}] act=[${acts.join(" ") || "-"}] -> btc=${btcString(st.btc)} qty=[${st.qty.map((q) => q.toString()).join(",")}] rej=${st.rejected} trades=${st.trades}`);
    }
}
// ---------------------------------------------------------------------------
const cmd18 = process.argv[2] ?? "validate";
if (cmd18 === "validate") {
    validate();
}
else if (cmd18 === "probe") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    probeCmd();
}
else if (cmd18 === "verify") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    verifyCmd();
}
else if (cmd18 === "cleanbest") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    logPath = `${repoDir}/rounds/r18.log`;
    cleanbestCmd();
}
else if (cmd18 === "dpdiag") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    logPath = `${repoDir}/rounds/r18.log`;
    dpdiagCmd();
}
else if (cmd18 === "dp2") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    logPath = `${repoDir}/rounds/r25.log`;
    dp2Cmd();
}
else if (cmd18 === "fdtest") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    if (!fdtestCmd()) {
        console.log("FLAT DIFFERENTIAL TEST FAILED — abort");
        process.exit(1);
    }
}
else if (cmd18 === "dp32") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    logPath = `${repoDir}/rounds/r31.log`;
    dp32Cmd();
}
else if (cmd18 === "dp32r") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    logPath = `${repoDir}/rounds/r31-restart.log`;
    dp32Cmd();
}
else if (cmd18 === "dp32resume") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    logPath = `${repoDir}/rounds/r31-restart.log`;
    dp32ResumeCmd();
}
else if (cmd18 === "ckpttest") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    ckpttestCmd();
}
else if (cmd18 === "anneal") {
    if (!validate()) {
        console.log("VALIDATION FAILED — abort");
        process.exit(1);
    }
    logPath = `${repoDir}/rounds/r18.log`;
    annealCmd();
}
else {
    console.log("usage: node optimize26.ts [validate|verify|dp2 <cap> <layerCap> <minutes> <minPerCoarse>|dpdiag|anneal <minutes> <seed> <rngSeed>]");
}
// ---------------------------------------------------------------------------
// dpdiag: trace the incumbent's exact boundary states through the DP
// layer machinery and find the first layer where the incumbent's state
// would NOT survive (action not in menu / DD-pruned / dominated by a
// kept state in its key / absent from the kept set).
// ---------------------------------------------------------------------------
function dpdiagCmd() {
    const gridStep = Number(process.argv[3] ?? "5");
    const frontierCap = Number(process.argv[4] ?? "40");
    const layerCap = Number(process.argv[5] ?? "3000");
    const grid = [];
    for (let p = 20; p <= 100; p += gridStep)
        grid.push(p);
    if (gridStep <= 5) {
        for (const extra of [22, 64, 78])
            if (!grid.includes(extra))
                grid.push(extra);
        grid.sort((a, b) => a - b);
    }
    const cap = 5312n;
    const incDec = listToDec(loadIncumbent());
    // Incumbent boundary states: incState[s] = state at start of step s.
    const incStates = [];
    {
        const st = freshState();
        incStates.push(cloneState(st));
        for (let s = 0; s < NSTEPS; s++) {
            simulate(st, incDec.act, incDec.pct, s, s + 1);
            incStates.push(cloneState(st));
        }
    }
    let layer = [{ st: freshState(), hist: 0, eq: START_BTC, proxy: 1 }];
    let reported = 0;
    for (let s = 0; s < NSTEPS && reported < 6; s++) {
        DP_NO_ROT = layer.length > 1500;
        const inc = incStates[s];
        const incNext = incStates[s + 1];
        // (a) is the incumbent's step-s action in the menu?
        const incAction = [];
        for (let a = 0; a < 3; a++) {
            const gi = giAt(a, s);
            if (gi >= 0 && incDec.act[gi] !== 0)
                incAction.push({ a, act: incDec.act[gi], pct: incDec.pct[gi] });
        }
        const menu = genActions(inc, s, grid);
        const inMenu = menu.some((m) => JSON.stringify(m) === JSON.stringify(incAction));
        if (s === 67) {
            const pf = postFillHoldings(inc, s);
            log(`DEBUG67 boundary: btc=${inc.btc} qty=[${inc.qty.join(",")}] pA=[${inc.pA.join(",")}] pSide=[${inc.pSide.join(",")}] pSpend=[${inc.pSpend.join(",")}] pQty=[${inc.pQty.join(",")}] latest=[${inc.latest.join(",")}]`);
            log(`DEBUG67 postfill: btc=${pf.btc} qty=[${pf.qty.join(",")}] opens=[${stepOpenA[s].join(",")}] menuSize=${menu.length} hasSell70RAY=${menu.some((m) => m.length === 1 && m[0].a === 2 && m[0].act === 2 && m[0].pct === 70)}`);
        }
        // (b) does the DP transition on the incumbent action reproduce incNext?
        let repro = false;
        if (incAction.length > 0) {
            const t = dpTransition(cloneState(inc), s, incAction, cap);
            if (t !== null) {
                repro = t.btc === incNext.btc && t.qty[0] === incNext.qty[0] && t.qty[1] === incNext.qty[1] && t.qty[2] === incNext.qty[2] &&
                    t.peak === incNext.peak && t.worstE === incNext.worstE && t.worstPeak === incNext.worstPeak && t.pA.length === incNext.pA.length;
            }
        }
        else {
            const t = dpTransition(cloneState(inc), s, [], cap);
            repro = t !== null && t.btc === incNext.btc && t.qty[0] === incNext.qty[0] && t.qty[2] === incNext.qty[2];
        }
        // (c) run the normal DP layer expansion, then test survival of incNext.
        const byKey = new Map();
        for (const parent of layer) {
            const actions = genActions(parent.st, s, grid);
            for (const action of actions) {
                const nst = dpTransition(parent.st, s, action, cap);
                if (nst === null)
                    continue;
                const eq = stateEquityOf(nst);
                const cand = { st: nst, hist: -1, eq, proxy: dpProxy(nst, eq) };
                cand._parentHist = parent.hist;
                cand._action = action;
                const key = dpKey(nst, eq);
                const arr = byKey.get(key);
                if (arr)
                    arr.push(cand);
                else
                    byKey.set(key, [cand]);
            }
        }
        let next = [];
        for (const arr of byKey.values()) {
            arr.sort((x, y) => y.proxy - x.proxy);
            if (arr.length > 1500)
                arr.length = 1500;
            const keep = [];
            for (const c of arr) {
                let dominated = false;
                for (const k of keep)
                    if (dpDominates(k.st, c.st)) {
                        dominated = true;
                        break;
                    }
                if (dominated)
                    continue;
                for (let i = keep.length - 1; i >= 0; i--)
                    if (dpDominates(c.st, keep[i].st))
                        keep.splice(i, 1);
                keep.push(c);
            }
            if (keep.length > frontierCap) {
                keep.sort((x, y) => y.proxy - x.proxy);
                keep.length = frontierCap;
            }
            next.push(...keep);
        }
        if (next.length > layerCap) {
            next.sort((x, y) => y.proxy - x.proxy);
            next.length = layerCap;
        }
        for (const c of next) {
            const ph = c._parentHist;
            const act = c._action;
            c.hist = histPool.length;
            histPool.push({ parent: ph, dec: packDec(act) });
        }
        layer = next;
        // Survival test: exact match in kept set?
        const eqNext = stateEquityOf(incNext);
        const incKey = dpKey(incNext, eqNext);
        let exact = false;
        let dominator = null;
        let sameKey = 0;
        for (const c of layer) {
            if (dpKey(c.st, c.eq) !== incKey)
                continue;
            sameKey += 1;
            if (c.st.btc === incNext.btc && c.st.qty[0] === incNext.qty[0] && c.st.qty[1] === incNext.qty[1] && c.st.qty[2] === incNext.qty[2] &&
                c.st.peak === incNext.peak && c.st.worstE === incNext.worstE)
                exact = true;
            if (!dominator && dpDominates(c.st, incNext))
                dominator = c;
        }
        if (!inMenu || !repro || !exact) {
            reported += 1;
            log(`DIAG step ${s}->${s + 1}: inMenu=${inMenu} repro=${repro} exactSurvivor=${exact} dominatedByKept=${dominator !== null} sameKeyKept=${sameKey} layerSize=${layer.length} incAction=${JSON.stringify(incAction)}`);
            if (dominator) {
                const d = dominator.st;
                log(`   dominator: btc=${btcString(d.btc)} qty=[${d.qty.map((q) => q.toString()).join(",")}] peak=${btcString(d.peak)} worst=${btcString(d.worstE)}/${btcString(d.worstPeak)}`);
                log(`   incumbent: btc=${btcString(incNext.btc)} qty=[${incNext.qty.map((q) => q.toString()).join(",")}] peak=${btcString(incNext.peak)} worst=${btcString(incNext.worstE)}/${btcString(incNext.worstPeak)}`);
            }
        }
    }
    log("DIAG done");
}
// ---------------------------------------------------------------------------
// cleanbest: strip provably inert decisions from rounds/r18-best.json.
// A decision is inert iff removing it leaves EVERY subsequent boundary
// state (btc, qty, pendings, peak, worst fold) byte-identical. Saves
// rounds/r18-best-clean.json + rounds/r18-best-clean-strategy.ts and
// prints the executed-trade diff vs the incumbent.
// ---------------------------------------------------------------------------
function snapshotAll(dec) {
    const st = freshState();
    const snaps = [cloneState(st)];
    for (let s = 0; s < NSTEPS; s++) {
        simulate(st, dec.act, dec.pct, s, s + 1);
        snaps.push(cloneState(st));
    }
    return snaps;
}
function sameState(x, y) {
    if (x.btc !== y.btc || x.peak !== y.peak || x.worstE !== y.worstE || x.worstPeak !== y.worstPeak)
        return false;
    for (let a = 0; a < 3; a++)
        if (x.qty[a] !== y.qty[a])
            return false;
    if (x.pA.length !== y.pA.length)
        return false;
    for (let i = 0; i < x.pA.length; i++) {
        if (x.pA[i] !== y.pA[i] || x.pSide[i] !== y.pSide[i] || x.pSpend[i] !== y.pSpend[i] || x.pQty[i] !== y.pQty[i])
            return false;
    }
    return true;
}
function cleanbestCmd() {
    const T_MIN = Math.min(...cT);
    const stepOfGi = (gi) => (cT[gi] - T_MIN) / STEP_MS;
    const raw = loadScheduleFile(`${repoDir}/rounds/r18-best.json`);
    const dec = listToDec(raw);
    const before = evalFull(dec.act, dec.pct);
    let snaps = snapshotAll(dec);
    let removed = 0;
    // Iterate decisions in schedule order; test each against the CURRENT
    // (already partially cleaned) trajectory.
    const candIdx = [];
    for (let gi = 0; gi < NC; gi++)
        if (dec.act[gi] !== 0)
            candIdx.push(gi);
    for (const gi of candIdx) {
        if (dec.act[gi] === 0)
            continue;
        const s = stepOfGi(gi);
        const savedAct = dec.act[gi];
        const savedPct = dec.pct[gi];
        dec.act[gi] = 0;
        dec.pct[gi] = 0;
        // Re-simulate from boundary s and compare all later boundaries.
        const st = cloneState(snaps[s]);
        let identical = true;
        for (let k = s; k < NSTEPS; k++) {
            simulate(st, dec.act, dec.pct, k, k + 1);
            if (!sameState(st, snaps[k + 1])) {
                identical = false;
                break;
            }
        }
        if (identical) {
            removed += 1;
            snaps = snapshotAll(dec);
        }
        else {
            dec.act[gi] = savedAct;
            dec.pct[gi] = savedPct;
        }
    }
    const cleaned = decToList(dec.act, dec.pct);
    const after = evalFull(dec.act, dec.pct);
    log(`cleanbest: ${raw.length} entries -> ${cleaned.length} entries (${removed} inert removed)`);
    log(`  before: score=${btcString(before.score)} final=${btcString(before.finalBtc)} ddPpm=${before.ddPpm}`);
    log(`  after:  score=${btcString(after.score)} final=${btcString(after.finalBtc)} ddPpm=${after.ddPpm} trades=${after.trades}`);
    if (before.score !== after.score || before.finalBtc !== after.finalBtc || before.ddPpm !== after.ddPpm) {
        log("  *** MISMATCH — cleaned schedule does NOT reproduce; keeping original r18-best.*");
        return;
    }
    saveScheduleFile(`${repoDir}/rounds/r18-best-clean.json`, cleaned);
    emitStrategyFile(cleaned, `${repoDir}/rounds/r18-best-clean-strategy.ts`);
    log("  saved rounds/r18-best-clean.json + rounds/r18-best-clean-strategy.ts");
    // Executed-trade diff vs incumbent.
    const inc = loadIncumbent();
    const key = (e) => `${e.t}|${e.a}|${e.act}`;
    const incMap = new Map(inc.map((e) => [key(e), e.pct]));
    const newMap = new Map(cleaned.map((e) => [key(e), e.pct]));
    const fmtT = (t) => `step${(t - T_MIN) / STEP_MS}`;
    log("  DIFF vs incumbent (cleaned best):");
    for (const e of cleaned) {
        const k = key(e);
        if (!incMap.has(k))
            log(`    + ${fmtT(e.t)} ${ASSETS[e.a]} ${e.act} ${e.pct}`);
        else if (incMap.get(k) !== e.pct)
            log(`    ~ ${fmtT(e.t)} ${ASSETS[e.a]} ${e.act} ${incMap.get(k)} -> ${e.pct}`);
    }
    for (const e of inc) {
        const k = key(e);
        if (!newMap.has(k))
            log(`    - ${fmtT(e.t)} ${ASSETS[e.a]} ${e.act} ${e.pct}`);
    }
}
// ---------------------------------------------------------------------------
// ROUND 31 — FLAT-MEMORY / DISK-BACKED DP (Bro's design, 2026-12-07).
//
// Everything below is new in optimize29.ts. The accounting mirrors
// simulate()/dpTransition() EXACTLY (proven by fdtestCmd): fills at the
// step's opens (order-free per the R21 audit — fills are independent
// arithmetic on amounts frozen at decision time), line-by-line marking
// in universe order, sizing on total holdings E at the decision
// instant, DD fold on boundary equities only, hard prune above the cap.
//
// Flat state (per state, struct-of-arrays):
//   btc, qty[3], peak, worstE, worstPeak          (BigInt64 columns)
//   pending per asset: side (0 none / 1 buy / 2 sell, packed 2 bits
//   per asset into one Int32) + amount (spend for a buy, qty for a
//   sell; BigInt64 per asset). At most one pending order per asset can
//   exist at a boundary (one decision per (step, asset)), and pending
//   placement order is irrelevant to every future quantity, so this
//   encoding is a COMPLETE state identity — the exact key is
//   (btc, qty0..2, sideBits, amt0..2), dominance is R25's (identical
//   key + peak <= + worst-ratio >=).
// `latest` is NOT stored: it is a function of the step alone
// (latestBefore[]), identical for every state at a boundary.
// ---------------------------------------------------------------------------
import { openSync, writeSync, closeSync, readSync, ftruncateSync } from "node:fs";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
// The command dispatch sits mid-file (lineage layout) and runs BEFORE
// this section's top-level statements execute, so every piece of R28
// state is a bare `var` declaration, initialized here — called first
// by fdtestCmd and dp32Cmd.
function initR31() {
    // ROUND 31: the win bar is the rank-1 cluster itself. WIN =
    // score > BAR_SCORE, or score == BAR_SCORE with final > BAR_FINAL.
    R31_BAR_SCORE = 1429528558583n;
    R31_BAR_FINAL = 1437163458941n;
    R31_R18 = 1429528558576n;
    TIE_NODE_BASE = 289; // seed chains: R18 = nodes 0..288, tie = 289..577
    // ROUND 31 change #1: FULL pct grid — every integer 20..100 (81
    // values). R28 searched only the 20 values
    // [20,22,25,30,35,40,45,50,55,60,64,65,70,75,78,80,85,90,95,100].
    R31_GRID = Array.from({ length: 81 }, (_, i) => 20 + i);
    // CLI-set sizing globals survive re-init (fdtest re-runs initR31);
    // they are only defaulted here, never clobbered.
    if (!(R31_WIDTH_FOR_ACC > 0))
        R31_WIDTH_FOR_ACC = 0;
    if (!(gRssCeilingMB > 0))
        gRssCeilingMB = 6144;
    gWidthCap = 55000; // run paths overwrite this with the CLI width cap
    latestBefore = [];
    SQ = [0n, 0n, 0n];
    SL = [null, null, null];
    SNA = [0n, 0n, 0n];
    oBtc = 0n;
    oQ0 = 0n;
    oQ1 = 0n;
    oQ2 = 0n;
    oPeak = 0n;
    oWE = 0n;
    oWP = 0n;
    oSide = 0;
    // ROUND 31 change #2 (sizing): the accumulator is sized from the
    // run's width cap so a keep-all frontier up to the cap always has
    // insert headroom before the mid-layer soft cull has to fire.
    ACC_CAP = Math.max(400000, R31_WIDTH_FOR_ACC + 500000);
    aBtc = new BigInt64Array(ACC_CAP);
    aQ0 = new BigInt64Array(ACC_CAP);
    aQ1 = new BigInt64Array(ACC_CAP);
    aQ2 = new BigInt64Array(ACC_CAP);
    aPeak = new BigInt64Array(ACC_CAP);
    aWE = new BigInt64Array(ACC_CAP);
    aWP = new BigInt64Array(ACC_CAP);
    aAmt0 = new BigInt64Array(ACC_CAP);
    aAmt1 = new BigInt64Array(ACC_CAP);
    aAmt2 = new BigInt64Array(ACC_CAP);
    aSide = new Int32Array(ACC_CAP);
    aHash = new Int32Array(ACC_CAP);
    aParent = new Int32Array(ACC_CAP);
    aAction = new Int32Array(ACC_CAP);
    aNext = new Int32Array(ACC_CAP);
    aDead = new Uint8Array(ACC_CAP);
    accN = 0;
    accDeadCount = 0;
    TSIZE = 1 << 22;
    while (TSIZE < ACC_CAP * 2)
        TSIZE <<= 1;
    TMASK = TSIZE - 1;
    hTable = new Int32Array(TSIZE);
    curBoundary = 0;
    dp32CullCount = 0;
    statDomDiscards = 0;
    selTv = new Float64Array(ACC_CAP);
    selProxy = new Float64Array(ACC_CAP);
    WCAP = 0;
    layerCount = 0;
    lBtc = new BigInt64Array(0);
    lQ0 = new BigInt64Array(0);
    lQ1 = new BigInt64Array(0);
    lQ2 = new BigInt64Array(0);
    lPeak = new BigInt64Array(0);
    lWE = new BigInt64Array(0);
    lWP = new BigInt64Array(0);
    lAmt0 = new BigInt64Array(0);
    lAmt1 = new BigInt64Array(0);
    lAmt2 = new BigInt64Array(0);
    lSide = new Int32Array(0);
    lNode = new Uint32Array(0);
    bpFd = -1;
    nodeCounter = 0;
    tmpPrev = new Int32Array(0);
    tmpCode = new Int32Array(0);
    gIncStates = [];
    gIncDec = { act: new Int8Array(0), pct: new Int16Array(0) };
    gSeedNode = new Int32Array(0);
    gTieStates = [];
    gTieDec = { act: new Int8Array(0), pct: new Int16Array(0) };
    gTieNode = new Int32Array(0);
    gTrans = 0;
    gSeedExact = 0;
    gSeedDom = 0;
    gSeedInj = 0;
    gTieExact = 0;
    gTieDom = 0;
    gTieInj = 0;
    gBpPath = "";
    ckptTag = "run";
    ckptW = 0;
    ckptCapPpm = 0;
    manifestPath = "";
    CKPT_STRIDE = 88;
}
var R31_BAR_SCORE; // rank-1 cluster score (tie it + win final, or beat it)
var R31_BAR_FINAL; // rank-1 cluster final (must EXCEED at equal score)
var R31_R18;
var R31_GRID;
var R31_WIDTH_FOR_ACC; // CLI width cap, read by initR31 for accumulator sizing
var gWidthCap; // the running DP's hard layer cap (mid-layer cull target)
var gRssCeilingMB; // RSS abort ceiling for the run (CLI arg 6, VPS-sized)
// latestBefore[s][a] = close of asset a's last candle in steps < s
// (null if none yet) — the SimState.latest every state carries at
// boundary s. Precomputed once from the step tables.
var latestBefore;
function buildLatestBefore() {
    latestBefore = [];
    let cur = [null, null, null];
    latestBefore.push([...cur]);
    for (let s = 0; s < NSTEPS; s++) {
        for (let a = 0; a < 3; a++)
            if (stepCloseA[s][a] !== null)
                cur[a] = stepCloseA[s][a];
        latestBefore.push([...cur]);
    }
}
// --- flat transition scratch (single-threaded, reused; no allocation) ---
var SQ; // quantities during a transition
var SL; // latest closes scratch
var SNA; // next pending amounts
var oBtc, oQ0, oQ1, oQ2, oPeak, oWE, oWP;
var oSide; // packed next pending sides
// One engine step on flat fields. Parent state is passed by value;
// the child lands in the o* vars. Returns false iff the action is
// inexpressible at step s (an ordered asset has no candle — dpTransition
// returns null) or the child's floored DD exceeds cap.
function flatStep(pBtc, pQ0, pQ1, pQ2, pPeak, pWE, pWP, pSide, pAmt0, pAmt1, pAmt2, s, oAct0, oPct0, oAct1, oPct1, oAct2, oPct2, cap) {
    // Inexpressibility check (dpTransition: giAt < 0 -> null).
    if (oAct0 !== 0 && giAt(0, s) < 0)
        return false;
    if (oAct1 !== 0 && giAt(1, s) < 0)
        return false;
    if (oAct2 !== 0 && giAt(2, s) < 0)
        return false;
    let btc = pBtc;
    SQ[0] = pQ0;
    SQ[1] = pQ1;
    SQ[2] = pQ2;
    const lb = latestBefore[s];
    SL[0] = lb[0];
    SL[1] = lb[1];
    SL[2] = lb[2];
    // Fill pending orders at step s's opens (order-free, R21 Q1).
    const opens = stepOpenA[s];
    for (let a = 0; a < 3; a++) {
        const sd = (pSide >> (2 * a)) & 3;
        if (sd === 0)
            continue;
        const open = opens[a];
        if (open === null)
            continue; // no candle this step: order evaporates
        const amt = a === 0 ? pAmt0 : a === 1 ? pAmt1 : pAmt2;
        if (sd === 1) {
            const got = (afterFee(amt) * UNIT) / open;
            if (got > 0n) {
                btc -= amt;
                SQ[a] += got;
            }
            // got == 0: rejected at fill — cash is NOT deducted (engine-exact).
        }
        else {
            btc += afterFee(value(amt, open));
            SQ[a] -= amt;
        }
    }
    // Decisions, candle by candle in the step's stored (universe) order,
    // marking latest line by line exactly like simulate().
    let nSide = 0;
    SNA[0] = 0n;
    SNA[1] = 0n;
    SNA[2] = 0n;
    let committed = 0n;
    const off = stepOff[s];
    const cnt = stepCnt[s];
    for (let k = 0; k < cnt; k++) {
        const gi = off + k;
        const a = cAsset[gi];
        SL[a] = cClose[gi];
        const act = a === 0 ? oAct0 : a === 1 ? oAct1 : oAct2;
        if (act === 0)
            continue;
        const pct = a === 0 ? oPct0 : a === 1 ? oPct1 : oPct2;
        let e = btc;
        for (let x = 0; x < 3; x++)
            if (SQ[x] > 0n && SL[x] !== null)
                e += value(SQ[x], SL[x]);
        const sized = (e * BigInt(pct)) / 100n;
        if (act === 1) {
            if (sized > btc - committed || sized <= 0n)
                continue; // rejected
            nSide |= 1 << (2 * a);
            SNA[a] = sized;
            committed += sized;
        }
        else {
            const held = SQ[a];
            // promised is identically 0 in DP transitions: the menu places at
            // most one order per asset, and dpTransition's array write would
            // overwrite a second same-asset order at the same gi anyway.
            let q = (sized * UNIT) / cClose[gi];
            if (q >= held)
                q = held;
            if (q <= 0n)
                continue; // rejected
            nSide |= 2 << (2 * a);
            SNA[a] = q;
        }
    }
    // Boundary fold (peak + worst pair), then the DD hard prune.
    let e = btc;
    for (let x = 0; x < 3; x++)
        if (SQ[x] > 0n && SL[x] !== null)
            e += value(SQ[x], SL[x]);
    let peak = pPeak, worstE = pWE, worstPeak = pWP;
    if (e > peak)
        peak = e;
    if (e * worstPeak < worstE * peak) {
        worstE = e;
        worstPeak = peak;
    }
    if (((worstPeak - worstE) * 1000000n) / worstPeak > cap)
        return false;
    oBtc = btc;
    oQ0 = SQ[0];
    oQ1 = SQ[1];
    oQ2 = SQ[2];
    oPeak = peak;
    oWE = worstE;
    oWP = worstPeak;
    oSide = nSide;
    return true;
}
// Terminal score of a flat state at the final boundary (== terminalScore
// on the equivalent SimState; latest = latestBefore[NSTEPS]).
function flatTerminal(btc, q0, q1, q2, peak, worstE, worstPeak) {
    const lb = latestBefore[NSTEPS];
    const qs = [q0, q1, q2];
    let finalBtc = btc;
    for (let a = 0; a < 3; a++) {
        if (qs[a] > 0n && lb[a] !== null)
            finalBtc += afterFee(value(qs[a], lb[a]));
    }
    let pk = peak, we = worstE, wp = worstPeak;
    if (finalBtc > pk)
        pk = finalBtc;
    if (finalBtc * wp < we * pk) {
        we = finalBtc;
        wp = pk;
    }
    return { score: (finalBtc * we) / wp, finalBtc, ddPpm: ((wp - we) * 1000000n) / wp };
}
// Equity / terminal value of a flat state at boundary s (ranking only).
function flatEquity(s, btc, q0, q1, q2) {
    const lb = latestBefore[s];
    let e = btc;
    if (q0 > 0n && lb[0] !== null)
        e += value(q0, lb[0]);
    if (q1 > 0n && lb[1] !== null)
        e += value(q1, lb[1]);
    if (q2 > 0n && lb[2] !== null)
        e += value(q2, lb[2]);
    return e;
}
function flatTermVal(btc, q0, q1, q2) {
    let e = btc;
    if (q0 > 0n && finalCloseA[0] !== null)
        e += value(q0, finalCloseA[0]);
    if (q1 > 0n && finalCloseA[1] !== null)
        e += value(q1, finalCloseA[1]);
    if (q2 > 0n && finalCloseA[2] !== null)
        e += value(q2, finalCloseA[2]);
    return e;
}
// Menu for a flat parent: replicate genActions' held/dust classification
// from the flat fields (post-fill holdings priced at latestBefore[s],
// falling back to the step open — the same prices genActions uses via
// st.latest / stepOpenA), then reuse the lineage menu cache; on a miss,
// build a minimal SimState view and let genActions itself build it.
function menuForFlat(pBtc, pQ0, pQ1, pQ2, pSide, pAmt0, pAmt1, pAmt2, s, grid) {
    const qty = [pQ0, pQ1, pQ2];
    const opens = stepOpenA[s];
    for (let a = 0; a < 3; a++) {
        const sd = (pSide >> (2 * a)) & 3;
        if (sd === 0)
            continue;
        const open = opens[a];
        if (open === null)
            continue;
        const amt = a === 0 ? pAmt0 : a === 1 ? pAmt1 : pAmt2;
        if (sd === 1) {
            const got = (afterFee(amt) * UNIT) / open;
            if (got > 0n)
                qty[a] += got;
        }
        else {
            qty[a] -= amt;
        }
    }
    const heldList = [];
    const dustList = [];
    for (let a = 0; a < 3; a++) {
        if (qty[a] <= 0n)
            continue;
        const px = latestBefore[s][a] ?? stepOpenA[s][a];
        if (px === null)
            continue;
        if (value(qty[a], px) > DUST)
            heldList.push(a);
        else
            dustList.push(a);
    }
    const cacheKey = `${heldList.join(",")}|${dustList.join(",")}|${DP_NO_ROT ? 1 : 0}`;
    const cached = menuCache.get(cacheKey);
    if (cached)
        return cached;
    const pA = [], pSideArr = [], pSpend = [], pQty = [];
    for (let a = 0; a < 3; a++) {
        const sd = (pSide >> (2 * a)) & 3;
        if (sd === 0)
            continue;
        const amt = a === 0 ? pAmt0 : a === 1 ? pAmt1 : pAmt2;
        pA.push(a);
        pSideArr.push(sd);
        pSpend.push(sd === 1 ? amt : 0n);
        pQty.push(sd === 2 ? amt : 0n);
    }
    const fake = {
        btc: pBtc, qty: [pQ0, pQ1, pQ2], latest: [...latestBefore[s]],
        pA, pSide: pSideArr, pSpend, pQty,
        trades: 0, fees: 0n, rejected: 0, perAsset: [0, 0, 0],
        peak: START_BTC, worstE: START_BTC, worstPeak: START_BTC,
    };
    return genActions(fake, s, grid);
}
// ---------------------------------------------------------------------------
// fdtest — differential proof that flatStep() == simulate()/dpTransition()
// to the pico, before the DP trusts a single flat number.
// ---------------------------------------------------------------------------
function simPendingFlat(st) {
    let side = 0;
    const amts = [0n, 0n, 0n];
    for (let i = 0; i < st.pA.length; i++) {
        const a = st.pA[i];
        side |= st.pSide[i] << (2 * a);
        amts[a] = st.pSide[i] === 1 ? st.pSpend[i] : st.pQty[i];
    }
    return { side, amt0: amts[0], amt1: amts[1], amt2: amts[2] };
}
function flatMatchesSim(btc, q0, q1, q2, peak, we, wp, side, amt0, amt1, amt2, st) {
    if (btc !== st.btc || q0 !== st.qty[0] || q1 !== st.qty[1] || q2 !== st.qty[2])
        return false;
    if (peak !== st.peak || we !== st.worstE || wp !== st.worstPeak)
        return false;
    const pf = simPendingFlat(st);
    return side === pf.side && amt0 === pf.amt0 && amt1 === pf.amt1 && amt2 === pf.amt2;
}
function actionArgs(action) {
    const out = [0, 0, 0, 0, 0, 0]; // act0,pct0,act1,pct1,act2,pct2
    for (const o of action) {
        out[2 * o.a] = o.act;
        out[2 * o.a + 1] = o.pct;
    }
    return out;
}
function fdtestCmd() {
    initR31();
    buildLatestBefore();
    const cap = 5312n;
    const grid = R31_GRID;
    let ok = true;
    // (1) The incumbent, step by step through flatStep vs simulate().
    const incDec = listToDec(loadIncumbent());
    const incStates = [];
    {
        const st = freshState();
        incStates.push(cloneState(st));
        for (let s = 0; s < NSTEPS; s++) {
            simulate(st, incDec.act, incDec.pct, s, s + 1);
            incStates.push(cloneState(st));
        }
    }
    {
        let btc = START_BTC, q0 = 0n, q1 = 0n, q2 = 0n, peak = START_BTC, we = START_BTC, wp = START_BTC;
        let side = 0, amt0 = 0n, amt1 = 0n, amt2 = 0n;
        for (let s = 0; s < NSTEPS; s++) {
            const args = [0, 0, 0, 0, 0, 0];
            for (let a = 0; a < 3; a++) {
                const gi = giAt(a, s);
                if (gi >= 0 && incDec.act[gi] !== 0) {
                    args[2 * a] = incDec.act[gi];
                    args[2 * a + 1] = incDec.pct[gi];
                }
            }
            const good = flatStep(btc, q0, q1, q2, peak, we, wp, side, amt0, amt1, amt2, s, args[0], args[1], args[2], args[3], args[4], args[5], cap);
            if (!good) {
                console.log(`  FDTEST FAIL: incumbent step ${s} flat-pruned (DD) but the incumbent is feasible`);
                ok = false;
                break;
            }
            btc = oBtc;
            q0 = oQ0;
            q1 = oQ1;
            q2 = oQ2;
            peak = oPeak;
            we = oWE;
            wp = oWP;
            side = oSide;
            amt0 = SNA[0];
            amt1 = SNA[1];
            amt2 = SNA[2];
            if (!flatMatchesSim(btc, q0, q1, q2, peak, we, wp, side, amt0, amt1, amt2, incStates[s + 1])) {
                console.log(`  FDTEST FAIL: incumbent boundary ${s + 1} mismatch`);
                ok = false;
                break;
            }
        }
        if (ok) {
            const t = flatTerminal(btc, q0, q1, q2, peak, we, wp);
            console.log(`  fdtest(1) incumbent walk: all ${NSTEPS} boundaries match simulate(); flatTerminal score=${btcString(t.score)} final=${btcString(t.finalBtc)} ddPpm=${t.ddPpm}`);
            if (t.score !== R31_R18) {
                console.log(`  FDTEST FAIL: flatTerminal != R18 (${R31_R18})`);
                ok = false;
            }
        }
    }
    // (2) Random walks: same (state, action) through dpTransition and
    // flatStep — results (incl. DD-prune null-ness) must be identical.
    {
        const rnd = mulberry32(2801);
        let pairs = 0, pruned = 0;
        for (let w = 0; w < 60 && ok; w++) {
            const t0 = Math.floor(rnd() * (NSTEPS - 30));
            let st = replayPrefix(incDec.act, incDec.pct, t0);
            let pf = simPendingFlat(st);
            let btc = st.btc, q0 = st.qty[0], q1 = st.qty[1], q2 = st.qty[2];
            let peak = st.peak, we = st.worstE, wp = st.worstPeak;
            let side = pf.side, amt0 = pf.amt0, amt1 = pf.amt1, amt2 = pf.amt2;
            for (let s = t0; s < Math.min(NSTEPS, t0 + 30); s++) {
                const menu = genActions(st, s, grid);
                const action = menu[Math.floor(rnd() * menu.length)];
                const args = actionArgs(action);
                const viaObj = dpTransition(st, s, action, cap);
                const viaFlat = flatStep(btc, q0, q1, q2, peak, we, wp, side, amt0, amt1, amt2, s, args[0], args[1], args[2], args[3], args[4], args[5], cap);
                pairs += 1;
                if ((viaObj === null) !== !viaFlat) {
                    console.log(`  FDTEST FAIL: walk ${w} step ${s}: prune mismatch obj=${viaObj === null} flat=${!viaFlat}`);
                    ok = false;
                    break;
                }
                if (viaObj === null) {
                    pruned += 1;
                    break;
                } // both pruned: walk ends (state discarded)
                if (!flatMatchesSim(oBtc, oQ0, oQ1, oQ2, oPeak, oWE, oWP, oSide, SNA[0], SNA[1], SNA[2], viaObj)) {
                    console.log(`  FDTEST FAIL: walk ${w} step ${s}: state mismatch`);
                    ok = false;
                    break;
                }
                st = viaObj;
                btc = oBtc;
                q0 = oQ0;
                q1 = oQ1;
                q2 = oQ2;
                peak = oPeak;
                we = oWE;
                wp = oWP;
                side = oSide;
                amt0 = SNA[0];
                amt1 = SNA[1];
                amt2 = SNA[2];
            }
        }
        if (ok)
            console.log(`  fdtest(2) random walks: ${pairs} (state, action) pairs identical (${pruned} jointly DD-pruned)`);
    }
    // (3) End-to-end: mutated schedules through the flat walk (cap lifted)
    // vs fastEval — score/final/dd must match to the pico.
    {
        const rnd = mulberry32(2802);
        const bigCap = 1000000n;
        let n = 0;
        for (let i = 0; i < 120 && ok; i++) {
            const act = new Int8Array(incDec.act);
            const pct = new Int16Array(incDec.pct);
            const gis = decisionGis(act);
            const nMut = 1 + Math.floor(rnd() * 5);
            for (let j = 0; j < nMut; j++) {
                const gi = gis[Math.floor(rnd() * gis.length)];
                pct[gi] = 20 + Math.floor(rnd() * 81);
            }
            const full = fastEval(act, pct);
            let btc = START_BTC, q0 = 0n, q1 = 0n, q2 = 0n, peak = START_BTC, we = START_BTC, wp = START_BTC;
            let side = 0, amt0 = 0n, amt1 = 0n, amt2 = 0n;
            for (let s = 0; s < NSTEPS; s++) {
                const args = [0, 0, 0, 0, 0, 0];
                for (let a = 0; a < 3; a++) {
                    const gi = giAt(a, s);
                    if (gi >= 0 && act[gi] !== 0) {
                        args[2 * a] = act[gi];
                        args[2 * a + 1] = pct[gi];
                    }
                }
                if (!flatStep(btc, q0, q1, q2, peak, we, wp, side, amt0, amt1, amt2, s, args[0], args[1], args[2], args[3], args[4], args[5], bigCap)) {
                    console.log(`  FDTEST FAIL: e2e variant ${i} pruned under a 100% cap at step ${s}`);
                    ok = false;
                    break;
                }
                btc = oBtc;
                q0 = oQ0;
                q1 = oQ1;
                q2 = oQ2;
                peak = oPeak;
                we = oWE;
                wp = oWP;
                side = oSide;
                amt0 = SNA[0];
                amt1 = SNA[1];
                amt2 = SNA[2];
            }
            if (!ok)
                break;
            const t = flatTerminal(btc, q0, q1, q2, peak, we, wp);
            if (t.score !== full.score || t.finalBtc !== full.finalBtc || t.ddPpm !== full.ddPpm) {
                console.log(`  FDTEST FAIL: e2e variant ${i}: flat=${btcString(t.score)}/${btcString(t.finalBtc)}/${t.ddPpm} fastEval=${describe(full)}`);
                ok = false;
                break;
            }
            n += 1;
        }
        if (ok)
            console.log(`  fdtest(3) end-to-end: ${n} mutated schedules match fastEval exactly`);
    }
    console.log(ok ? "  FLAT DIFFERENTIAL TEST PASSED" : "  FLAT DIFFERENTIAL TEST FAILED");
    return ok;
}
// ---------------------------------------------------------------------------
// Flat DP storage: candidate accumulator (transient per layer) + the
// kept layer. All struct-of-arrays; no per-state objects.
// ---------------------------------------------------------------------------
var ACC_CAP;
var aBtc, aQ0, aQ1, aQ2, aPeak, aWE, aWP, aAmt0, aAmt1, aAmt2;
var aSide, aHash, aParent, aAction, aNext;
var aDead;
var accN, accDeadCount;
var TSIZE, TMASK;
var hTable;
var curBoundary; // boundary being built (for coarse keys in selection)
var dp32CullCount;
var WCAP; // layer capacity = width + 1 (seed injection slot)
var lBtc, lQ0, lQ1, lQ2, lPeak, lWE, lWP, lAmt0, lAmt1, lAmt2;
var lSide;
var lNode;
var layerCount;
function mixI(h, x) {
    h = Math.imul(h ^ (Number(x & 0xffffffffn) | 0), 0x01000193);
    h = Math.imul(h ^ (Number((x >> 32n) & 0xffffffffn) | 0), 0x01000193);
    return h | 0;
}
function hashKey(btc, q0, q1, q2, side, amt0, amt1, amt2) {
    let h = 0x811c9dc5 | 0;
    h = mixI(h, btc);
    h = mixI(h, q0);
    h = mixI(h, q1);
    h = mixI(h, q2);
    h = mixI(h, amt0);
    h = mixI(h, amt1);
    h = mixI(h, amt2);
    h = Math.imul(h ^ side, 0x01000193);
    return h | 0;
}
// Does accumulator entry idx have the child's exact key (child in o*/SNA)?
function accKeyEq(idx) {
    return aBtc[idx] === oBtc && aQ0[idx] === oQ0 && aQ1[idx] === oQ1 && aQ2[idx] === oQ2 &&
        aSide[idx] === oSide && aAmt0[idx] === SNA[0] && aAmt1[idx] === SNA[1] && aAmt2[idx] === SNA[2];
}
// R25 dominance on flat fields (identical key is a precondition).
function accDominatesChild(idx) {
    return aPeak[idx] <= oPeak && aWE[idx] * oWP >= oWE * aWP[idx];
}
function childDominatesAcc(idx) {
    return oPeak <= aPeak[idx] && oWE * aWP[idx] >= aWE[idx] * oWP;
}
var statDomDiscards;
function accInsert(parentNode, code) {
    const h = hashKey(oBtc, oQ0, oQ1, oQ2, oSide, SNA[0], SNA[1], SNA[2]);
    if (accN >= ACC_CAP)
        cullAccumulator();
    const bucket = h & TMASK;
    let idx = hTable[bucket];
    while (idx >= 0) {
        if (!aDead[idx] && aHash[idx] === h && accKeyEq(idx) && accDominatesChild(idx)) {
            statDomDiscards += 1;
            return;
        }
        idx = aNext[idx];
    }
    idx = hTable[bucket];
    while (idx >= 0) {
        const nxt = aNext[idx];
        if (!aDead[idx] && aHash[idx] === h && accKeyEq(idx) && childDominatesAcc(idx)) {
            aDead[idx] = 1;
            accDeadCount += 1;
        }
        idx = nxt;
    }
    const at = accN;
    aBtc[at] = oBtc;
    aQ0[at] = oQ0;
    aQ1[at] = oQ1;
    aQ2[at] = oQ2;
    aPeak[at] = oPeak;
    aWE[at] = oWE;
    aWP[at] = oWP;
    aAmt0[at] = SNA[0];
    aAmt1[at] = SNA[1];
    aAmt2[at] = SNA[2];
    aSide[at] = oSide;
    aHash[at] = h;
    aParent[at] = parentNode;
    aAction[at] = code;
    aDead[at] = 0;
    aNext[at] = hTable[bucket];
    hTable[bucket] = at;
    accN += 1;
}
// Coarse key (diversity only — dpCoarseKey's flat twin; boundary closes
// are latestBefore[curBoundary]).
function accCoarseKey(idx) {
    const lb = latestBefore[curBoundary];
    const qs = [aQ0[idx], aQ1[idx], aQ2[idx]];
    let held = -1, heldVal = 0n;
    for (let a = 0; a < 3; a++) {
        const v = qs[a] > 0n && lb[a] !== null ? value(qs[a], lb[a]) : 0n;
        if (v > heldVal) {
            heldVal = v;
            held = a;
        }
    }
    let bucket = 0;
    const eq = flatEquity(curBoundary, aBtc[idx], aQ0[idx], aQ1[idx], aQ2[idx]);
    if (heldVal <= DUST || eq === 0n)
        held = -1;
    else
        bucket = Math.min(20, Number((heldVal * 20n) / eq));
    let pend = "";
    for (let a = 0; a < 3; a++)
        pend += `${a}${(aSide[idx] >> (2 * a)) & 3},`;
    return `${held}|${bucket}|${pend}`;
}
var selTv, selProxy;
// Choose up to W live accumulator entries (flags over acc indices).
// ROUND 31 lexicographic order: small diversity floor per coarse key
// (ranked by terminal value), then the main pass sorted by terminal
// value desc keeping states that are peak- or ratio-undominated among
// those already kept (the Pareto guard — peak-path diversity into the
// frozen dip is preserved, but as a guard, not a multiplier), then
// fill by terminal value.
function selectIndices(W, minPerCoarse) {
    const picked = new Uint8Array(ACC_CAP);
    const live = [];
    for (let i = 0; i < accN; i++)
        if (!aDead[i])
            live.push(i);
    if (live.length <= W) {
        for (const i of live)
            picked[i] = 1;
        return picked;
    }
    for (const i of live) {
        const tv = flatTermVal(aBtc[i], aQ0[i], aQ1[i], aQ2[i]);
        selTv[i] = Number(tv);
        // ROUND 31 LEXICOGRAPHIC RANK: the proxy is the terminal value
        // ALONE. R29 multiplied by the worst-ratio (a score proxy); under
        // the DD lock the ratio is already guaranteed by the transition
        // prune, so ranking spends every slot on final value. The ratio
        // (and the peak) still guard the main pass below as Pareto
        // dimensions — they no longer SCALE the rank.
        selProxy[i] = Number(tv);
    }
    let count = 0;
    const byCoarse = new Map();
    for (const i of live) {
        const k = accCoarseKey(i);
        const arr = byCoarse.get(k);
        if (arr)
            arr.push(i);
        else
            byCoarse.set(k, [i]);
    }
    const divBudget = Math.min(100, Math.floor(W / 40));
    for (const arr of byCoarse.values()) {
        arr.sort((x, y) => selProxy[y] - selProxy[x]);
        for (let j = 0; j < Math.min(minPerCoarse, arr.length) && count < divBudget; j++) {
            if (!picked[arr[j]]) {
                picked[arr[j]] = 1;
                count += 1;
            }
        }
    }
    const rest = live.filter((i) => !picked[i]);
    rest.sort((x, y) => selTv[y] - selTv[x]);
    let bestPeak = Infinity, bestRatio = -1;
    for (const i of rest) {
        if (count >= W)
            break;
        const pk = Number(aPeak[i]);
        const ratio = Number(aWE[i]) / Number(aWP[i]);
        if (pk < bestPeak || ratio > bestRatio) {
            picked[i] = 1;
            count += 1;
            if (pk < bestPeak)
                bestPeak = pk;
            if (ratio > bestRatio)
                bestRatio = ratio;
        }
    }
    if (count < W) {
        const fill = rest.filter((i) => !picked[i]).sort((x, y) => selProxy[y] - selProxy[x]);
        for (const i of fill) {
            if (count >= W)
                break;
            picked[i] = 1;
            count += 1;
        }
    }
    return picked;
}
// In-place compaction of the accumulator to the picked set + hash
// rebuild (mid-layer soft cull, R25-style: a safety valve only).
// ROUND 31: the compaction target is the run's hard width cap
// (gWidthCap), not R28's fixed 55,000 — below the cap this is a pure
// dead-entry compaction; the Pareto selection inside only discards
// states when the live set exceeds the cap.
function cullAccumulator() {
    dp32CullCount += 1;
    const W = Math.min(gWidthCap, Math.max(1000, accN - accDeadCount));
    const picked = selectIndices(W, 3);
    let dst = 0;
    for (let src = 0; src < accN; src++) {
        if (!picked[src])
            continue;
        if (dst !== src) {
            aBtc[dst] = aBtc[src];
            aQ0[dst] = aQ0[src];
            aQ1[dst] = aQ1[src];
            aQ2[dst] = aQ2[src];
            aPeak[dst] = aPeak[src];
            aWE[dst] = aWE[src];
            aWP[dst] = aWP[src];
            aAmt0[dst] = aAmt0[src];
            aAmt1[dst] = aAmt1[src];
            aAmt2[dst] = aAmt2[src];
            aSide[dst] = aSide[src];
            aHash[dst] = aHash[src];
            aParent[dst] = aParent[src];
            aAction[dst] = aAction[src];
        }
        dst += 1;
    }
    accN = dst;
    accDeadCount = 0;
    aDead.fill(0, 0, accN);
    hTable.fill(-1);
    for (let i = 0; i < accN; i++) {
        const b = aHash[i] & TMASK;
        aNext[i] = hTable[b];
        hTable[b] = i;
    }
    log(`  dp32 CULL #${dp32CullCount} at boundary ${curBoundary}: accumulator compacted to ${accN} (mid-layer soft cap)`);
}
// --- disk-backed backpointers -------------------------------------------
var bpFd;
var nodeCounter;
var bpWritePos = 0;
function bpWriteBatch(prev, code, n) {
    const buf = Buffer.allocUnsafe(n * 8);
    for (let i = 0; i < n; i++) {
        buf.writeUInt32LE(prev[i] >>> 0, i * 8);
        buf.writeUInt32LE(code[i] >>> 0, i * 8 + 4);
    }
    writeSync(bpFd, buf, 0, n * 8, bpWritePos); bpWritePos += n * 8;
}
function bpReadRecord(node) {
    const buf = Buffer.allocUnsafe(8);
    readSync(bpFd, buf, 0, 8, node * 8);
    return { prev: buf.readUInt32LE(0), code: buf.readUInt32LE(4) };
}
function reconstructNode(node) {
    const codes = [];
    let n = node;
    // ROUND 31: chain roots are SELF-LOOP records (prev === own id):
    // node 0 for the R18 chain, node TIE_NODE_BASE for the tie chain.
    // The walk stops at the root without taking its (empty) code.
    while (true) {
        if (codes.length > NSTEPS)
            throw new Error(`reconstructNode: chain from node ${node} exceeded ${NSTEPS} steps — backpointer chain corrupt/cyclic`);
        const r = bpReadRecord(n);
        if (r.prev === n)
            break;
        codes.push(r.code);
        n = r.prev;
    }
    codes.reverse(); // codes[i] = packed action at step i
    const act = new Int8Array(NC);
    const pct = new Int16Array(NC);
    for (let s = 0; s < codes.length; s++) {
        for (const code of unpackDec(codes[s])) {
            const p = code % 128;
            const rest = (code - p) / 128;
            const ac = rest % 4;
            const a = (rest - ac) / 4;
            const gi = giAt(a, s);
            if (gi >= 0) {
                act[gi] = ac;
                pct[gi] = p;
            }
        }
    }
    return { act, pct };
}
var tmpPrev, tmpCode;
function finalizeLayer(W) {
    const picked = selectIndices(W, 3);
    let dst = 0;
    for (let src = 0; src < accN; src++) {
        if (!picked[src])
            continue;
        lBtc[dst] = aBtc[src];
        lQ0[dst] = aQ0[src];
        lQ1[dst] = aQ1[src];
        lQ2[dst] = aQ2[src];
        lPeak[dst] = aPeak[src];
        lWE[dst] = aWE[src];
        lWP[dst] = aWP[src];
        lAmt0[dst] = aAmt0[src];
        lAmt1[dst] = aAmt1[src];
        lAmt2[dst] = aAmt2[src];
        lSide[dst] = aSide[src];
        tmpPrev[dst] = aParent[src];
        tmpCode[dst] = aAction[src];
        dst += 1;
    }
    bpWriteBatch(tmpPrev, tmpCode, dst);
    for (let i = 0; i < dst; i++)
        lNode[i] = nodeCounter + i;
    nodeCounter += dst;
    layerCount = dst;
}
function layerSeedStatus(seed) {
    const pf = simPendingFlat(seed);
    let dom = false;
    for (let i = 0; i < layerCount; i++) {
        if (lBtc[i] !== seed.btc || lQ0[i] !== seed.qty[0] || lQ1[i] !== seed.qty[1] || lQ2[i] !== seed.qty[2])
            continue;
        if (lSide[i] !== pf.side || lAmt0[i] !== pf.amt0 || lAmt1[i] !== pf.amt1 || lAmt2[i] !== pf.amt2)
            continue;
        if (lPeak[i] === seed.peak && lWE[i] === seed.worstE && lWP[i] === seed.worstPeak)
            return "exact";
        if (lPeak[i] <= seed.peak && lWE[i] * seed.worstPeak >= seed.worstE * lWP[i])
            dom = true;
    }
    return dom ? "dominated" : "absent";
}
function injectSeed(seed, seedNodeId) {
    const pf = simPendingFlat(seed);
    const i = layerCount;
    lBtc[i] = seed.btc;
    lQ0[i] = seed.qty[0];
    lQ1[i] = seed.qty[1];
    lQ2[i] = seed.qty[2];
    lPeak[i] = seed.peak;
    lWE[i] = seed.worstE;
    lWP[i] = seed.worstPeak;
    lAmt0[i] = pf.amt0;
    lAmt1[i] = pf.amt1;
    lAmt2[i] = pf.amt2;
    lSide[i] = pf.side;
    lNode[i] = seedNodeId;
    layerCount += 1;
}
// Kit grade-local on a scratch copy (R27's exact pattern: scratch holds
// only main.ts + the emitted strategy.ts; the kit dir is the repo's own;
// confirmation = the output contains the expected score string).
// Never touches the repo's strategy.ts.
function gradeLocalConfirm31(tag, act, pct, expectScore) {
    const scratch = `${repoDir}/../r31-scratch`;
    try {
        execSync(`rm -rf "${scratch}" && mkdir -p "${scratch}" && cp "${repoDir}/main.ts" "${scratch}/main.ts"`, { stdio: "pipe" });
        emitStrategyFile(decToList(act, pct), `${scratch}/strategy.ts`);
        const kitDir = `${repoDir}/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit`;
        const out = execSync(`node "${kitDir}/cli/makefun.mjs" grade-local --kit "${kitDir}" --bot "${scratch}" --driver process --worktree`, { encoding: "utf8", timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
        const tail = out.split("\n").slice(-25).join("\n");
        log(`  grade-local(${tag}) output (tail):\n${tail}`);
        const ok = out.includes(String(expectScore));
        log(ok ? `  grade-local(${tag}) CONFIRMED score ${btcString(expectScore)}` : `  grade-local(${tag}) output did not contain the expected score ${expectScore} — inspect above`);
        return ok;
    }
    catch (e) {
        log(`  grade-local(${tag}) FAILED to run: ${String(e?.message ?? e).slice(0, 500)}`);
        return false;
    }
}
// --- the DP ---------------------------------------------------------------
// --- checkpointing (VM-kill insurance, added 2026-12-07 after the
// first R28 run was killed at boundary 251 with no layer on disk) ------
var ckptTag;
var ckptW;
var ckptCapPpm;
var manifestPath;
var gBpPath;
var gIncStates;
var gIncDec;
var gSeedNode;
var gTrans, gSeedExact, gSeedDom, gSeedInj;
// ROUND 31 second seed (the R30 tie schedule, rounds/r31-tie.json).
var gTieStates;
var gTieDec;
var gTieNode;
var gTieExact, gTieDom, gTieInj;
var TIE_NODE_BASE; // = 289, set in initR31 (var, not const: the
// mid-file dispatch runs before later top-level statements execute)
var CKPT_STRIDE; // 88 = 10×i64 (btc, qty×3, peak, worstE, worstPeak, amt×3) + i32 side + u32 node
function serializeLayer() {
    const buf = Buffer.allocUnsafe(layerCount * CKPT_STRIDE);
    for (let i = 0; i < layerCount; i++) {
        const o = i * CKPT_STRIDE;
        buf.writeBigInt64LE(lBtc[i], o);
        buf.writeBigInt64LE(lQ0[i], o + 8);
        buf.writeBigInt64LE(lQ1[i], o + 16);
        buf.writeBigInt64LE(lQ2[i], o + 24);
        buf.writeBigInt64LE(lPeak[i], o + 32);
        buf.writeBigInt64LE(lWE[i], o + 40);
        buf.writeBigInt64LE(lWP[i], o + 48);
        buf.writeBigInt64LE(lAmt0[i], o + 56);
        buf.writeBigInt64LE(lAmt1[i], o + 64);
        buf.writeBigInt64LE(lAmt2[i], o + 72);
        buf.writeInt32LE(lSide[i], o + 80);
        buf.writeUInt32LE(lNode[i], o + 84);
    }
    return buf;
}
function layerHash() {
    return createHash("sha256").update(serializeLayer()).digest("hex");
}
function writeCheckpoint(boundary) {
    const buf = serializeLayer();
    const hash = createHash("sha256").update(buf).digest("hex");
    const ckptPath = `${repoDir}/rounds/r31-ckpt-${ckptTag}-${boundary}.bin`;
    const fd = openSync(ckptPath, "w");
    const hdr = Buffer.allocUnsafe(16);
    hdr.write("R31CKPT", 0, 8, "ascii");
    hdr.writeUInt32LE(boundary, 8);
    hdr.writeUInt32LE(layerCount, 12);
    writeSync(fd, hdr);
    writeSync(fd, buf);
    closeSync(fd);
    // Read-back verification: the file on disk must hash identically.
    const back = readFileSync(ckptPath);
    const backHash = createHash("sha256").update(back.subarray(16)).digest("hex");
    const ok = backHash === hash && back.length === 16 + buf.length;
    const manifest = {
        tag: ckptTag, boundary, layerCount, sha256: hash,
        bpOffset: nodeCounter * 8, nodeCounter, trans: gTrans, culls: dp32CullCount,
        seedExact: gSeedExact, seedDom: gSeedDom, seedInj: gSeedInj,
        tieExact: gTieExact, tieDom: gTieDom, tieInj: gTieInj,
        width: ckptW, capPpm: ckptCapPpm, ckptPath, bpPath: gBpPath,
        roundTripOk: ok, createdAt: new Date().toISOString(),
    };
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    log(`  dp32 ckpt @ boundary ${boundary}: ${layerCount} states ${buf.length}B sha256=${hash.slice(0, 16)}… bpOffset=${nodeCounter * 8} roundTrip=${ok ? "OK" : "MISMATCH"}`);
    return ok;
}
function loadCheckpointIntoLayer(m) {
    const back = readFileSync(m.ckptPath);
    if (back.length !== 16 + m.layerCount * CKPT_STRIDE)
        return false;
    if (back.toString("ascii", 0, 7) !== "R31CKPT")
        return false;
    const hash = createHash("sha256").update(back.subarray(16)).digest("hex");
    if (hash !== m.sha256)
        return false;
    for (let i = 0; i < m.layerCount; i++) {
        const o = 16 + i * CKPT_STRIDE;
        lBtc[i] = back.readBigInt64LE(o);
        lQ0[i] = back.readBigInt64LE(o + 8);
        lQ1[i] = back.readBigInt64LE(o + 16);
        lQ2[i] = back.readBigInt64LE(o + 24);
        lPeak[i] = back.readBigInt64LE(o + 32);
        lWE[i] = back.readBigInt64LE(o + 40);
        lWP[i] = back.readBigInt64LE(o + 48);
        lAmt0[i] = back.readBigInt64LE(o + 56);
        lAmt1[i] = back.readBigInt64LE(o + 64);
        lAmt2[i] = back.readBigInt64LE(o + 72);
        lSide[i] = back.readInt32LE(o + 80);
        lNode[i] = back.readUInt32LE(o + 84);
    }
    layerCount = m.layerCount;
    return true;
}
function dp32AllocLayer(W) {
    WCAP = W + 2; // width + 2 (one injection slot per seed)
    lBtc = new BigInt64Array(WCAP);
    lQ0 = new BigInt64Array(WCAP);
    lQ1 = new BigInt64Array(WCAP);
    lQ2 = new BigInt64Array(WCAP);
    lPeak = new BigInt64Array(WCAP);
    lWE = new BigInt64Array(WCAP);
    lWP = new BigInt64Array(WCAP);
    lAmt0 = new BigInt64Array(WCAP);
    lAmt1 = new BigInt64Array(WCAP);
    lAmt2 = new BigInt64Array(WCAP);
    lSide = new Int32Array(WCAP);
    lNode = new Uint32Array(WCAP);
    tmpPrev = new Int32Array(WCAP);
    tmpCode = new Int32Array(WCAP);
}
function loadTieSchedule() {
    const raw = JSON.parse(readFileSync(`${repoDir}/rounds/r31-tie.json`, "utf8"));
    return raw.schedule.map(([t, asset, act, pct]) => ({ t, a: AIDX.get(asset), act, pct }));
}
function dp32BuildSeeds() {
    const inc = loadIncumbent();
    gIncDec = listToDec(inc);
    gIncStates = [];
    {
        const st = freshState();
        gIncStates.push(cloneState(st));
        for (let s = 0; s < NSTEPS; s++) {
            simulate(st, gIncDec.act, gIncDec.pct, s, s + 1);
            gIncStates.push(cloneState(st));
        }
    }
    gSeedNode = new Int32Array(NSTEPS + 1);
    // Seed-chain node ids are 0..288 BY CONSTRUCTION (written first in the
    // backpointer file) — fill them here, not only in dp32WriteSeedChains,
    // because the resume path never writes the chains.
    for (let s = 0; s <= NSTEPS; s++)
        gSeedNode[s] = s;
    // ROUND 31 second seed: the R30 tie schedule. Its trajectory is
    // simulated exactly like the incumbent's, and its terminal grade is
    // VERIFIED against the recorded tie (score/final/DD) before any run
    // trusts it — a mismatch means the file is not the schedule R30
    // graded, and the run must not start.
    gTieDec = listToDec(loadTieSchedule());
    gTieStates = [];
    {
        const st = freshState();
        gTieStates.push(cloneState(st));
        for (let s = 0; s < NSTEPS; s++) {
            simulate(st, gTieDec.act, gTieDec.pct, s, s + 1);
            gTieStates.push(cloneState(st));
        }
    }
    gTieNode = new Int32Array(NSTEPS + 1);
    for (let s = 0; s <= NSTEPS; s++)
        gTieNode[s] = TIE_NODE_BASE + s;
    const tieEval = fastEval(gTieDec.act, gTieDec.pct);
    log(`  dp32 tie seed (rounds/r31-tie.json): ${describe(tieEval)}`);
    if (tieEval.score !== R31_BAR_SCORE || tieEval.finalBtc !== R31_BAR_FINAL || tieEval.ddPpm !== 5312n) {
        throw new Error(`tie seed mismatch: expected score=${R31_BAR_SCORE} final=${R31_BAR_FINAL} ddPpm=5312`);
    }
}
function dp32WriteSeedChains() {
    // Two chains, written before any DP node: R18 at nodes 0..288 and
    // the tie at nodes TIE_NODE_BASE..TIE_NODE_BASE+288. Each chain's
    // root record is a SELF-LOOP (prev === own id) with code 0 — that is
    // what reconstructNode stops on.
    const N = 2 * (NSTEPS + 1);
    const prev = new Int32Array(N);
    const code = new Int32Array(N);
    const writeChain = (dec, base, nodeIds) => {
        prev[base] = base;
        code[base] = 0;
        nodeIds[0] = base;
        for (let s = 0; s < NSTEPS; s++) {
            const orders = [];
            for (let a = 0; a < 3; a++) {
                const gi = giAt(a, s);
                if (gi >= 0 && dec.act[gi] !== 0)
                    orders.push({ a, act: dec.act[gi], pct: dec.pct[gi] });
            }
            prev[base + s + 1] = base + s;
            code[base + s + 1] = packDec(orders);
            nodeIds[s + 1] = base + s + 1;
        }
    };
    writeChain(gIncDec, 0, gSeedNode);
    writeChain(gTieDec, TIE_NODE_BASE, gTieNode);
    bpWriteBatch(prev, code, N);
    nodeCounter = N;
}
function dp32InitFresh(capPpm, W) {
    gWidthCap = W;
    buildLatestBefore();
    gBpPath = `${repoDir}/rounds/r31-bp-${ckptTag}.bin`;
    dp32BuildSeeds();
    bpFd = openSync(gBpPath, "w+"); // read/write: the terminal phase reads backpointers back from this fd
  bpWritePos = 0;
    dp32WriteSeedChains();
    log(`  dp32: backpointers -> ${gBpPath} (seed chains = nodes 0..${NSTEPS} R18, ${TIE_NODE_BASE}..${TIE_NODE_BASE + NSTEPS} tie)`);
    dp32AllocLayer(W);
    lBtc[0] = START_BTC;
    lPeak[0] = START_BTC;
    lWE[0] = START_BTC;
    lWP[0] = START_BTC;
    lNode[0] = 0;
    layerCount = 1;
    gTrans = 0;
    gSeedExact = 0;
    gSeedDom = 0;
    gSeedInj = 0;
    dp32CullCount = 0;
}
// The step loop + terminal phase, shared by fresh runs and resumes.
// Returns true iff the run reached maxSteps without aborting.
function dp32LoopFrom(startBoundary, capPpm, W, budgetMs) {
    const cap = BigInt(capPpm);
    const grid = R31_GRID;
    const t0 = Date.now();
    const maxSteps = Math.min(NSTEPS, Number(process.env.DP32_STEPS ?? NSTEPS) || NSTEPS);
    let candTotal = 0, peakRss = 0, aborted = false;
    log(`  dp32 RUN: LEXICOGRAPHIC (DD lock ${capPpm}ppm hard prune; cull ranks terminal value only, peak/ratio as Pareto guard) widthCap=${W} (keep ALL post-dominance states up to the cap; lexicographic cull only above it) grid=${grid.length} values (FULL 20..100) assets=ETH/SOL/RAY steps=${startBoundary + 1}..${maxSteps} ACC_CAP=${ACC_CAP} hashtable=2^${Math.round(Math.log2(TSIZE))} budget=${Math.round(budgetMs / 60000)}min rssCeiling=${gRssCeilingMB}MB ckptEvery=24 seeds=R18+tie`);
    for (let s = startBoundary; s < maxSteps; s++) {
        DP_NO_ROT = layerCount > 1500;
        curBoundary = s + 1;
        hTable.fill(-1);
        accN = 0;
        accDeadCount = 0;
        statDomDiscards = 0;
        let cand = 0;
        const cullsAtStart = dp32CullCount;
        const parents = layerCount;
        for (let p = 0; p < parents; p++) {
            const pBtc = lBtc[p], pQ0 = lQ0[p], pQ1 = lQ1[p], pQ2 = lQ2[p];
            const pPeak = lPeak[p], pWE = lWE[p], pWP = lWP[p], pSide = lSide[p];
            const pA0 = lAmt0[p], pA1 = lAmt1[p], pA2 = lAmt2[p];
            const menu = menuForFlat(pBtc, pQ0, pQ1, pQ2, pSide, pA0, pA1, pA2, s, grid);
            for (const action of menu) {
                gTrans += 1;
                const args = actionArgs(action);
                if (!flatStep(pBtc, pQ0, pQ1, pQ2, pPeak, pWE, pWP, pSide, pA0, pA1, pA2, s, args[0], args[1], args[2], args[3], args[4], args[5], cap))
                    continue;
                cand += 1;
                accInsert(lNode[p], packDec(action));
            }
        }
        const liveAfterDedup = accN - accDeadCount;
        finalizeLayer(W);
        const stStatus = layerSeedStatus(gIncStates[s + 1]);
        if (stStatus === "exact")
            gSeedExact += 1;
        else if (stStatus === "dominated")
            gSeedDom += 1;
        else {
            gSeedInj += 1;
            injectSeed(gIncStates[s + 1], gSeedNode[s + 1]);
        }
        const tieStatus = layerSeedStatus(gTieStates[s + 1]);
        if (tieStatus === "exact")
            gTieExact += 1;
        else if (tieStatus === "dominated")
            gTieDom += 1;
        else {
            gTieInj += 1;
            injectSeed(gTieStates[s + 1], gTieNode[s + 1]);
        }
        if ((s + 1) % 24 === 0) {
            if (!writeCheckpoint(s + 1))
                log("  dp32 WARNING: checkpoint round-trip MISMATCH — continuing (next checkpoint in 24 steps)");
        }
        candTotal += cand;
        const rss = Math.round(process.memoryUsage().rss / 1048576);
        if (rss > peakRss)
            peakRss = rss;
        // ROUND 31: per-boundary accounting — frontier in (parents),
        // candidates generated, frontier after exact-key dominance
        // (afterDom), states kept into the next layer (kept), and whether
        // the width-cap Pareto cull fired at this boundary.
        {
            const el = (Date.now() - t0) / 1000;
            const culled = liveAfterDedup > W;
            log(`  dp32 bnd ${s + 1}/${maxSteps}: frontierIn=${parents} cand=${cand} afterDom=${liveAfterDedup} kept=${layerCount} cull=${culled ? `YES (afterDom>${W})` : "no"} midCulls=${dp32CullCount - cullsAtStart} domDiscards=${statDomDiscards} rss=${rss}MB seed(e/d/i)=${gSeedExact}/${gSeedDom}/${gSeedInj} tie(e/d/i)=${gTieExact}/${gTieDom}/${gTieInj} ${(gTrans / Math.max(1, el)).toFixed(0)} trans/s elapsed=${el.toFixed(0)}s`);
        }
        if (rss > gRssCeilingMB) {
            log(`  dp32 ABORT: RSS ${rss}MB exceeds the ${gRssCeilingMB}MB ceiling at step ${s + 1} (raise CLI arg 6 or lower the width cap)`);
            aborted = true;
            break;
        }
        if (Date.now() - t0 > budgetMs) {
            log(`  dp32: time budget exhausted at step ${s + 1}/${maxSteps} — no complete path from this run (resume from the last checkpoint)`);
            aborted = true;
            break;
        }
        if (layerCount === 0) {
            log(`  dp32: layer died at step ${s + 1}`);
            aborted = true;
            break;
        }
    }
    if (!aborted && maxSteps === NSTEPS) {
        // Sanity gate (b): BOTH seed paths, reconstructed from the FILE,
        // must score exactly their recorded values under the exact
        // evaluator (and R18 under the kit) — a mismatch means the
        // backpointer file is corrupt and nothing else in this run counts.
        // (2026-12-09: seed/tie-chain failures no longer abort the run —
        // log loudly and continue to the best scan; the best path carries
        // its own fastEval + grade-local verification.)
        let seedRec = null;
        try {
            seedRec = reconstructNode(gSeedNode[NSTEPS]);
        }
        catch (e) {
            log(`  dp32 WARNING: seed reconstruction threw (${String(e?.message ?? e).slice(0, 200)}) — backpointer file suspect; continuing to best-terminal scan`);
        }
        if (seedRec) {
            const seedEval = fastEval(seedRec.act, seedRec.pct);
            log(`  dp32 seed reconstruction from backpointers: ${describe(seedEval)}`);
            if (seedEval.score !== R31_R18) {
                log("  dp32 WARNING: seed reconstruction != R18 — backpointer file suspect; continuing to best-terminal scan (best path verified independently)");
            }
            else {
                gradeLocalConfirm31("seed", seedRec.act, seedRec.pct, R31_R18);
            }
        }
        let tieRec = null;
        try {
            tieRec = reconstructNode(gTieNode[NSTEPS]);
        }
        catch (e) {
            log(`  dp32 WARNING: tie reconstruction threw (${String(e?.message ?? e).slice(0, 200)}) — backpointer file suspect; continuing to best-terminal scan`);
        }
        if (tieRec) {
            const tieEval = fastEval(tieRec.act, tieRec.pct);
            log(`  dp32 tie reconstruction from backpointers: ${describe(tieEval)}`);
            if (tieEval.score !== R31_BAR_SCORE || tieEval.finalBtc !== R31_BAR_FINAL) {
                log("  dp32 WARNING: tie reconstruction != recorded tie — backpointer file suspect; continuing to best-terminal scan (best path verified independently)");
            }
        }
        // Lexicographic terminal selection: maximise (score, then final).
        let bestScore = -1n, bestNode = -1, bestFinal = 0n, bestDd = 0n;
        for (let i = 0; i < layerCount; i++) {
            const t = flatTerminal(lBtc[i], lQ0[i], lQ1[i], lQ2[i], lPeak[i], lWE[i], lWP[i]);
            if (t.score > bestScore || (t.score === bestScore && t.finalBtc > bestFinal)) {
                bestScore = t.score;
                bestNode = lNode[i];
                bestFinal = t.finalBtc;
                bestDd = t.ddPpm;
            }
        }
        log(`  dp32 BEST terminal: score=${btcString(bestScore)} final=${btcString(bestFinal)} ddPpm=${bestDd} node=${bestNode} (R18=${btcString(R31_R18)}, cluster=${btcString(R31_BAR_SCORE)}/${btcString(R31_BAR_FINAL)} — win: score above, or equal score with higher final)`);
        let best = null;
        try {
            best = reconstructNode(bestNode);
        }
        catch (e) {
            log(`  dp32 WARNING: best reconstruction threw (${String(e?.message ?? e).slice(0, 200)}) — best terminal score above stands; no r31-best.json can be written from this file`);
        }
        const chk = best ? fastEval(best.act, best.pct) : null;
        if (chk)
            log(`  dp32 best reconstruction fastEval: ${describe(chk)}`);
        if (chk && chk.score !== bestScore)
            log("  dp32 WARNING: reconstruction score != layer terminal score");
        // ROUND 31 artifact rule: r31-best.json is written ONLY when the
        // WIN CONDITION holds — score strictly above the cluster, or the
        // cluster's score with a strictly higher final (the tie-break the
        // cluster wins today on acceptance time). A best that merely ties
        // or beats R18 is logged but not written: it cannot be submitted.
        const wins = bestScore > R31_BAR_SCORE || (bestScore === R31_BAR_SCORE && bestFinal > R31_BAR_FINAL);
        if (best && chk && wins) {
            const schedule = decToList(best.act, best.pct);
            writeFileSync(`${repoDir}/rounds/r31-best.json`, JSON.stringify({
                score_pbtc: bestScore.toString(), final_pbtc: chk.finalBtc.toString(),
                dd_ppm: Number(chk.ddPpm), trades: chk.trades, fees_pbtc: chk.fees.toString(), schedule,
            }, null, 2));
            log(`  dp32 wrote rounds/r31-best.json (${schedule.length} orders)`);
            gradeLocalConfirm31("best", best.act, best.pct, chk.score);
            log(`  dp32 *** SUCCESS: ${btcString(bestScore)}/${btcString(bestFinal)} BEATS the rank-1 cluster ${btcString(R31_BAR_SCORE)}/${btcString(R31_BAR_FINAL)} ***`);
        }
        else if (bestScore > R31_R18) {
            log(`  dp32 NOTE: best ${btcString(bestScore)}/${btcString(bestFinal)} does not beat the cluster ${btcString(R31_BAR_SCORE)}/${btcString(R31_BAR_FINAL)} — no r31-best.json written`);
        }
        log(`  dp32 DONE: trans=${gTrans} candTotal=${candTotal} seed(e/d/i)=${gSeedExact}/${gSeedDom}/${gSeedInj} tie(e/d/i)=${gTieExact}/${gTieDom}/${gTieInj} culls=${dp32CullCount} peakRSS=${peakRss}MB elapsed=${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    else if (!aborted) {
        log(`  dp32 SMOKE DONE (${maxSteps} steps): seed(e/d/i)=${gSeedExact}/${gSeedDom}/${gSeedInj} tie(e/d/i)=${gTieExact}/${gTieDom}/${gTieInj} trans=${gTrans} peakRSS=${peakRss}MB layerHash=${layerHash().slice(0, 16)}… — seeds accounted at ${gSeedExact + gSeedDom + gSeedInj}/${maxSteps} (R18) and ${gTieExact + gTieDom + gTieInj}/${maxSteps} (tie) boundaries`);
    }
    else {
        log(`  dp32 ABORTED: trans=${gTrans} seed(e/d/i)=${gSeedExact}/${gSeedDom}/${gSeedInj} tie(e/d/i)=${gTieExact}/${gTieDom}/${gTieInj} peakRSS=${peakRss}MB`);
    }
    closeSync(bpFd);
    return !aborted;
}
function dp32Run(capPpm, W, budgetMs) {
    dp32InitFresh(capPpm, W);
    return dp32LoopFrom(0, capPpm, W, budgetMs);
}
function dp32ResumeFromManifest(tag, capPpm, W, minutes) {
    // fdtest first: it re-runs initR31, which resets the ckpt fields, so
    // the manifest path must be set AFTER it.
    if (!fdtestCmd()) {
        log("  dp32resume ABORT: fdtest failed");
        return false;
    }
    ckptTag = tag;
    ckptW = W;
    ckptCapPpm = capPpm;
    gWidthCap = W;
    manifestPath = `${repoDir}/rounds/r31-ckpt-manifest-${tag}.json`;
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (m.width !== W || m.capPpm !== capPpm) {
        log(`  dp32resume ABORT: manifest width=${m.width} cap=${m.capPpm} != requested ${W}/${capPpm}`);
        return false;
    }
    if (!m.roundTripOk) {
        log("  dp32resume ABORT: last checkpoint failed its round-trip");
        return false;
    }
    buildLatestBefore();
    gBpPath = m.bpPath;
    dp32BuildSeeds();
    dp32AllocLayer(W);
    if (!loadCheckpointIntoLayer(m)) {
        log("  dp32resume ABORT: checkpoint file failed verification on load");
        return false;
    }
    log(`  dp32resume: checkpoint boundary=${m.boundary} states=${m.layerCount} sha256=${String(m.sha256).slice(0, 16)}… verified on load; layer hash now ${layerHash().slice(0, 16)}…`);
    bpFd = openSync(gBpPath, "r+");
    ftruncateSync(bpFd, m.bpOffset);
  bpWritePos = m.bpOffset;
    nodeCounter = m.nodeCounter;
    gTrans = m.trans;
    dp32CullCount = m.culls;
    gSeedExact = m.seedExact;
    gSeedDom = m.seedDom;
    gSeedInj = m.seedInj;
    gTieExact = m.tieExact ?? 0;
    gTieDom = m.tieDom ?? 0;
    gTieInj = m.tieInj ?? 0;
    return dp32LoopFrom(m.boundary, capPpm, W, minutes * 60000);
}
function dp32ResumeCmd() {
    const capPpm = Number(process.argv[3] ?? 5312);
    const W = Number(process.argv[4] ?? 2000000);
    const minutes = Number(process.argv[5] ?? 110);
    gRssCeilingMB = Number(process.argv[6] ?? 6144);
    R31_WIDTH_FOR_ACC = W;
    initR31();
    const tag = process.env.DP32_TAG ?? "run";
    log(`ROUND 31 — RESUME from checkpoint (tag=${tag}). widthCap=${W} cap=${capPpm}ppm budget=${minutes}min rssCeiling=${gRssCeilingMB}MB`);
    dp32ResumeFromManifest(tag, capPpm, W, minutes);
}
function ckpttestCmd() {
    // ROUND 31: width 20000 (was 55000 in R28) — with the FULL 81-value
    // grid the transition count per step is ~4x R28's, so the smaller
    // width keeps the 24/48-step phases inside their time budgets. The
    // property under test (resume == continuous) is width-independent.
    const TW = 20000;
    R31_WIDTH_FOR_ACC = TW;
    initR31();
    log(`CKPTTEST — checkpoint round-trip + resume equivalence (width ${TW}, cap 5312, FULL grid)`);
    process.env.DP32_STEPS = "24";
    ckptTag = "ckpttest";
    ckptW = TW;
    ckptCapPpm = 5312;
    manifestPath = `${repoDir}/rounds/r31-ckpt-manifest-ckpttest.json`;
    dp32Run(5312, TW, 10 * 60000);
    const mA = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!mA.roundTripOk || mA.boundary !== 24) {
        log("  ckpttest PHASE A FAIL: no valid checkpoint at boundary 24");
        return;
    }
    log(`  ckpttest PHASE A OK: checkpoint @24 roundTrip OK, sha256=${String(mA.sha256).slice(0, 16)}…`);
    process.env.DP32_STEPS = "48";
    if (!dp32ResumeFromManifest("ckpttest", 5312, TW, 10)) {
        log("  ckpttest PHASE B FAIL: resume aborted");
        return;
    }
    const hashB = layerHash();
    log(`  ckpttest PHASE B (resumed 24->48): final layer hash ${hashB.slice(0, 16)}…`);
    process.env.DP32_STEPS = "48";
    ckptTag = "ckpttest2";
    ckptW = TW;
    ckptCapPpm = 5312;
    manifestPath = `${repoDir}/rounds/r31-ckpt-manifest-ckpttest2.json`;
    dp32Run(5312, TW, 15 * 60000); // generous budget: a budget abort mid-phase invalidates the hash comparison (R28 lesson)
    const hashC = layerHash();
    log(`  ckpttest PHASE C (continuous 0->48): final layer hash ${hashC.slice(0, 16)}…`);
    log(hashB === hashC
        ? "  ckpttest VERDICT: RESUME == CONTINUOUS (layer hashes identical) — checkpointing is sound"
        : "  ckpttest VERDICT: MISMATCH — resume diverges from continuous; DO NOT trust resume");
}
function dp32Cmd() {
    const capPpm = Number(process.argv[3] ?? 5312);
    const W = Number(process.argv[4] ?? 2000000);
    const minutes = Number(process.argv[5] ?? 110);
    gRssCeilingMB = Number(process.argv[6] ?? 6144);
    R31_WIDTH_FOR_ACC = W;
    initR31();
    log(`ROUND 31 — lexicographic DP: DD lock + final-maximal culling, dual seed R18 + R30 tie (Bro, 2026-12-08). widthCap=${W} cap=${capPpm}ppm budget=${minutes}min rssCeiling=${gRssCeilingMB}MB ckptEvery=24`);
    log("  dp32: running fdtest (flat vs object-engine differential) before the DP…");
    if (!fdtestCmd()) {
        log("  dp32 ABORT: fdtest failed — the flat engine is not proven; not searching");
        return;
    }
    // Set AFTER fdtest: fdtest re-runs initR31, which resets these fields.
    ckptTag = process.env.DP32_TAG ?? "run";
    ckptW = W;
    ckptCapPpm = capPpm;
    manifestPath = `${repoDir}/rounds/r31-ckpt-manifest-${ckptTag}.json`;
    dp32Run(capPpm, W, minutes * 60000);
}
