#!/usr/bin/env node
// Smoke tests for controller.js against the official engine.
//   node tests/controller.test.mjs <path/to/arena-sim.mjs> [path/to/controller.js]
// Checks: the draft is legal and accepted, every order field is an integer, tick() never throws,
// no orders are refused for being malformed, and a replayed seed gives the same result (determinism).
import { readFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const simPath = process.argv[2];
const ctrlPath = process.argv[3] || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "controller.js");
if (!simPath) { console.error("usage: node controller.test.mjs <arena-sim.mjs> [controller.js]"); process.exit(2); }
const sim = await import(pathToFileURL(path.resolve(simPath)).href);
const src = readFileSync(ctrlPath, "utf8");
const rules = sim.RULESETS["s3.0.0"];

function load() {
  const prev = globalThis.controller; delete globalThis.controller;
  new Function(src)();
  const c = globalThis.controller; globalThis.controller = prev; return c;
}
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.log("FAIL " + msg); } };

function play(seed, side, opp) {
  const c = load();
  let errors = 0, nonInt = 0, refusedMalformed = 0, draft = null;
  const me = {
    draft: h => (draft = c.draft(h)),
    hello: h => c.hello(h),
    tick: o => {
      for (const r of o.lastRefused || []) if (/malformed|invalid|type/i.test(r.reason)) refusedMalformed++;
      let out;
      try { out = c.tick(o); } catch (e) { errors++; return { tick: o.tick, units: [] }; }
      for (const u of out.units) for (const [k, v] of Object.entries(u)) {
        const vals = Array.isArray(v) ? v : [v];
        for (const x of vals) if (typeof x === "number" && !Number.isInteger(x)) nonInt++;
        if (k === "fire" && Array.isArray(v) && v.length !== 2) nonInt++;
      }
      return { tick: o.tick, units: out.units };
    },
  };
  const them = sim.makeHouseBot({ style: opp, seed: 7 });
  const r = sim.runMatch(seed, side === 0 ? me : them, side === 0 ? them : me, { rules });
  return { r, errors, nonInt, refusedMalformed, draft };
}

// seeds covering each family
const seeds = { nature: [], city: [], bridge: [] };
for (let i = 1; Object.values(seeds).some(a => a.length < 2); i++) {
  const s = (Math.imul(i, 0x2545F491) + 0x51ED) >>> 0;
  const f = sim.urbanFamilyFor(s, rules.urban.families);
  if (seeds[f] && seeds[f].length < 2) seeds[f].push(s);
}
for (const [fam, list] of Object.entries(seeds)) for (const seed of list) for (const side of [0, 1]) {
  const a = play(seed, side, side ? "hunter" : "brawler");
  const tag = `${fam} seed ${seed} side ${side}`;
  check(a.errors === 0, `${tag}: tick() threw ${a.errors} times`);
  check(a.nonInt === 0, `${tag}: ${a.nonInt} non-integer order values`);
  check(a.refusedMalformed === 0, `${tag}: ${a.refusedMalformed} malformed orders refused`);
  check(Array.isArray(a.draft) && a.draft.length >= 1, `${tag}: draft() returned ${JSON.stringify(a.draft)}`);
  const mine = a.r.final.units.filter(u => u.side === side).map(u => u.kind).sort().join(",");
  check(mine === [...a.draft].sort().join(","), `${tag}: engine fielded ${mine}, draft was ${a.draft}`);
  const b = play(seed, side, side ? "hunter" : "brawler");
  check(JSON.stringify(a.r.final.score) === JSON.stringify(b.r.final.score) && a.r.final.tick === b.r.final.tick, `${tag}: replay differs (not deterministic)`);
  console.log(`ok   ${tag}: ${a.r.final.winner === side ? "W" : a.r.final.winner === 1 - side ? "L" : "D"} ${a.r.final.reason} t=${a.r.final.tick}`);
}
console.log(failures ? `${failures} failure(s)` : "all checks passed");
process.exit(failures ? 1 : 0);
