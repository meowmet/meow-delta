// Meow Tank Division: an original battle.training Armor controller for Season 3 (rules s3.0.x).
// Written from scratch for this project. Pure logic, deterministic, no I/O.
//
// Outline
//   draft():  picks a squad from the map (family, objective layout) within h.draft.budget.
//   hello():  builds a passability grid from h.rules.terrainSpeed (so buildings, class 8, are walls),
//             a movement-cost grid with a clearance penalty next to walls, and Dijkstra distance
//             fields to every objective and to both spawns. All heavy work happens here.
//   tick():   keeps a contact memory, assigns each unit a role and a goal (objective, escort, resupply),
//             drives by descending the distance fields (or straight when the line is clear), unsticks
//             stalled hulls, picks targets by expected damage and threat, leads shots, waits for a steady
//             hull before MBT shots, keeps firing lanes clear of friendly hulls, dodges artillery warnings
//             and sends MBTs home to reload when their ammunition runs low.

const FP = 65536;
const FULL = 4096;
const HALF = 2048;
const MASK = FULL - 1;
const INF = 0x3fffffff;

let R, MAP, SIDE, W, H, N;
let passGrid, costGrid, objFields, homeField, enemyHomeField, objs, homeXY, enemyXY;
let mem, ust, lastTick, plan, centreIdx, cfg, rngState = 1;
// own deterministic PRNG (xorshift32), seeded per match and side in hello()
function rnd() { let x = rngState | 0; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; rngState = x | 0; return (x >>> 0) / 4294967296; }

const CFG_DEFAULT = {
  draft: null,            // fixed draft for experiments (array) or null = map-based choice
  engageFrac: 0.92,       // fire only within this fraction of max range
  holdFrac: 0.8,          // stop advancing when the target is within this fraction of max range
  steadyCloseTiles: 9,    // inside this range MBTs fire on the move
  reloadReturnAmmo: 2,    // MBT goes home to reload at or below this ammo (when quiet)
  memoryTicks: 200,
  reloadTo: 12,           // leave home again at this ammo
  centreLead: 120,        // start moving to the centre this many ticks before it opens
  stageCost: 260,         // field cost (about 10 per plain tile) inside which leaders wait for the group
  cohesionGap: 90,        // leaders wait while the slowest unit is this much further away
  cohesionUntil: 1400,    // stop waiting for stragglers after this tick
  brakeTicks: 10,         // MBTs stop this many ticks before the gun is ready
  blockedPush: 30,        // ticks a ready gun may be blocked before the unit repositions
  pushTicks: 50,          // how long it repositions
  debug: 0,
};

// ---------- small helpers ----------
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const iround = Math.round;
function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
function angTo(ax, ay, bx, by) { return iround((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & MASK; }
function angDiff(a, b) { let d = (b - a) & MASK; return d > HALF ? d - FULL : d; }
function tileOf(x) { return Math.floor(x / FP); }
function tcx(t) { return t * FP + (FP >> 1); }
function idxOf(x, y) {
  const tx = tileOf(x), ty = tileOf(y);
  if (tx < 0 || ty < 0 || tx >= W || ty >= H) return -1;
  return ty * W + tx;
}
function passableXY(x, y) { const i = idxOf(x, y); return i >= 0 && passGrid[i] === 1; }

// binary-heap Dijkstra on the tile grid, 8-connected without corner cutting
function dijkstra(sources) {
  const d = new Int32Array(N).fill(INF);
  const heapI = new Int32Array(N * 4 + 16), heapD = new Int32Array(N * 4 + 16);
  let hn = 0;
  const push = (i, v) => {
    let k = hn++;
    while (k > 0) { const p = (k - 1) >> 1; if (heapD[p] <= v) break; heapI[k] = heapI[p]; heapD[k] = heapD[p]; k = p; }
    heapI[k] = i; heapD[k] = v;
  };
  const pop = () => {
    const ri = heapI[0];
    const li = heapI[--hn], lv = heapD[hn];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= hn) break;
      if (c + 1 < hn && heapD[c + 1] < heapD[c]) c++;
      if (heapD[c] >= lv) break;
      heapI[k] = heapI[c]; heapD[k] = heapD[c]; k = c;
    }
    heapI[k] = li; heapD[k] = lv;
    return ri;
  };
  for (const i of sources) if (i >= 0 && passGrid[i]) { d[i] = 0; push(i, 0); }
  while (hn > 0) {
    const v = heapD[0];
    const i = pop();
    if (v > d[i]) continue;
    const x = i % W, y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= H) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx;
        if (nx < 0 || nx >= W) continue;
        const j = ny * W + nx;
        if (!passGrid[j]) continue;
        if (dx && dy && (!passGrid[y * W + nx] || !passGrid[ny * W + x])) continue;
        const c = dx && dy ? (costGrid[j] * 141) / 100 : costGrid[j];
        const nv = v + (c | 0);
        if (nv < d[j]) { d[j] = nv; push(j, nv); }
      }
    }
  }
  return d;
}

