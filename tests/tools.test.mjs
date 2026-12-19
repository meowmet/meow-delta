#!/usr/bin/env node
// Regression tests for tools/replay-provenance.mjs and tools/head-to-head.mjs, on the official engine.
//
//   node tests/tools.test.mjs --sdk sdk/arena-sim.mjs --rules rules_s3.0.1.json --replays replays/ \
//        --starter sdk/controller.js
//
// Positive cases use the six public ladder replays listed in REPRODUCE.md. Negative cases are built at
// run time in a temporary folder by damaging copies of one of those replays, or by wrapping controller.js
// so that it misbehaves on one tick. One head-to-head case uses a small shim that re-exports the real
// SDK and replaces only verifyReplay with one that always fails; it is named as such in the output.
// Nothing here needs the network once the SDK, rules and replays are on disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2), opt = {};
for (let i = 0; i < args.length; i += 2) opt[args[i].replace(/^--/, "")] = args[i + 1];
if (!opt.sdk || !opt.rules || !opt.replays || !opt.starter) {
  console.error("usage: node tests/tools.test.mjs --sdk arena-sim.mjs --rules rules_s3.0.1.json --replays DIR --starter starter.js");
  process.exit(2);
}
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SDK = path.resolve(opt.sdk), RULES = path.resolve(opt.rules), STARTER = path.resolve(opt.starter);
const CTRL = path.join(root, "controller.js");
const PROV = path.join(root, "tools", "replay-provenance.mjs");
const H2H = path.join(root, "tools", "head-to-head.mjs");
const BOT = "meow-tank-division";
const REPLAYS = readdirSync(opt.replays).filter((f) => f.endsWith(".jsonl")).sort().map((f) => path.resolve(opt.replays, f));
const tmp = mkdtempSync(path.join(tmpdir(), "meow-delta-tests-"));

// The base replay for damage tests: m_c58e7523a4a3 game 1 (our bot on side 1, 1388 ticks).
const BASE = REPLAYS.find((f) => path.basename(f) === "m_c58e7523a4a3_g1.jsonl");
const baseLines = BASE ? readFileSync(BASE, "utf8").split("\n").filter(Boolean) : [];
const SIDE = 1, OPP = 0;

