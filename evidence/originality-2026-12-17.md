# Originality audit (2026-12-17, UTC)

Subject: `controller.js`, sha256 `6cfe6085f65e21f272fa7a2444eae720dc5c06bfa8db04441734b0cf9486416c`, 537 lines.
Reference: the official starter `https://api.battle.training/starters/controller.js`, sha256
`3751398937e00b8d5c7124b9e7aa5c7ed83abcf51c050c010fcda65597237082`, 111 lines (downloaded 2026-12-17 20:22 UTC;
same hash as the copy downloaded 2026-12-14).

The ladder's `house-starter` bot runs a version labelled `starter-3`. Its source is not published, so the comparison
below uses the downloadable starter. It may not be byte-identical to `starter-3`.

## 1. What the starter does and what controller.js does instead

| Concern | Starter (line) | controller.js (line) |
|---|---|---|
| Draft | Fixed 2 MBT + 2 scouts if affordable (55) | `chooseDraft` (207): preference list checked for budget, min and max size and roster; plays 3 MBT |
| Map model | `passable()` tests one tile on demand (35) | `hello()` (225) builds a passability grid and a movement-cost grid from `rules.terrainSpeed`, with a wall-clearance penalty (246) |
| Path finding | None. Tries 7 headings 1.5 tiles ahead and takes the first passable one (83-84) | `dijkstra()` (61): binary-heap Dijkstra over the cost grid with a no-corner-cutting rule; distance fields to every objective (249) and both spawns (253); `fieldWaypoint()` (143) walks down the field and keeps the farthest straight-line point (`lineClear`, 129) |
| Objective choice | Highest weight per distance, skipping held ones (41) | Flank point nearest the spawn first (269), centre before it opens (283), sweep of a contested centre through last-seen enemy positions (353, 357) |
| Enemy memory | None; only contacts seen this tick | Contact memory (276-277) and last-seen positions of ground units (280) |
| Squad coordination | None | Group cohesion: early tanks wait for the slowest (289, 348); focus fire bonus for targets shot by teammates last tick (297, 321) |
| Target choice | Nearest contact (72) | Score from expected damage after armor facing (`hitDamage`, 191), threat by kind (`threatOf`, 202), range and distance (319); near-useless shots skipped (320) |
| Firing | Fire when aimed at the nearest target and in range (100) | Lead the target by shell flight time (462), fire only with a steady hull or a close target (470), a clear lane past friendly hulls (`lanesClear`, 524; used at 472) and brake before the shot (483); indirect fire leads moving targets (494); missile lock handling (499) |
| Ammunition | Not handled | Tanks low on shells drive home to resupply (331) |
| Getting stuck | Full reverse and turn while `u.blocked` (92) | Stall detection after 28 ticks without progress (432), back off and pivot, and after 3 stalls in 400 ticks pick a nearby open tile (434) |
| Artillery | Not handled | Step out of predicted impact areas of incoming shells (384) |
| Randomness | None | Seeded xorshift (25), seeded per match and side (228), so every run replays exactly |

Shared code, stated plainly: `dist()` (our line 48) is identical to the starter's line 31, and `angTo`/`angDiff`
(49-50) use the same formula as the starter's `angleTo`/`angDiff` (32-33) with other constant names. These follow
from the game's angle convention (4096 units per turn). The author read the starter on 2026-12-14 before writing
the controller. The other identical lines are API boilerplate: `globalThis.controller = {`, `const order = { id: u.id };`,
`if (!d) return undefined;`, `const d = angDiff(u.heading, want);`.

## 2. Measured code overlap

Tool: `tools/similarity.mjs`. Comments and whitespace removed; "raw" counts the share of controller.js's distinct
12-token sequences that also appear in the other file; "normalized" replaces identifiers, numbers and strings first,
so renamed copies still match. "Longest run" is the longest identical token sequence (`tools/longest-shared-run.mjs`).

| Compared with | Raw 12-gram overlap | Normalized | Identical lines (25+ chars) | Longest shared run |
|---|---|---|---|---|
| Official starter | 1.3% | 4.3% | 5 | 29 tokens: the `dist()` helper |
| Our own unreleased variant (same tactics, rewritten for fewer allocations) | 89.5% | 89.4% | 243 | (calibration: a real derivative scores this high) |

Public controllers from other entrants' GitHub repositories, cloned 2026-12-17 (commit in brackets):

