#!/usr/bin/env node
// Checks whether a controller file is the one a bot ran in public battle.training replays.
//
//   node tools/replay-provenance.mjs --sdk sdk/arena-sim.mjs --rules rules_s3.0.1.json \
//        --ctrl controller.js --bot meow-tank-division [--side 0|1] replays/*.jsonl
//
// For each replay it rebuilds the match from the header (seed, rules, drafts), runs the given
// controller live on the named bot's side, and feeds the opponent's recorded orders back in.
// Every tick it compares the controller's orders with the orders the replay recorded for that side,
// then steps the engine with the recorded orders and checks the state hash against the replay.
// At the end the rebuilt game must be over, on the same tick, with the same winner, reason and score
// as the replay's result line. A controller that matches every tick of several full games is, for
// practical purposes, the uploaded file (or something that behaves identically on those games).
//
// A replay is only accepted if it is complete and well formed: one header line first, one result line
// last, tick lines numbered 0, 1, 2 ... with no gaps, as many tick lines as the result says, and the
// rules hash and map hash in the header equal to what the engine computes. Anything else is INVALID.
// If the controller throws (in hello, draft or tick) the replay is NO MATCH, even where the engine
// would have recorded an empty order for that tick.
//
// Exit code: 0 when every replay given is MATCH; 1 when any replay is NO MATCH or INVALID;
// 2 for a usage error or when the SDK, rules or controller cannot be loaded.
//
// --rules takes the rules JSON published at GET https://api.battle.training/api/rules?version=<v>,
// because the SDK's built-in rule sets can lag the ladder's rules version.
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const opt = {}; const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith("--")) opt[args[i].slice(2)] = args[++i]; else files.push(args[i]);
}
const usage = () => {
  console.error("usage: node replay-provenance.mjs --sdk arena-sim.mjs --rules rules.json --ctrl controller.js --bot NAME [--side 0|1] replay.jsonl...");
  process.exit(2);
};
if (!opt.sdk || !opt.rules || !opt.ctrl || !opt.bot || !files.length) usage();
if (opt.side !== undefined && opt.side !== "0" && opt.side !== "1") usage();

let sim, rules, src;
try {
  sim = await import(pathToFileURL(path.resolve(opt.sdk)).href);
  const rj = JSON.parse(readFileSync(opt.rules, "utf8"));
  rules = rj.rules ?? rj;
  src = readFileSync(opt.ctrl, "utf8");
  if (typeof sim.Match !== "function" || typeof sim.decodeReplay !== "function") throw new Error("SDK does not export Match and decodeReplay");
  if (!rules || typeof rules.version !== "string") throw new Error("rules file has no version");
  loadController();
} catch (e) {
  console.error(`setup failed: ${e.message}`);
  process.exit(2);
}

function loadController() {
  const prev = globalThis.controller; delete globalThis.controller;
  new Function(src)();
  const c = globalThis.controller; globalThis.controller = prev;
  if (!c || typeof c.tick !== "function" || typeof c.hello !== "function") throw new Error("controller file did not set globalThis.controller with hello() and tick()");
  return c;
}
// Same compaction the engine uses when it writes a replay line.
function compact(o) {
  if (!o) return null;
  const units = (o.units ?? []).filter((u) => Object.keys(u).some((k) => k !== "id"));
  if (typeof o.say === "string" && o.say.length) return { u: units, s: o.say };
  return units.length ? units : null;
}
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
}
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

class Invalid extends Error {}

// Parses and checks the replay file's structure. Throws Invalid with a reason.
function readReplay(f) {
  let text;
  try { text = readFileSync(f, "utf8"); } catch (e) { throw new Invalid(`cannot read file (${e.code ?? e.message})`); }
  const rawLines = text.split("\n").filter((l) => l.trim().length);
  if (!rawLines.length) throw new Invalid("empty file");
  const lines = rawLines.map((l, i) => {
    try { return JSON.parse(l); } catch { throw new Invalid(`line ${i + 1} is not valid JSON`); }
  });
  const kinds = lines.map((l) => l?.type);
  if (kinds[0] !== "header") throw new Invalid("first line is not the header");
  if (kinds[kinds.length - 1] !== "result") throw new Invalid("last line is not the result (replay truncated?)");
  if (kinds.filter((k) => k === "header").length !== 1) throw new Invalid("more than one header line");
  if (kinds.filter((k) => k === "result").length !== 1) throw new Invalid("more than one result line");
  const header = lines[0], result = lines[lines.length - 1];
  const raw = lines.slice(1, -1);
  if (!raw.length) throw new Invalid("no tick lines");
  raw.forEach((l, i) => {
    if (l?.type !== "tick") throw new Invalid(`line ${i + 2} is not a tick line`);
    if (l.t !== i) throw new Invalid(`tick lines out of sequence: line ${i + 2} has t=${l.t}, expected ${i}`);
    if (!Array.isArray(l.o) || l.o.length !== 2) throw new Invalid(`tick ${i} has no two-sided orders`);
    if (!Number.isInteger(l.h)) throw new Invalid(`tick ${i} has no state hash`);
  });
  if (!Number.isInteger(result.ticks) || result.ticks !== raw.length) throw new Invalid(`result says ${result.ticks} ticks, file has ${raw.length}`);
  if (!Array.isArray(header.bots) || header.bots.length !== 2 || !Number.isInteger(header.seed)) throw new Invalid("header lacks seed or the two bots");
  let replay;
  try { replay = sim.decodeReplay(text); } catch (e) { throw new Invalid(`engine could not decode it (${e.message})`); }
  if (replay.ticks.length !== raw.length) throw new Invalid("engine decoded a different number of ticks");
  return { header, result, raw, replay };
}

