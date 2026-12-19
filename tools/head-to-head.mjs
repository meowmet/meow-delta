#!/usr/bin/env node
// Small controlled comparison of two controller files on the official engine.
// Every seed is played twice with sides swapped (like a ranked set), and every game's replay is verified.
//
//   node tools/head-to-head.mjs --sdk sdk/arena-sim.mjs --a controller.js --b sdk/controller.js \
//        --seeds 30 [--rules rules_s3.0.1.json]
//
// Without --rules it uses the SDK's built-in s3.0.0 rules. Seeds come from their own stream,
// (Math.imul(i, 0x27D4EB2F) + 0x165667B1) >>> 0 for i = 0..N-1, which was not used to tune controller.js
// (tests/seed-streams.test.mjs checks that it does not meet the bench.mjs seeds).
//
// Exit code: 0 when every game finished and every replay verified; 1 when any replay failed
// verification, a game crashed or did not finish; 2 for a usage or setup error.
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2), opt = {};
for (let i = 0; i < args.length; i += 2) opt[args[i].replace(/^--/, "")] = args[i + 1];
if (!opt.sdk || !opt.a || !opt.b) { console.error("usage: node head-to-head.mjs --sdk arena-sim.mjs --a A.js --b B.js [--seeds N] [--rules rules.json]"); process.exit(2); }
const sim = await import(pathToFileURL(path.resolve(opt.sdk)).href);
const rules = opt.rules ? (j => j.rules ?? j)(JSON.parse(readFileSync(opt.rules, "utf8"))) : sim.RULESETS["s3.0.0"];
const nSeeds = Number(opt.seeds ?? 30);
if (!Number.isInteger(nSeeds) || nSeeds < 1) { console.error("--seeds must be a positive integer"); process.exit(2); }
for (const k of ["runMatch", "encodeReplay", "decodeReplay", "verifyReplay"]) if (typeof sim[k] !== "function") { console.error(`SDK does not export ${k}`); process.exit(2); }
if (!rules) { console.error("no rules"); process.exit(2); }
const srcA = readFileSync(opt.a, "utf8"), srcB = readFileSync(opt.b, "utf8");
function load(src) {
  const prev = globalThis.controller; delete globalThis.controller;
  new Function(src)(); const c = globalThis.controller; globalThis.controller = prev; return c;
}
const famOf = seed => rules.urban?.families ? sim.urbanFamilyFor(seed >>> 0, rules.urban.families) : "nature";
const tally = { w: 0, l: 0, d: 0 }, sets = { w: 0, l: 0, d: 0 }, byFam = {}, reasons = {};
let verified = 0, games = 0, crashed = 0, unfinished = 0; const failures = [];
for (let i = 0; i < nSeeds; i++) {
  const seed = (Math.imul(i, 0x27D4EB2F) + 0x165667B1) >>> 0;
  const fam = famOf(seed); byFam[fam] ??= { w: 0, l: 0, d: 0 };
  let pts = 0;
  for (const sideA of [0, 1]) {
    const a = load(srcA), b = load(srcB);
    const bots = sideA === 0 ? [a, b] : [b, a];
    games++;
    let r;
    try { r = sim.runMatch(seed, bots[0], bots[1], { rules }); }
    catch (e) { crashed++; failures.push(`seed ${seed} sideA ${sideA}: engine error ${e?.message ?? e}`); continue; }
    if (!r.final.over) { unfinished++; failures.push(`seed ${seed} sideA ${sideA}: game did not finish`); }
    let v;
    try { v = sim.verifyReplay(sim.decodeReplay(sim.encodeReplay(r.replay)), { rules }); }
    catch (e) { v = { ok: false, reason: e?.message ?? String(e) }; }
    if (v.ok && r.replay.ticks.length === r.final.tick) verified++;
    else failures.push(`seed ${seed} sideA ${sideA}: replay not verified (${v.reason ?? "tick count differs"}${v.firstMismatch != null ? " at tick " + v.firstMismatch : ""})`);
    const w = r.final.winner;
    const k = w === sideA ? "w" : w === 1 - sideA ? "l" : "d";
    tally[k]++; byFam[fam][k]++; pts += k === "w" ? 1 : k === "d" ? 0.5 : 0;
    reasons[`${k}:${r.final.reason}`] = (reasons[`${k}:${r.final.reason}`] ?? 0) + 1;
  }
  sets[pts > 1 ? "w" : pts < 1 ? "l" : "d"]++;
}
console.log(`rules ${rules.version}  A=${opt.a}  B=${opt.b}  seeds ${nSeeds}  games ${games}`);
console.log(`A games W-L-D ${tally.w}-${tally.l}-${tally.d}  (${(100 * tally.w / games).toFixed(1)}% wins)`);
console.log(`A sets  W-L-D ${sets.w}-${sets.l}-${sets.d}`);
console.log(`by family: ${Object.entries(byFam).map(([f, r]) => `${f} ${r.w}-${r.l}-${r.d}`).join(", ")}`);
console.log(`end reasons (A's result:reason): ${Object.entries(reasons).sort().map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`replays verified ${verified}/${games}`);
const ok = verified === games && crashed === 0 && unfinished === 0;
if (!ok) { console.log(`FAILED: ${failures.length} problem(s)`); for (const f of failures.slice(0, 20)) console.log(`  ${f}`); }
process.exit(ok ? 0 : 1);