// tiles of a disc (used as Dijkstra sources for objectives)
function discTiles(x, y, rTiles) {
  const out = [];
  const cx = tileOf(x), cy = tileOf(y), r = Math.ceil(rTiles);
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const tx = cx + dx, ty = cy + dy;
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
    if (dx * dx + dy * dy > rTiles * rTiles) continue;
    const i = ty * W + tx;
    if (passGrid[i]) out.push(i);
  }
  if (!out.length) { // fall back to the nearest passable tile
    let best = -1, bd = INF;
    for (let i = 0; i < N; i++) if (passGrid[i]) { const tx = i % W, ty = (i / W) | 0; const dd = (tx - cx) ** 2 + (ty - cy) ** 2; if (dd < bd) { bd = dd; best = i; } }
    if (best >= 0) out.push(best);
  }
  return out;
}

// Is the straight segment a->b drivable for a hull (samples every half tile, with a side clearance)?
function lineClear(ax, ay, bx, by, clearTiles) {
  const L = dist(ax, ay, bx, by) / FP;
  const steps = Math.max(1, Math.ceil(L * 2));
  const nx = -(by - ay) / (L * FP || 1), ny = (bx - ax) / (L * FP || 1);
  const off = clearTiles * FP;
  for (let s = 1; s <= steps; s++) {
    const px = ax + ((bx - ax) * s) / steps, py = ay + ((by - ay) * s) / steps;
    if (!passableXY(px, py)) return false;
    if (off && (!passableXY(px + nx * off, py + ny * off) || !passableXY(px - nx * off, py - ny * off))) return false;
  }
  return true;
}

// next waypoint when descending a distance field from (x, y)
function fieldWaypoint(field, x, y) {
  let i = idxOf(x, y);
  if (i < 0) return null;
  if (field[i] >= INF) {
    // standing on an odd tile (edge of a wall): step to the best neighbour within 2 tiles
    let best = -1, bv = INF;
    const cx = i % W, cy = (i / W) | 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const tx = cx + dx, ty = cy + dy;
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const j = ty * W + tx;
      if (field[j] < bv) { bv = field[j]; best = j; }
    }
    if (best < 0) return null;
    return [tcx(best % W), tcx((best / W) | 0), 0];
  }
  if (field[i] === 0) return [x, y, 0];
  // walk the descent chain a few tiles and keep the farthest point that is still straight-line drivable
  let cur = i, wp = null;
  for (let step = 0; step < 7; step++) {
    const cx = cur % W, cy = (cur / W) | 0;
    let best = -1, bv = field[cur];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const tx = cx + dx, ty = cy + dy;
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      const j = ty * W + tx;
      if (dx && dy && (!passGrid[cy * W + tx] || !passGrid[ty * W + cx])) continue;
      if (field[j] < bv) { bv = field[j]; best = j; }
    }
    if (best < 0) break;
    cur = best;
    const px = tcx(cur % W), py = tcx((cur / W) | 0);
    if (step < 1 || lineClear(x, y, px, py, 0.45)) wp = [px, py, field[cur]];
    else break;
    if (field[cur] === 0) break;
  }
  return wp;
}

