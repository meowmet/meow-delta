#!/usr/bin/env node
// Benchmark harness for battle.training Armor controllers (written for this project).
// Uses the official engine (arena-sim.mjs) passed by --sim. Plays every (seed, side) pair,
// like a ranked set, against house styles and against any controller file given as file:<path>.
//
//   node bench.mjs --sim ../run/arena-sim.mjs --ctrl controller.js --set dev --per-family 8 \
//        --vs brawler,hunter,holder,file:/path/starter.js --json out.json
//
// Two seed streams (32-bit, i = 1, 2, ... until each family has --per-family seeds):
//   dev  : (Math.imul(i, 0x9E3779B1) + 0x0D5EED01) >>> 0  -> used while tuning
//   eval : (Math.imul(i, 0x85EBCA77) + 0x0E7A1501) >>> 0  -> held out, only for final numbers
// The streams are NOT disjoint by construction: each is a bijection on 32-bit integers, so every eval
// seed is also the dev seed at some index. They are disjoint over the indices this script uses:
// tests/seed-streams.test.mjs checks that no eval seed picked for --per-family up to 20 appears among
// the dev seeds picked for --per-family up to 1000 (the nearest collision is at dev index 56,224,869).
// A seed is kept for a family only if urbanFamilyFor(seed) matches, so each family gets --per-family seeds.
import { readFileSync, writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { pathToFileURL } from "node:url";
import os from "node:os";

const STREAMS = {
  dev: i => (Math.imul(i, 0x9E3779B1) + 0x0D5EED01) >>> 0,
  eval: i => (Math.imul(i, 0x85EBCA77) + 0x0E7A1501) >>> 0,
};

function loadController(source) {
  const g = globalThis;
  const prev = g.controller;
  delete g.controller;
  new Function(source)();
  const c = g.controller;
  g.controller = prev;
  if (!c || typeof c.tick !== "function") throw new Error("no controller");
  return c;
}

async function workerMain() {
  const sim = await import(pathToFileURL(workerData.sim).href);
  const rules = sim.RULESETS[workerData.rules] ?? sim.RULES_S3;
  const mySrc = readFileSync(workerData.ctrl, "utf8");
  if (workerData.cfg) globalThis.MEOW_CFG = JSON.parse(workerData.cfg);
  const oppSrc = {};
  parentPort.on("message", job => {
    if (job === "exit") process.exit(0);
    const { seed, side, opp } = job;
    const res = { seed, side, opp, family: job.family };
    let tickErrors = 0, firstErr = null, maxTick = 0, slow = 0, nTicks = 0, helloMs = 0, draft = null;
    const wrap = (c, mine) => {
      const w = {
        hello: h => { const t = performance.now(); c.hello(h); if (mine) helloMs = performance.now() - t; },
        tick: o => {
          const t = performance.now();
          let r;
          try { r = c.tick(o); } catch (e) { if (mine) { tickErrors++; firstErr ??= String(e && e.stack || e).slice(0, 400); } return { tick: o.tick, units: [] }; }
          if (mine) { const ms = performance.now() - t; nTicks++; if (ms > maxTick) maxTick = ms; if (ms > 0.8) slow++; }
          return r ? { tick: o.tick, units: r.units ?? [], ...(typeof r.say === "string" ? { say: r.say } : {}) } : { tick: o.tick, units: [] };
        },
      };
      if (typeof c.draft === "function") w.draft = h => { const p = c.draft(h); if (mine) draft = p; return p; };
      return w;
    };
    try {
      const me = wrap(loadController(mySrc), true);
      let them;
      if (opp.startsWith("file:")) {
        const p = opp.slice(5);
        oppSrc[p] ??= readFileSync(p, "utf8");
        them = wrap(loadController(oppSrc[p]), false);
      } else them = sim.makeHouseBot({ style: opp, seed: 7 });
      const a = side === 0 ? me : them, b = side === 0 ? them : me;
      const r = sim.runMatch(seed, a, b, { rules });
      const f = r.final;
      res.result = f.winner === side ? "W" : f.winner === 1 - side ? "L" : "D";
      res.reason = f.reason; res.tick = f.tick;
      res.score = side === 0 ? f.score : f.score ? [f.score[1], f.score[0]] : null;
    } catch (e) {
      res.result = "CRASH"; res.error = String(e && e.stack || e).slice(0, 600);
    }
    Object.assign(res, { tickErrors, firstErr, maxTickMs: +maxTick.toFixed(3), slowTicks: slow, ticks: nTicks, helloMs: +helloMs.toFixed(2), draft });
    parentPort.postMessage(res);
  });
  parentPort.postMessage({ ready: true });
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
  const simPath = opt("sim");
  const ctrl = opt("ctrl");
  const set = opt("set", "dev");
  const per = Number(opt("per-family", 6));
  const vs = String(opt("vs", "brawler,hunter,holder")).split(",").filter(Boolean);
  const families = String(opt("families", "nature,city,bridge")).split(",");
  const rulesV = opt("rules", "s3.0.0");
  const jsonOut = opt("json", null);
  const threads = Number(opt("threads", os.cpus().length));
  const sim = await import(pathToFileURL(simPath).href);
  const rules = sim.RULESETS[rulesV];
  const stream = STREAMS[set];
  if (!stream) throw new Error("unknown set " + set);
  // pick seeds per family
  const seedsBy = {};
  for (const f of families) seedsBy[f] = [];
  for (let i = 1; families.some(f => seedsBy[f].length < per) && i < 100000; i++) {
    const s = stream(i);
    const f = sim.urbanFamilyFor(s, rules.urban.families);
    if (seedsBy[f] && seedsBy[f].length < per) seedsBy[f].push(s);
  }
  const jobs = [];
  for (const opp of vs) for (const f of families) for (const seed of seedsBy[f]) for (const side of [0, 1]) jobs.push({ seed, side, opp, family: f });
  const results = [];
  const t0 = performance.now();
  await new Promise((resolve, reject) => {
    let next = 0, done = 0;
    const workers = [];
    for (let k = 0; k < Math.min(threads, jobs.length); k++) {
      const w = new Worker(new URL(import.meta.url), { workerData: { sim: simPath, ctrl, rules: rulesV, cfg: opt("cfg", null) } });
      workers.push(w);
      w.on("error", reject);
      w.on("message", m => {
        if (!m.ready) { results.push(m); done++; }
        if (next < jobs.length) w.postMessage(jobs[next++]);
        else w.postMessage("exit");
        if (done === jobs.length) resolve();
      });
    }
  });
  const ms = performance.now() - t0;
  // summary
  const key = r => `${r.opp.replace(/^file:.*\//, "file:")}|${r.family}`;
  const agg = {};
  const add = (k, r) => {
    const a = agg[k] ??= { W: 0, L: 0, D: 0, CRASH: 0, games: 0, tickErrors: 0, slowTicks: 0, ticks: 0, maxTickMs: 0, maxHelloMs: 0, setsW: 0, setsL: 0, setsD: 0 };
    a[r.result]++; a.games++; a.tickErrors += r.tickErrors; a.slowTicks += r.slowTicks; a.ticks += r.ticks;
    a.maxTickMs = Math.max(a.maxTickMs, r.maxTickMs); a.maxHelloMs = Math.max(a.maxHelloMs, r.helloMs);
  };
  for (const r of results) { add(key(r), r); add(`${key(r).split("|")[0]}|ALL`, r); add("ALL|ALL", r); }
  // sets: pair side 0/1 of the same seed
  const bySet = {};
  for (const r of results) (bySet[`${key(r)}|${r.seed}`] ??= []).push(r);
  for (const [k, rs] of Object.entries(bySet)) {
    const pts = rs.reduce((p, r) => p + (r.result === "W" ? 1 : r.result === "D" ? 0.5 : 0), 0);
    const opp = k.split("|")[0], fam = k.split("|")[1];
    for (const kk of [`${opp}|${fam}`, `${opp}|ALL`, "ALL|ALL"]) { const a = agg[kk]; if (pts > 1) a.setsW++; else if (pts < 1) a.setsL++; else a.setsD++; }
  }
  const rows = Object.entries(agg).sort(([a], [b]) => a.localeCompare(b));
  console.log(`set=${set} per-family=${per} rules=${rulesV} ctrl=${ctrl} games=${results.length} (${(ms / 1000).toFixed(1)} s)`);
  console.log("opponent|family".padEnd(26), "W-L-D-CRASH".padEnd(16), "win%".padEnd(7), "sets W-L-D".padEnd(12), "tickErr", "slow>0.8ms", "maxTick", "maxHello");
  for (const [k, a] of rows) console.log(k.padEnd(26), `${a.W}-${a.L}-${a.D}-${a.CRASH}`.padEnd(16), (100 * a.W / a.games).toFixed(1).padEnd(7), `${a.setsW}-${a.setsL}-${a.setsD}`.padEnd(12), String(a.tickErrors).padEnd(7), String(a.slowTicks).padEnd(10), a.maxTickMs.toFixed(2).padEnd(7), a.maxHelloMs.toFixed(1));
  const errs = results.filter(r => r.firstErr || r.error).slice(0, 3);
  for (const e of errs) console.log("ERROR", e.opp, e.seed, e.side, e.firstErr || e.error);
  if (args.includes("--losses")) for (const r of results) if (r.result === "L" || r.result === "D") console.log(r.result, r.opp.replace(/^file:.*\//, ""), r.family, r.seed, "side", r.side, r.reason, "t=" + r.tick, "score", JSON.stringify(r.score));
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ set, per, rules: rulesV, ctrl, vs, families, seeds: seedsBy, summary: agg, results }, null, 1));
}

if (isMainThread) main().catch(e => { console.error(e); process.exit(1); });
else workerMain();
