// r29-terminal-best.mjs — score the terminal layer of a DP checkpoint
// WITHOUT needing its backpointer file (the R29-A resume bug destroyed the
// bp file, so no schedule can be reconstructed — but the checkpoint's
// layer states are intact, and flatTerminal() scores them exactly).
//
// Usage (repo root / package dir, kit dataset must sit next to this file):
//   node r29-terminal-best.mjs <checkpoint.bin> [manifest.json]
//
// Prints the top-5 terminal states by score + verdict vs R18
// (1429528558576) and the rank-1 bar (1429528558583).
// Validated 2026-12-09 against the R28 final checkpoint
// (rounds/r28-ckpt-run-288.bin): must report max = 1429528558576
// (R28 converged on R18 exactly).
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const UNIT = 1_000_000_000_000n;
const STEP_MS = 900_000;
const ASSETS = ["ETH", "SOL", "RAY"];
const AIDX = new Map(ASSETS.map((a, i) => [a, i]));
const R18 = 1429528558576n;
const BAR = 1429528558583n;

const kitDir = new URL(
  "./u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit",
  import.meta.url,
).pathname;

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

// latestBefore[288]: last close per asset (== final closes).
function finalCloses(steps) {
  const cur = [null, null, null];
  for (const step of steps) for (const cd of step) cur[cd.a] = cd.c;
  return cur;
}

const value = (q, p) => (q * p) / UNIT;
const afterFee = (x) => (x * 9_970n) / 10_000n;

function flatTerminal(btc, q0, q1, q2, peak, worstE, worstPeak, lb) {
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

const ckptPath = process.argv[2];
if (!ckptPath) {
  console.error("usage: node r29-terminal-best.mjs <checkpoint.bin> [manifest.json]");
  process.exit(2);
}
const buf = readFileSync(ckptPath);
const magic = buf.toString("ascii", 0, 7);
if (magic !== "R29CKPT" && magic !== "R28CKPT") {
  console.error(`bad checkpoint magic: ${JSON.stringify(magic)}`);
  process.exit(1);
}
const boundary = buf.readUInt32LE(8);
const layerCount = buf.readUInt32LE(12);
const STRIDE = 88;
if (buf.length !== 16 + layerCount * STRIDE) {
  console.error(`size mismatch: file ${buf.length}B, expected ${16 + layerCount * STRIDE}B`);
  process.exit(1);
}
if (process.argv[3]) {
  const m = JSON.parse(readFileSync(process.argv[3], "utf8"));
  const hash = createHash("sha256").update(buf.subarray(16)).digest("hex");
  console.log(`manifest: boundary=${m.boundary} layerCount=${m.layerCount} sha256=${hash === m.sha256 ? "MATCH" : "MISMATCH (" + hash.slice(0, 16) + "… vs " + String(m.sha256).slice(0, 16) + "…)"}`);
  if (hash !== m.sha256) process.exit(1);
}

const steps = loadSteps();
const lb = finalCloses(steps);
console.log(`checkpoint: boundary=${boundary} states=${layerCount} magic=${magic}`);
console.log(`final closes (pBTC per unit): ETH=${lb[0]} SOL=${lb[1]} RAY=${lb[2]}`);

const top = [];
for (let i = 0; i < layerCount; i++) {
  const o = 16 + i * STRIDE;
  const btc = buf.readBigInt64LE(o);
  const q0 = buf.readBigInt64LE(o + 8);
  const q1 = buf.readBigInt64LE(o + 16);
  const q2 = buf.readBigInt64LE(o + 24);
  const peak = buf.readBigInt64LE(o + 32);
  const we = buf.readBigInt64LE(o + 40);
  const wp = buf.readBigInt64LE(o + 48);
  const node = buf.readUInt32LE(o + 84);
  const t = flatTerminal(btc, q0, q1, q2, peak, we, wp, lb);
  const entry = { score: t.score, finalBtc: t.finalBtc, ddPpm: t.ddPpm, node };
  if (top.length < 5 || t.score > top[top.length - 1].score) {
    top.push(entry);
    top.sort((a, b) => (b.score > a.score ? 1 : b.score < a.score ? -1 : 0));
    if (top.length > 5) top.pop();
  }
}
console.log("top-5 terminal states:");
for (const e of top) {
  console.log(`  score=${e.score} final=${e.finalBtc} ddPpm=${e.ddPpm} node=${e.node}`);
}
const best = top[0];
console.log(`BEST score=${best.score} (R18=${R18}, bar>${BAR})`);
if (best.score > BAR) console.log("VERDICT: ABOVE BAR — a winning schedule exists in this layer (path unrecoverable from this checkpoint's bp file; re-run with fixed code to extract it).");
else if (best.score > R18) console.log("VERDICT: beats R18 but NOT the bar — no submittable win in this layer.");
else if (best.score === R18) console.log("VERDICT: best == R18 exactly — R29-A found nothing new.");
else console.log("VERDICT: best BELOW R18 — unexpected (seed should be present); check the data.");