// ---------- unit model ----------
function spec(kind) { return R.units[kind]; }
function canHurt(myKind, c) {
  const g = spec(myKind).gun;
  if (spec(c.kind)?.air) return !!(g.antiAir) || (spec(myKind).secondary && spec(myKind).secondary.antiAir);
  return true;
}
// expected damage of one hit of gun g from (x,y) on contact c (armor by facing)
function hitDamage(g, x, y, c) {
  const cs = spec(c.kind);
  if (!cs) return g.damage;
  let dmg = g.damage;
  if (cs.air) return dmg * 2;
  const from = angTo(c.x, c.y, x, y);
  const rel = Math.abs(angDiff(c.heading, from));
  const a = cs.armor;
  const armor = rel <= FULL / 6 ? a[0] : rel >= FULL / 3 ? a[2] : a[1];
  return Math.max(1, dmg - armor);
}
function threatOf(kind) {
  switch (kind) { case "mbt": return 3; case "missile": return 3.2; case "artillery": return 2.6; case "apc": return 1.6; case "engineer": return 1.2; case "scout": return 1.1; case "drone": return 1.4; default: return 1; }
}

// ---------- draft ----------
function chooseDraft(h) {
  const d = h.draft;
  if (!d) return undefined;
  const legal = (pick) => pick.length >= d.min && pick.length <= d.max && pick.every(k => d.roster.includes(k)) &&
    pick.reduce((s, k) => s + (d.costs[k] ?? 99), 0) <= d.budget;
  if (cfg.draft && legal(cfg.draft)) return cfg.draft;
  const prefs = [["mbt", "mbt", "mbt"], ["mbt", "mbt", "apc"], ["mbt", "mbt", "scout", "scout"]];
  for (const p of prefs) if (legal(p)) return p;
  return undefined;
}

