#!/usr/bin/env node
// Checks the seed-separation claims made for tests/bench.mjs and tools/head-to-head.mjs.
//   node tests/seed-streams.test.mjs <path/to/arena-sim.mjs>
// The SDK is used only to sort seeds into map families (urbanFamilyFor), exactly as bench.mjs does.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

if (!process.argv[2]) { console.error("usage: node tests/seed-streams.test.mjs <arena-sim.mjs>"); process.exit(2); }
const sim = await import(pathToFileURL(path.resolve(process.argv[2])).href);
const M = 2n ** 32n;
const S = { dev: [0x9E3779B1n, 0x0D5EED01n], eval: [0x85EBCA77n, 0x0E7A1501n], h2h: [0x27D4EB2Fn, 0x165667B1n] };
const JS = { dev: (i) => (Math.imul(i, 0x9E3779B1) + 0x0D5EED01) >>> 0, eval: (i) => (Math.imul(i, 0x85EBCA77) + 0x0E7A1501) >>> 0, h2h: (i) => (Math.imul(i, 0x27D4EB2F) + 0x165667B1) >>> 0 };
const inv = (a) => { let [r0, r1, s0, s1] = [a, M, 1n, 0n]; while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; } return ((s0 % M) + M) % M; };
const indexIn = (k, seed) => Number(((((BigInt(seed) - S[k][1]) % M) + M) % M * inv(S[k][0])) % M);
// Same selection loop as bench.mjs (seeds per family, i from 1, cap 100000).
function benchSeeds(set, per, rulesV = "s3.0.0") {
  const rules = sim.RULESETS[rulesV]; const by = { nature: [], city: [], bridge: [] }; let last = 0;
  for (let i = 1; Object.values(by).some((a) => a.length < per) && i < 100000; i++) {
    const s = JS[set](i); const f = sim.urbanFamilyFor(s, rules.urban.families);
    if (by[f] && by[f].length < per) by[f].push(s); last = i;
  }
  return { seeds: Object.values(by).flat(), last };
}
const evalSeeds = benchSeeds("eval", 20), devSeeds = benchSeeds("dev", 1000), h2hSeeds = Array.from({ length: 30 }, (_, i) => JS.h2h(i));

test("the JavaScript streams equal the 32-bit affine formulas", () => {
  for (const k of Object.keys(S)) for (let i = 0; i < 2000; i++) assert.equal(JS[k](i), Number((S[k][0] * BigInt(i) + S[k][1]) % M));
});
test("the streams are not disjoint by construction (each is a bijection, so eval(1) is some dev index)", () => {
  const j = indexIn("dev", JS.eval(1)); assert.equal(JS.dev(j), JS.eval(1)); assert.ok(j > 0);
});
test("held-out eval seeds (--per-family 20, as in evidence/heldout-eval) are 60 seeds from indices 1..112", () => {
  assert.equal(evalSeeds.seeds.length, 60); assert.equal(new Set(evalSeeds.seeds).size, 60); assert.equal(evalSeeds.last, 112);
});
test("no held-out eval seed is a dev seed for any --per-family up to 1000", () => {
  const dev = new Set(devSeeds.seeds); assert.equal(evalSeeds.seeds.filter((s) => dev.has(s)).length, 0);
  const nearest = Math.min(...evalSeeds.seeds.map((s) => indexIn("dev", s)));
  assert.ok(nearest > 99999, `nearest dev index ${nearest} is reachable by bench.mjs`); assert.equal(nearest, 56224869);
});
test("the 30 head-to-head seeds are in neither bench stream as bench.mjs can reach it", () => {
  assert.equal(new Set(h2hSeeds).size, 30);
  assert.ok(Math.min(...h2hSeeds.map((s) => indexIn("dev", s))) > 99999);
  assert.ok(Math.min(...h2hSeeds.map((s) => indexIn("eval", s))) > 99999);
});
test("neither held-out nor head-to-head seeds are among the first 1000 seeds of the official local-test.mjs", () => {
  const lt = new Set(Array.from({ length: 1000 }, (_, k) => ((k + 1) * 2654435761) >>> 0));
  assert.equal(evalSeeds.seeds.filter((s) => lt.has(s)).length, 0); assert.equal(h2hSeeds.filter((s) => lt.has(s)).length, 0);
});