| Repository | Raw | Normalized | Identical lines | Longest shared run |
|---|---|---|---|---|
| Dgbangba/iron-sabi-battle-training (0de11a15d49e) | 3.7% | 12.8% | 9 | 48 tokens, 8-neighbour grid loop |
| SC0d3r/maya-vanguard-battle-bot (eb28b3479091) | 1.8% | 7.3% | 8 | 32 tokens, 8-neighbour grid loop |
| cyptnewbie/cooper-ironclad (7697cfa3b0a5) | 2.6% | 9.6% | 5 | 35 tokens, loop over `o.incoming` |
| gggghf/minglun-liu-tank (9601132005a3) | 1.6% | 8.4% | 7 | 30 tokens, mapping `h.objectives` |
| mikuso-ai/battle-training-mbu-bot (dce9558bebca) | 2.5% | 7.8% | 10 | 35 tokens, 8-neighbour grid loop |
| rei-ghost/rei-lantern (9bd81df144dd) | 2.4% | 8.0% | 8 | 48 tokens, 8-neighbour grid loop |
| sageceo/polkadot-armor (3a89a6592f0b) | 2.6% | 7.9% | 9 | 40 tokens, loop over `o.incoming` |
| xiaogui917/battle-training-xiaozhi-ops (4f39f7ab1845) | 2.0% | 9.0% | 6 | 35 tokens, square grid loop |
| zuldeidra/zuldeidra-tank (9b104c7d0fa1) | 1.9% | 5.5% | 5 | 29 tokens, the `dist()` helper |
| zuythu3-sudo/bigdafeiyu-whale (da23f6747d70) | 2.5% | 11.7% | 11 | 32 tokens, 8-neighbour grid loop |

MuhafizKhairi/musetank has no controller source. No public controller shares more than 3.7% of controller.js's
token sequences, and every longest shared run is a generic loop or a one-line helper. Normalized overlap is higher
everywhere because short loop shapes look alike once names are removed; it stays far below the 89% of a real
derivative.

## 3. Development history

There is no git history: the controller was written in a cloud workspace without version control. What exists:

| Time (UTC) | Record |
|---|---|
| 2026-12-14 09:37 | Task notes: work starts; SDK download blocked |
| 2026-12-14 10:10 | Task notes: starter read through a web fetch (110 lines, header rules s3.0.0) |
| 2026-12-14 11:57 | Official SDK and starter downloaded to the workspace |
| 2026-12-14 12:01-12:03 | Test harness written (`bench.mjs`, `qjs-profile.mjs`, `trace.mjs`) |
| 2026-12-14 12:11 | Controller frozen: `controller.frozen.js`, sha256 `6cfe6085…416c` |
| 2026-12-14 12:12-12:14 | Held-out eval (593-7), official local tests, QuickJS profile on the frozen file |
| 2026-12-14 12:35-12:47 | Slow-turn variants (v2 to v4) tested; none uploaded |
| 2026-12-14 12:46:45 | Bot `meow-tank-division` created (`created_at` in the public API) |
| 2026-12-14 12:46:55 | Version `v1` (`ver_e84875f612a1`) uploaded; still the only version on 2026-12-17 20:23 |

The file times are workspace timestamps, not signatures. The strongest link from this repository to the ladder is the
replay check below, which anyone can rerun.

## 4. Replay verification: the six results

`tools/replay-provenance.mjs` with the published s3.0.1 rules (sha256 `a375e142…efe1`, rules hash `9b40fd0b`):

| Match, game | Opponent | Our side | Ticks compared | Ticks with orders | Draft | Orders | Engine hash | Result |
|---|---|---|---|---|---|---|---|---|
| m_5470c7369065, 1 | vladexit v53 | 1 | 2,441 | 2,401 | same | identical every tick | matches | MATCH |
| m_5470c7369065, 2 | vladexit v53 | 0 | 2,719 | 2,679 | same | identical every tick | matches | MATCH |
| m_c58e7523a4a3, 1 | nyx-erin v4w | 1 | 1,388 | 1,348 | same | identical every tick | matches | MATCH |
| m_c58e7523a4a3, 2 | nyx-erin v4w | 0 | 1,381 | 1,341 | same | identical every tick | matches | MATCH |
| m_caa24899ccde, 1 | simsue-bot v10 | 0 | 2,727 | 2,687 | same | identical every tick | matches | MATCH |
| m_caa24899ccde, 2 | simsue-bot v10 | 1 | 4,509 | 4,469 | same | identical every tick | matches | MATCH |
| **Total** | | | **15,165** | **14,925** | | | | **6 of 6** |

Negative control: the unreleased variant (89.5% the same code, same tactics) diverges at tick 40 in four games and
tick 79 in two. Run 2026-12-17 20:21 UTC; rerun from a clean copy at 20:22 UTC with fresh downloads, same result.

## 5. Controlled comparison with the starter

`tools/head-to-head.mjs`, 30 seeds from a stream not used in tuning, each seed played with sides swapped, every
replay verified. Run 2026-12-17 20:31 UTC, Node v22.23.5, SDK as in REPRODUCE.md. Raw output:
`head-to-head-vs-starter-2026-12-17.txt`.

| Rules | controller.js vs starter, games | Sets | Families | Replays verified |
|---|---|---|---|---|
| s3.0.0 (SDK) | 60-0-0 | 30-0-0 | nature 36, city 18, bridge 6 | 60/60 |
| s3.0.1 (ladder) | 60-0-0 | 30-0-0 | nature 50, city 6, bridge 4 | 60/60 |
| s3.0.1, starter vs itself (harness check) | 26-26-8 | 0-0-30 | | 60/60 |

The mirror match splits every set, so the harness does not favour side A. On the ladder, house-starter (`starter-3`)
is rated 843 and controller.js (v1) 1352 (2026-12-17 20:13 UTC).