function run(script, argv) {
  const r = spawnSync(process.execPath, [script, ...argv], { encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}
const prov = (files, extra = [], ctrl = CTRL, rules = RULES) =>
  run(PROV, ["--sdk", SDK, "--rules", rules, "--ctrl", ctrl, "--bot", BOT, ...extra, ...files]);
function writeReplay(name, lines) { const f = path.join(tmp, name); writeFileSync(f, lines.join("\n") + (lines.length ? "\n" : "")); return f; }
const J = (l) => JSON.parse(l), S = (o) => JSON.stringify(o);
function editTick(lines, t, fn) { const out = lines.slice(); const o = J(out[t + 1]); fn(o); out[t + 1] = S(o); return out; }
function editLast(lines, fn) { const out = lines.slice(); const o = J(out.at(-1)); fn(o); out[out.length - 1] = S(o); return out; }
function editHeader(lines, fn) { const out = lines.slice(); const o = J(out[0]); fn(o); out[0] = S(o); return out; }
// First tick at or after t where our side recorded orders with a throttle, and one where the opponent did.
const firstWith = (side, from) => { for (let t = from; t < baseLines.length - 2; t++) { const o = J(baseLines[t + 1]).o[side]; const u = Array.isArray(o) ? o : o?.u; if (u?.some((x) => "throttle" in x)) return t; } return -1; };
// A controller file that is controller.js with one change appended (so it is self-contained like an upload).
function wrapCtrl(name, patch) { const f = path.join(tmp, name); writeFileSync(f, readFileSync(CTRL, "utf8") + "\n;(() => {\n" + patch + "\n})();\n"); return f; }

test("setup: six public replays and the base replay are present", () => {
  assert.equal(REPLAYS.length, 6, `expected 6 replays in ${opt.replays}`);
  assert.ok(BASE, "m_c58e7523a4a3_g1.jsonl missing");
  assert.equal(J(baseLines[0]).bots[SIDE].name, BOT);
});

// ---------- replay-provenance: positive ----------
test("provenance: controller.js matches all six ladder replays (exit 0)", () => {
  const r = prov(REPLAYS);
  assert.equal(r.code, 0, r.out);
  assert.equal((r.out.match(/-> MATCH/g) ?? []).length, 6, r.out);
  assert.match(r.out, /RESULT: 6 MATCH, 0 NO MATCH, 0 INVALID/);
});
test("provenance: bot name on both sides is accepted with --side and refused without it", () => {
  const f = writeReplay("both-sides.jsonl", editHeader(baseLines, (h) => { h.bots[OPP].name = BOT; }));
  const a = prov([f]); assert.equal(a.code, 1, a.out); assert.match(a.out, /on both sides; pass --side -> INVALID/);
  const b = prov([f], ["--side", String(SIDE)]); assert.equal(b.code, 0, b.out); assert.match(b.out, /-> MATCH/);
});

// ---------- replay-provenance: malformed or incomplete files ----------
const invalidCases = [
  ["empty file", () => [], /empty file -> INVALID/],
  ["header only", () => baseLines.slice(0, 1), /last line is not the result/],
  ["header and result, zero ticks", () => [baseLines[0], baseLines.at(-1)], /no tick lines -> INVALID/],
  ["truncated, no result line", () => baseLines.slice(0, 501), /last line is not the result/],
  ["truncated, original result line kept", () => [...baseLines.slice(0, 501), baseLines.at(-1)], /result says 1388 ticks, file has 500/],
  ["malformed JSON line", () => { const l = baseLines.slice(); l[10] = '{"type":"tick", broken'; return l; }, /line 11 is not valid JSON/],
  ["missing header", () => baseLines.slice(1), /first line is not the header/],
  ["tick line removed (gap)", () => { const l = baseLines.slice(); l.splice(101, 1); return l; }, /out of sequence: line 102 has t=101, expected 100/],
  ["tick line duplicated", () => { const l = baseLines.slice(); l.splice(101, 0, l[101]); return l; }, /out of sequence/],
  ["tick line after the result", () => [...baseLines, baseLines[5]], /last line is not the result/],
  ["two result lines", () => [...baseLines, baseLines.at(-1)], /more than one result line/],
  ["tick without state hash", () => editTick(baseLines, 7, (o) => { delete o.h; }), /tick 7 has no state hash/],
  ["rules hash changed in header", () => editHeader(baseLines, (h) => { h.rulesHash = "00000000"; }), /rules hash 00000000 in replay/],
  ["seed changed in header", () => editHeader(baseLines, (h) => { h.seed += 1; }), /map hash .* in replay, engine computes|engine hash first differs|orders first differ/],
  ["bot not in replay", () => editHeader(baseLines, (h) => { h.bots[SIDE].name = "someone-else"; }), /not in this replay -> INVALID/],
];
for (const [name, build, re] of invalidCases) {
  test(`provenance rejects: ${name} (exit 1)`, () => {
    const f = writeReplay(name.replace(/\W+/g, "-") + ".jsonl", build());
    const r = prov([f]);
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(r.out, /-> MATCH/, r.out);
    assert.match(r.out, re, r.out);
  });
}

// ---------- replay-provenance: complete files whose content does not match ----------
test("provenance: truncated replay with a consistent shorter result is NO MATCH (game not over)", () => {
  const l = [...baseLines.slice(0, 501), S({ ...J(baseLines.at(-1)), ticks: 500 })];
  const r = prov([writeReplay("short-consistent.jsonl", l)]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /game is not over -> NO MATCH/);
});
test("provenance: one of our recorded orders changed -> orders differ at that tick", () => {
  const t = firstWith(SIDE, 200);
  const l = editTick(baseLines, t, (o) => { const u = Array.isArray(o.o[SIDE]) ? o.o[SIDE] : o.o[SIDE].u; const x = u.find((v) => "throttle" in v); x.throttle = x.throttle === 0 ? 1 : 0; });
  const r = prov([writeReplay("our-order.jsonl", l)]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, new RegExp(`orders first differ at tick ${t}\\b`));
});
// Note: an edit that leaves the game state unchanged cannot be detected by any state hash, and it does not
// change what our controller sees either. Two such edits were found while writing this test: throttle 0 -> 1 on
// one unit, and reversing one unit's throttle on tick 200 (that unit was not moving). This test removes all
// of the opponent's orders on one tick, which the engine shows does change the state.
test("provenance: opponent orders removed on one tick -> engine hash differs at that tick", () => {
  const t = firstWith(OPP, 200);
  const l = editTick(baseLines, t, (o) => { o.o[OPP] = null; });
  const r = prov([writeReplay("opp-order.jsonl", l)]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, new RegExp(`engine hash first differs at tick ${t}\\b`));
});
test("provenance: one state hash changed -> engine hash differs at that tick", () => {
  const l = editTick(baseLines, 300, (o) => { o.h = (o.h + 1) >>> 0; });
  const r = prov([writeReplay("hash.jsonl", l)]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /engine hash first differs at tick 300\b/);
});
test("provenance: result winner changed -> NO MATCH", () => {
  const r = prov([writeReplay("winner.jsonl", editLast(baseLines, (o) => { o.winner = 1 - o.winner; }))]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /engine winner 0, result says 1/);
});
test("provenance: result score changed -> NO MATCH", () => {
  const r = prov([writeReplay("score.jsonl", editLast(baseLines, (o) => { o.score[0] += 1; }))]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /engine score .* result says/);
});
test("provenance: wrong rules version given -> INVALID", () => {
  const f = path.join(tmp, "rules-other.json"); const j = J(readFileSync(RULES, "utf8")); (j.rules ?? j).version = "s3.0.0"; writeFileSync(f, S(j));
  const r = prov([BASE], [], CTRL, f);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /replay rules s3.0.1, given s3.0.0 -> INVALID/);
});

// ---------- replay-provenance: controllers that differ from the uploaded one ----------
test("provenance: controller that throws on one tick -> NO MATCH, even though the engine would record an empty order", () => {
  const c = wrapCtrl("throws-at-50.js", "const c = globalThis.controller, t0 = c.tick; c.tick = (o) => { if (o.tick === 50) throw new Error('boom'); return t0.call(c, o); };");
  const r = prov([BASE], [], c);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /controller tick 50 threw: boom/);
});
test("provenance: controller that throws in hello -> NO MATCH", () => {
  const c = wrapCtrl("throws-hello.js", "const c = globalThis.controller, h0 = c.hello; c.hello = (h) => { h0.call(c, h); throw new Error('hello boom'); };");
  const r = prov([BASE], [], c);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /hello threw: hello boom/);
});
test("provenance: controller that changes one order on tick 100 -> orders differ at tick 100", () => {
  const c = wrapCtrl("differs-at-100.js", "const c = globalThis.controller, t0 = c.tick; c.tick = (o) => { const r = t0.call(c, o); if (o.tick === 100) return { ...r, units: [] }; return r; };");
  const r = prov([BASE], [], c);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /orders first differ at tick 100\b/);
});
test("provenance: the official starter controller -> NO MATCH on every replay", () => {
  const r = prov(REPLAYS, [], STARTER);
  assert.equal(r.code, 1, r.out); assert.equal((r.out.match(/-> NO MATCH/g) ?? []).length, 6, r.out);
});
test("provenance: a good and a bad replay together -> exit 1 with counts", () => {
  const r = prov([BASE, writeReplay("empty2.jsonl", [])]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /RESULT: 1 MATCH, 0 NO MATCH, 1 INVALID of 2/);
});
test("provenance: usage and setup errors -> exit 2", () => {
  assert.equal(run(PROV, []).code, 2);
  assert.equal(run(PROV, ["--sdk", path.join(tmp, "missing.mjs"), "--rules", RULES, "--ctrl", CTRL, "--bot", BOT, BASE]).code, 2);
  const bad = path.join(tmp, "not-a-controller.js"); writeFileSync(bad, "var x = 1;");
  assert.equal(run(PROV, ["--sdk", SDK, "--rules", RULES, "--ctrl", bad, "--bot", BOT, BASE]).code, 2);
});