function checkOne(f) {
  const { header, result, raw, replay } = readReplay(f);
  const sides = header.bots.map((b, i) => (b?.name === opt.bot ? i : -1)).filter((i) => i >= 0);
  let me;
  if (opt.side !== undefined) {
    me = Number(opt.side);
    if (header.bots[me]?.name !== opt.bot) throw new Invalid(`bot ${opt.bot} is not on side ${me}`);
  } else if (sides.length === 1) me = sides[0];
  else if (!sides.length) throw new Invalid(`bot ${opt.bot} is not in this replay`);
  else throw new Invalid(`bot ${opt.bot} is on both sides; pass --side`);
  if (header.rulesVersion !== rules.version) throw new Invalid(`replay rules ${header.rulesVersion}, given ${rules.version}`);

  const m = new sim.Match(header.seed, { rules });
  if (m.rulesHash !== header.rulesHash) throw new Invalid(`rules hash ${header.rulesHash} in replay, engine computes ${m.rulesHash}`);
  if (m.map?.hash !== header.mapHash) throw new Invalid(`map hash ${header.mapHash} in replay, engine computes ${m.map?.hash}`);

  const c = loadController();
  const fail = []; let thrown = null;
  let draftOk = true;
  if (m.needsDraft) {
    if (!Array.isArray(header.drafts) || header.drafts.length !== 2) throw new Invalid("rules need a draft but the header has none");
    let pick; try { pick = c.draft?.(m.hello(me)); } catch (e) { thrown ??= `draft threw: ${e?.message ?? e}`; }
    draftOk = same(pick ?? null, header.drafts[me] ?? null);
    m.draft(0, header.drafts[0]); m.draft(1, header.drafts[1]);
    m.start();
  }
  try { c.hello(m.hello(me)); } catch (e) { thrown ??= `hello threw: ${e?.message ?? e}`; }

  let compared = 0, orderMismatch = null, hashMismatch = null, nonEmpty = 0, endedEarly = null;
  for (let i = 0; i < replay.ticks.length; i++) {
    if (m.isOver) { endedEarly = i; break; }
    const t = replay.ticks[i];
    const obs = m.observe(me);
    let mine = null;
    try { mine = c.tick(obs); } catch (e) { thrown ??= `tick ${i} threw: ${e?.message ?? e}`; }
    const recorded = raw[i].o[me];
    if (recorded) nonEmpty++;
    compared++;
    if (orderMismatch === null && !same(compact(mine), recorded)) orderMismatch = i;
    m.step(t.o);
    if (hashMismatch === null && m.hash() !== t.h) hashMismatch = i;
  }
  const st = m.state;
  if (endedEarly !== null) fail.push(`game ended at tick ${endedEarly} but the replay goes on to tick ${raw.length - 1}`);
  else if (!m.isOver) fail.push(`replay ends at tick ${raw.length - 1} but the game is not over`);
  else {
    if (st.tick !== result.ticks) fail.push(`engine ended on tick ${st.tick}, result says ${result.ticks}`);
    if (st.winner !== result.winner) fail.push(`engine winner ${st.winner}, result says ${result.winner}`);
    if ((st.reason ?? null) !== (result.reason ?? null)) fail.push(`engine reason ${st.reason}, result says ${result.reason}`);
    if (result.score !== undefined && !same(st.score, result.score)) fail.push(`engine score ${JSON.stringify(st.score)}, result says ${JSON.stringify(result.score)}`);
  }
  if (!draftOk) fail.push("draft differs");
  if (thrown) fail.push(`controller ${thrown}`);
  if (orderMismatch !== null) fail.push(`orders first differ at tick ${orderMismatch}`);
  if (hashMismatch !== null) fail.push(`engine hash first differs at tick ${hashMismatch}`);
  if (compared === 0) fail.push("no ticks compared");
  const ok = fail.length === 0;
  console.log(`${path.basename(f)}: side ${me}, ${compared} of ${raw.length} ticks compared (${nonEmpty} with orders), ` +
    (ok ? "draft same, orders identical on every tick, engine hash matches, result matches -> MATCH"
        : `${fail.join("; ")} -> NO MATCH`));
  return ok;
}

let match = 0, nomatch = 0, invalid = 0;
for (const f of files) {
  try { if (checkOne(f)) match++; else nomatch++; }
  catch (e) {
    const why = e instanceof Invalid ? e.message : `checker error: ${e?.message ?? e}`;
    console.log(`${path.basename(f)}: ${why} -> INVALID`); invalid++;
  }
}
const allOk = match === files.length;
console.log(`RESULT: ${match} MATCH, ${nomatch} NO MATCH, ${invalid} INVALID of ${files.length} replay(s). ` +
  (allOk ? "The controller reproduced every recorded order in every replay given." : "At least one replay did not match or was not a complete replay."));
process.exit(allOk ? 0 : 1);