// ---------- the controller ----------
globalThis.controller = {
  draft(h) {
    cfg = Object.assign({}, CFG_DEFAULT, (typeof globalThis.MEOW_CFG === "object" && globalThis.MEOW_CFG) || {});
    return chooseDraft(h);
  },

  hello(h) {
    cfg = cfg || Object.assign({}, CFG_DEFAULT, (typeof globalThis.MEOW_CFG === "object" && globalThis.MEOW_CFG) || {});
    R = h.rules; MAP = h.map; SIDE = h.side;
    rngState = ((h.seed >>> 0) ^ (0x9E3779B9 * (h.side + 1))) | 1;
    W = MAP.width; H = MAP.height; N = W * H;
    passGrid = new Uint8Array(N);
    costGrid = new Int32Array(N);
    const ts = R.terrainSpeed;
    for (let i = 0; i < N; i++) {
      const sp = ts[MAP.terrain[i]] ?? 0;
      if (sp > 0) { passGrid[i] = 1; costGrid[i] = Math.max(4, iround((10 * FP) / sp)); }
    }
    // clearance penalty: hulls are ~1.2 tiles wide, so tiles touching a wall are slow in practice
    for (let i = 0; i < N; i++) {
      if (!passGrid[i]) continue;
      const x = i % W, y = (i - x) / W;
      let near = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || !passGrid[ny * W + nx]) near++;
      }
      if (near) costGrid[i] += 6 + 2 * near;
    }
    objs = (h.objectives || []).map(o => ({ x: o.x, y: o.y, r: o.radius, w: o.weight }));
    objFields = objs.map(o => dijkstra(discTiles(o.x, o.y, Math.max(1, o.r / FP - 1))));
    const sp = MAP.spawns;
    homeXY = [tcx(sp[SIDE][0]), tcx(sp[SIDE][1])];
    enemyXY = [tcx(sp[1 - SIDE][0]), tcx(sp[1 - SIDE][1])];
    homeField = dijkstra(discTiles(homeXY[0], homeXY[1], 1.5));
    enemyHomeField = dijkstra(discTiles(enemyXY[0], enemyXY[1], 2));
    // the centre: heaviest objective nearest the middle of the map
    centreIdx = -1;
    let bs = -1;
    objs.forEach((o, k) => { const s = o.w * 1000 - dist(o.x, o.y, (W * FP) / 2, (H * FP) / 2) / FP; if (s > bs) { bs = s; centreIdx = k; } });
    mem = new Map();
    ust = new Map();
    lastTick = -1;
    plan = { flank: -1 };
    // our flank: the non-centre objective closest to our spawn by path
    let bf = INF;
    objs.forEach((o, k) => {
      if (k === centreIdx) return;
      const i = idxOf(homeXY[0], homeXY[1]);
      const d = objFields[k][i];
      if (d < bf) { bf = d; plan.flank = k; }
    });
  },

  tick(o) {
    const out = [];
    const t = o.tick;
    // ---- contact memory ----
    for (const c of o.contacts) mem.set(c.id, { c, tick: t });
    for (const [id, m] of mem) if (t - m.tick > cfg.memoryTicks) mem.delete(id);
    if (!plan.ghosts) plan.ghosts = new Map();
    for (const c of o.contacts) if (!(spec(c.kind) || {}).air) plan.ghosts.set(c.id, { x: c.x, y: c.y, tick: t });
    const live = o.contacts;
    const alive = o.units.filter(u => u.alive);
    const centreOpen = t >= ((R.objectives && R.objectives.centreOpensAt) || 0) - cfg.centreLead;

    // ---- team plan ----
    const mainObj = centreOpen || plan.flank < 0 ? centreIdx : plan.flank;
    const mainField = mainObj >= 0 ? objFields[mainObj] : enemyHomeField;
    // cohesion: the main body advances together; units far ahead wait for the slowest one when close to the goal
    let groupMax = 0;
    for (const u of alive) {
      const st = ust.get(u.id);
      if (spec(u.kind).air || (st && st.home) || u.kind === "scout") continue;
      const i = idxOf(u.x, u.y);
      const v = i >= 0 ? mainField[i] : INF;
      if (v < INF && v > groupMax) groupMax = v;
    }
    const focus = new Map(); // contact id -> how many of ours shot at it last tick
    for (const [id, n] of plan.focus || []) focus.set(id, n);
    plan.focus = new Map();

    for (const u of alive) {
      const s = spec(u.kind);
      const order = { id: u.id };
      let st = ust.get(u.id);
      if (!st) { st = { px: u.x, py: u.y, lastMoveTick: t, mode: 0, until: 0, stalls: [], home: false, detour: null }; ust.set(u.id, st); }

      // ---------- target ----------
      const g = s.gun;
      const wpn = g.mode === "none" ? s.secondary : g;
      const range = wpn ? wpn.maxRange : 0;
      let tgt = null, tScore = -1, tDist = Infinity;
      if (wpn) for (const c of live) {
        const cs = spec(c.kind);
        if (cs && cs.air && !wpn.antiAir) continue;
        const d = dist(u.x, u.y, c.x, c.y);
        const inRange = d <= range * cfg.engageFrac && d >= (wpn.minRange || 0);
        const dmg = hitDamage(wpn, u.x, u.y, c);
        const hpLeft = Math.max(0.125, (c.hpFrac ?? FP) / FP) * (cs ? cs.hp : 100);
        let sc = (Math.min(dmg, hpLeft) / hpLeft) * threatOf(c.kind) * (inRange ? 3 : 1) / (1 + d / (FP * 25));
        if (dmg <= 2) sc *= 0.05;
        if (focus.has(c.id)) sc *= 1 + 0.3 * focus.get(c.id);
        if (sc > tScore) { tScore = sc; tgt = c; tDist = d; }
      }
      let rem = null, rd = Infinity;
      for (const m of mem.values()) { const d = dist(u.x, u.y, m.c.x, m.c.y); if (d < rd) { rd = d; rem = m.c; } }

      // ---------- goal ----------
      let field = mainField;
      if (u.kind === "mbt" && u.ammo >= 0) {
        const quiet = !tgt || tDist > g.maxRange * 1.2;
        if ((u.ammo <= cfg.reloadReturnAmmo && quiet) || u.ammo === 0) st.home = true;
        if (st.home && (u.ammo >= Math.min(s.ammo || 18, cfg.reloadTo) || (!quiet && u.ammo > 0))) st.home = false;
        if (st.home) field = homeField;
      }
      if (!st.home && u.kind === "apc" && !centreOpen && plan.flank >= 0) field = objFields[plan.flank];
      const here = idxOf(u.x, u.y);
      const fv = here >= 0 ? field[here] : INF;
      const atGoal = fv === 0;

      // ---------- stance ----------
      let hold = false;
      if (tgt && g.mode === "direct" && !g.lockTicks && tDist <= g.maxRange * cfg.holdFrac) hold = true;
      if (tgt && g.mode === "indirect" && tDist <= g.maxRange && tDist >= g.minRange * 1.3) hold = true;
      if (tgt && g.lockTicks && tDist <= g.maxRange * 0.9 && tDist >= g.minRange) hold = true;
      if (st.home) hold = false;
      if (hold && t < (st.pushUntil || 0)) hold = false;
      // wait for the group near the objective
      let waitGroup = false;
      if (!st.home && field === mainField && u.kind !== "scout" && fv < cfg.stageCost && groupMax - fv > cfg.cohesionGap && t < cfg.cohesionUntil) waitGroup = true;

      // hunt: nothing in sight but the objective is contested or held by them -> sweep it
      const ob = mainObj >= 0 && o.objectives ? o.objectives[mainObj] : null;
      const losingIt = ob && (ob.state === "contested" || (ob.owner !== null && ob.owner !== undefined && ob.owner !== SIDE));
      if (!st.home && !tgt && !rem && losingIt && field === mainField && fv < cfg.stageCost && !(st.detour && t < st.detour.until) && u.kind !== "scout") {
        const oo = objs[mainObj];
        let best = null, bd = Infinity;
        for (const [gid, gh] of plan.ghosts) {
          if (dist(gh.x, gh.y, oo.x, oo.y) > oo.r + 8 * FP) continue;
          const d = dist(u.x, u.y, gh.x, gh.y);
          if (d < 1.5 * FP) { plan.ghosts.delete(gid); continue; } // been there, nothing
          if (d < bd) { bd = d; best = gh; }
        }
        let pt = best ? [best.x, best.y] : null;
        for (let k = 0; !pt && k < 20; k++) {
          const a = rnd() * 2 * Math.PI, rr = rnd() * (oo.r / FP + 2);
          const x = oo.x + Math.cos(a) * rr * FP, y = oo.y + Math.sin(a) * rr * FP;
          if (passableXY(x, y) && dist(u.x, u.y, x, y) > 2.5 * FP) pt = [iround(x), iround(y)];
        }
        if (pt) st.detour = { x: pt[0], y: pt[1], until: t + 90, hunt: true };
      }
      // a ready gun that cannot shoot: slide sideways to open a lane
      if (st.sideNeed && tgt && !(st.detour && t < st.detour.until)) {
        st.sideNeed = false;
        const a = angTo(u.x, u.y, tgt.x, tgt.y);
        for (const off of [1024, -1024, 700, -700]) {
          const r = (((a + off) & MASK) / FULL) * 2 * Math.PI;
          const x = u.x + Math.cos(r) * 3 * FP, y = u.y + Math.sin(r) * 3 * FP;
          if (passableXY(x, y) && lineClear(u.x, u.y, x, y, 0.3)) { st.detour = { x: iround(x), y: iround(y), until: t + 40 }; break; }
        }
      }

      let dodge = null;
      for (const inc of o.incoming || []) {
        if (dist(u.x, u.y, inc.x, inc.y) < 3.8 * FP && inc.ticks <= 25) { dodge = inc; break; }
      }

      // ---------- movement ----------
      let throttle = 0, steer = 0, want = null;
      if (o.canMove) {
        if (dodge) {
          const away = angTo(dodge.x, dodge.y, u.x, u.y);
          for (const off of [0, 400, -400, 800, -800, 1200, -1200, 1700, -1700]) {
            const a = (away + off) & MASK, r = (a / FULL) * 2 * Math.PI;
            if (passableXY(u.x + Math.cos(r) * 2 * FP, u.y + Math.sin(r) * 2 * FP)) { want = a; break; }
          }
          if (want !== null) {
            // reverse if the escape direction is behind us (faster than turning a slow hull around)
            const d0 = angDiff(u.heading, want);
            if (Math.abs(d0) > 1300) { want = (want + HALF) & MASK; throttle = -FP; } else throttle = FP;
          }
        } else if (st.detour && t < st.detour.until) {
          want = angTo(u.x, u.y, st.detour.x, st.detour.y); throttle = FP;
          if (dist(u.x, u.y, st.detour.x, st.detour.y) < 0.8 * FP) st.detour = null;
        } else if (!hold && !waitGroup && !atGoal) {
          const wp = fieldWaypoint(field, u.x, u.y);
          if (wp) { want = angTo(u.x, u.y, wp[0], wp[1]); throttle = FP; }
        } else if ((hold || waitGroup) && u.kind === "mbt") {
          // face the threat (front armor) while waiting for the gun
          const face = tgt || rem;
          if (face && u.reload > 8) want = angTo(u.x, u.y, face.x, face.y);
        } else if (atGoal && u.kind === "mbt") {
          const face = tgt || rem;
          if (face && u.reload > 8) want = angTo(u.x, u.y, face.x, face.y);
        }
        if (want !== null) {
          const d = angDiff(u.heading, want);
          steer = clamp(iround((d / Math.max(1, s.turnRate)) * FP), -FP, FP);
          if (throttle > 0 && Math.abs(d) > 600) throttle = iround(FP * (Math.abs(d) > 1100 ? 0 : 0.25));
        }
        // ---- stall recovery: back off straight, pivot, then detour ----
        const wantsForward = throttle > 0;
        if (st.mode === 1) {
          if (t >= st.until || (u.blocked && t > st.until - 8)) { st.mode = 2; st.until = t + 30; }
          else { throttle = -FP; steer = 0; }
        }
        if (st.mode === 2) {
          if (t >= st.until || want === null || Math.abs(angDiff(u.heading, want)) < 160) { st.mode = 0; st.px = u.x; st.py = u.y; st.lastMoveTick = t; }
          else { throttle = 0; }
        }
        if (st.mode === 0) {
          if (!wantsForward || dist(u.x, u.y, st.px, st.py) > 0.7 * FP) { st.px = u.x; st.py = u.y; st.lastMoveTick = t; }
          else if ((u.blocked && Math.abs(u.speed) < FP / 64) || t - st.lastMoveTick > 28) {
            st.stalls = st.stalls.filter(x => t - x < 400); st.stalls.push(t);
            if (st.stalls.length >= 3) {
              // repeated stalls here: pick a nearby open tile and drive to it
              const cx = tileOf(u.x), cy = tileOf(u.y);
              let best = null, bs = -1;
              for (let k = 0; k < 24; k++) {
                const a = rnd() * 2 * Math.PI, rr = 2 + rnd() * 3;
                const tx = Math.floor(cx + Math.cos(a) * rr), ty = Math.floor(cy + Math.sin(a) * rr);
                if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= H - 1) continue;
                const j = ty * W + tx;
                if (!passGrid[j]) continue;
                let open = 0;
                for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) open += passGrid[j + dy * W + dx];
                const sc = open * 10 - (field[j] < INF ? field[j] / 50 : 50) + rnd();
                if (sc > bs && lineClear(u.x, u.y, tcx(tx), tcx(ty), 0)) { bs = sc; best = [tcx(tx), tcx(ty)]; }
              }
              if (best) st.detour = { x: best[0], y: best[1], until: t + 45 };
              st.stalls = [];
            }
            st.mode = 1; st.until = t + 10;
            throttle = -FP; steer = 0;
          }
        }
        order.throttle = throttle | 0;
        if (steer) order.steer = steer | 0;
      }

      // ---------- weapons ----------
      if (tgt && g.mode === "direct" && !g.lockTicks) {
        const flight = tDist / Math.max(1, g.shellSpeed);
        const hr = (tgt.heading / FULL) * 2 * Math.PI;
        const lx = iround(tgt.x + Math.cos(hr) * tgt.speed * flight);
        const ly = iround(tgt.y + Math.sin(hr) * tgt.speed * flight);
        order.aimAt = [lx, ly];
        const aimErr = Math.abs(angDiff(u.turret, angTo(u.x, u.y, lx, ly)));
        const inRange = tDist <= g.maxRange * cfg.engageFrac;
        const close = tDist < cfg.steadyCloseTiles * FP;
        const steady = u.speed === 0 && !order.steer;
        const seesIt = !tgt.seenBy || tgt.seenBy.includes(u.id) || close;
        const lane = lanesClear(u, lx, ly, alive);
        if (u.reload === 0 && u.ammo !== 0 && inRange && aimErr <= g.aimTolerance && (steady || !g.moveDispersion || close) && lane) {
          order.fire = [lx, ly];
          st.lastShot = t;
          plan.focus.set(tgt.id, (plan.focus.get(tgt.id) || 0) + 1);
        }
        // a gun that is ready but cannot shoot (own hull in the lane, no line of sight) should move
        if (u.reload === 0 && u.ammo !== 0 && inRange && (!lane || !seesIt)) st.blockedTicks = (st.blockedTicks || 0) + 1;
        else if (order.fire) st.blockedTicks = 0;
        if ((st.blockedTicks || 0) > cfg.blockedPush) { st.pushUntil = t + cfg.pushTicks; st.blockedTicks = 0; st.sideNeed = true; }
        // brake for a steady shot when the gun is nearly ready (not while dodging or recovering)
        if (g.moveDispersion && inRange && !close && u.reload <= cfg.brakeTicks && !dodge && st.mode === 0) {
          order.throttle = 0;
          if (u.reload <= 2) delete order.steer;
        }
      } else if (tgt && g.mode === "indirect") {
        if (u.reload === 0 && u.ammo !== 0 && tDist >= g.minRange && tDist <= g.maxRange) {
          const fl = 2 * R.tickHz + (tDist / FP) * R.tickHz * 0.05;
          const hr = (tgt.heading / FULL) * 2 * Math.PI;
          const px = iround(tgt.x + Math.cos(hr) * tgt.speed * fl), py = iround(tgt.y + Math.sin(hr) * tgt.speed * fl);
          let safe = true;
          for (const f of alive) if (dist(f.x, f.y, px, py) < g.splash + 2 * FP) { safe = false; break; }
          if (safe) order.fire = [clamp(px, 0, W * FP - 1), clamp(py, 0, H * FP - 1)];
        }
      } else if (tgt && g.lockTicks) {
        if (tDist <= g.maxRange && tDist >= g.minRange) {
          order.target = tgt.id; order.aimAt = [tgt.x, tgt.y];
          if (u.lockTicks >= g.lockTicks && u.reload === 0 && u.ammo !== 0) order.fire = true;
        }
      } else if (rem && g.mode === "direct") {
        order.aimAt = [rem.x, rem.y];
      }
      if (!order.fire && s.secondary && u.reload2 === 0) {
        for (const c of live) {
          if (dist(u.x, u.y, c.x, c.y) <= s.secondary.maxRange) {
            const a = angTo(u.x, u.y, c.x, c.y);
            if (Math.abs(angDiff(s.fixedGun ? u.heading : u.turret, a)) <= s.secondary.aimTolerance) { order.fire = true; break; }
          }
        }
      }
      out.push(order);
    }
    if (cfg.debug && t % cfg.debug === 0 && globalThis.__log) for (const u of alive) {
      const i = idxOf(u.x, u.y); const ord = out.find(q => q.id === u.id); const st = ust.get(u.id);
      globalThis.__log(`t=${t} u${u.id} ${u.kind} tile ${tileOf(u.x)},${tileOf(u.y)} fv=${mainField[i]} gmax=${groupMax} mode=${st.mode} spd=${u.speed} blk=${u.blocked} hd=${u.heading} ord=${JSON.stringify(ord)}`);
    }
    lastTick = t;
    return { units: out };
  },
};

// friendly hulls in the line of fire block the shot (friendly fire is on in Season 3)
function lanesClear(u, tx, ty, alive) {
  const dx = tx - u.x, dy = ty - u.y;
  const L2 = dx * dx + dy * dy;
  if (!L2) return true;
  for (const f of alive) {
    if (f.id === u.id || spec(f.kind).air) continue;
    const fx = f.x - u.x, fy = f.y - u.y;
    const tproj = (fx * dx + fy * dy) / L2;
    if (tproj <= 0 || tproj > 1.15) continue;
    const px = fx - tproj * dx, py = fy - tproj * dy;
    if (px * px + py * py < (spec(f.kind).radius + 0.5 * FP) ** 2) return false;
  }
  return true;
}