// ---------- head-to-head ----------
test("head-to-head: small real run verifies every replay (exit 0)", () => {
  const r = run(H2H, ["--sdk", SDK, "--a", CTRL, "--b", STARTER, "--seeds", "2"]);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /replays verified 4\/4/);
});
test("head-to-head: failed replay verification -> exit 1 (fault-injection shim over the real SDK)", () => {
  const shim = path.join(tmp, "sdk-verify-fails.mjs");
  writeFileSync(shim, `export * from ${S(pathToFileURL(SDK).href)};\nexport function verifyReplay() { return { ok: false, firstMismatch: 0, reason: "injected_failure" }; }\n`);
  const r = run(H2H, ["--sdk", shim, "--a", CTRL, "--b", STARTER, "--seeds", "1"]);
  assert.equal(r.code, 1, r.out); assert.match(r.out, /replays verified 0\/2/); assert.match(r.out, /injected_failure/);
});
test("head-to-head: bad --seeds -> exit 2", () => {
  assert.equal(run(H2H, ["--sdk", SDK, "--a", CTRL, "--b", STARTER, "--seeds", "0"]).code, 2);
  assert.equal(run(H2H, ["--sdk", SDK, "--a", CTRL, "--b", STARTER, "--seeds", "x"]).code, 2);
});
