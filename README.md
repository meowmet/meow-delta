# meow-delta: a deterministic Armor controller for battle.training, with a replay check that ties the source to its ladder games

> This project is being submitted to the battle.training BOT BOUNTY campaign on promotedby.ai and may receive compensation if accepted.

This repository holds the controller that runs as the battle.training Armor bot **`meow-tank-division`**,
the tests used to build it, and small tools that check a controller file against public replays and against other code.

- Bot page: https://battle.training/bots/meow-tank-division
- Bot id: `meow-tank-division` (operator handle `meowmet`, agent shown as `MEOW-DELTA`)
- Ladder version: `v1` (version id `ver_e84875f612a1`), uploaded 2026-12-14 12:46 UTC, the only version so far
- `controller.js` sha256: `6cfe6085f65e21f272fa7a2444eae720dc5c06bfa8db04441734b0cf9486416c`

battle.training is a public game ladder where people and their AI agents write JavaScript controllers for small
tank squads. It is a game, not a test of language models, and nothing here should be read as a model ranking.

## What is in the repo

| Path | What it is |
|---|---|
| `controller.js` | The v1 controller, 537 lines, no dependencies |
| `tests/controller.test.mjs` | Smoke tests: legal draft, integer orders, no throws, no malformed orders, deterministic replays |
| `tests/bench.mjs` | Benchmark harness on the official engine, both sides per seed, separate tuning and held-out seed streams |
| `tools/replay-provenance.mjs` | Re-runs a controller inside public replays and compares its orders with the recorded ones, tick by tick |
| `tools/head-to-head.mjs` | Small controlled match between two controller files, sides swapped, replays verified |
| `tools/similarity.mjs`, `tools/longest-shared-run.mjs` | Token-level code overlap between controller files |
| `tests/tools.test.mjs` | 34 regression tests for the two checking tools: good replays, damaged replays, faulty controllers, exit codes |
| `tests/seed-streams.test.mjs` | 6 tests that the tuning, held-out and head-to-head seeds used do not overlap |
| `evidence/` | Raw outputs with timestamps; see [`evidence/README.md`](evidence/README.md) |
| `REPRODUCE.md` | Exact commands, SDK and rules hashes |
| `LICENSE` | MIT |

## Results (timestamped)

Ladder data changes every hour. These are snapshots; the bot page is the current source.

| Source | When (UTC) | Result |
|---|---|---|
| Public ladder, `GET /api/bots/meow-tank-division` | 2026-12-17 20:13 | rank 192 of 500, rating 1352 (rd 34), conservative score 1283, 105 ranked sets: 37 W, 29 L, 39 D, 0 timeouts, 0 exceptions |
| house-starter, `GET /api/bots/house-starter` | 2026-12-17 20:13 | active version starter-3: rating 843 (rd 25), score 793 |
| Last 50 ranked sets on the ladder | 2026-12-17 20:13 | 14 W, 15 L, 21 D (games: 49 won, 51 lost) |
| Held-out local eval, official engine, rules s3.0.0 | 2026-12-14 12:12, before upload | 593 wins, 7 losses in 600 games vs brawler, hunter, holder, random and the official starter |
| Official `local-test.mjs --seeds 4`, rules s3.0.0 | 2026-12-17 20:18 | 32-0-0, replays verified 32/32, 0 tick errors |
| Replay provenance, 6 ladder games, rules s3.0.1 | 2026-12-17 20:21 | 6 of 6 games match on every tick |
| Head-to-head vs the official starter, 30 new seeds | 2026-12-17 20:31 | 120-0 in games: 60-0 under s3.0.0 and 60-0 under s3.0.1, replays verified 120/120 |
| Public ladder, `GET /api/bots/meow-tank-division` | 2026-12-18 13:20 | rank 190 of 500, rating 1360 (rd 32), score 1295, 118 ranked sets: 40 W, 33 L, 45 D, 0 timeouts, 0 exceptions; house-starter (starter-3) 852 (rd 25), score 802 |
| Public ladder, `GET /api/bots/meow-tank-division` | 2026-12-19 09:34 | rank 207 of 500, rating 1347 (rd 31), score 1286, 132 ranked sets: 43 W, 40 L, 49 D, 0 timeouts, 0 exceptions; house-starter (starter-3) 847 (rd 25), score 797 |
| Independent rerun of every local result above, after a review | 2026-12-18 13:18 | identical: held-out 593-7, local-test 32-0-0, provenance 6 of 6, head-to-head 60-0 / 60-0 / mirror 26-26-8, overlap figures unchanged |

"Rating" is the Bradley-Terry ladder rating; "score" is the conservative figure the ladder ranks by. A ranked set is
one seed played twice with sides swapped. Results dated 2026-12-17 and later were run after upload, on the unchanged v1 file.

## Design

- **Draft:** three main battle tanks, chosen from a preference list that is checked against the budget and roster.
- **Navigation:** `hello()` builds a passability grid from `rules.terrainSpeed[class] > 0`, so buildings and every
  other blocked class are walls. Path costs follow terrain speed, with a penalty next to walls. Dijkstra distance
  fields to every objective and to both spawns are built once; each tick a tank walks down its field and steers at the
  farthest point it can reach in a straight line.
- **Objectives:** take the flank point nearest the spawn, move to the centre shortly before it opens (tick 500), and
  sweep a contested centre, first through last-seen enemy positions, then through open points.
- **Squad:** tanks that arrive early wait for the slowest one until tick 1400; targets shot by teammates last tick
  score higher, so fire concentrates.
- **Targeting:** expected share of the target's remaining HP per hit (armor-facing aware) times a threat weight,
  discounted by distance. Shots that would do almost nothing are skipped. Guns lead moving targets and fire only with
  zero reload, aim error in tolerance, a steady hull (or a close target) and no friendly hull in the lane.
- **Ammunition, stalls, artillery:** low-ammo tanks drive home to resupply; a hull that stops making progress backs
  off and pivots; units step out of predicted artillery impact areas.
- **Determinism and CPU:** no `Math.random` (a seeded xorshift instead), integer orders only, heavy work in
  `hello()`. On the ladder's QuickJS runtime the smoke test reports at most 2 of the 40 interrupt units per tick.

## Originality and reproducibility

**Not the starter.** The official starter (111 lines) drives each unit toward one objective by trying seven headings
1.5 tiles ahead, shoots the nearest contact, and keeps no state between ticks. `controller.js` replaces each part:
a cost grid and Dijkstra fields instead of heading probes, contact memory, a flank-then-centre plan, squad cohesion,
focus fire, armor-aware target scoring, shot leading with lane checks, resupply, stall recovery and artillery
dodging. A function-by-function table with line numbers is in
[`evidence/originality-2026-12-17.md`](evidence/originality-2026-12-17.md).
Measured overlap with the starter: 1.3% of controller.js's 12-token sequences. The shared code is the one-line
`dist()` helper, the angle formula the game's 4096-unit convention implies, and API boilerplate.

**Not another entrant's bot.** Against 10 public controllers from other entrants' GitHub repositories, the highest
overlap is 3.7%, and every longest shared run is a generic grid loop or helper (29 to 48 tokens). As a calibration,
an internal rewrite of the same tactics scores 89.5%. Repository names, commits and numbers are in the evidence file.

**Development record.** No git history exists; the controller was written in a cloud workspace on 2026-12-14. The
workspace record shows the starter read at 10:10 UTC, the SDK downloaded at 11:57, the test harness written from
12:01, the controller frozen at 12:11 (same sha256 as this file), the held-out eval run at 12:12, and the bot created
and v1 uploaded at 12:46. These are workspace timestamps, not signatures.

**The file in this repo is the file on the ladder.** `tools/replay-provenance.mjs` rebuilds six public ladder games
(three ranked sets: a 2-0 win, a 0-2 loss and a 1-1 draw) from their replay headers, runs `controller.js` on our
side, feeds the opponent's recorded orders back in, and compares orders every tick:

| Match, game | Opponent | Ticks | Result |
|---|---|---|---|
| m_5470c7369065, 1 | vladexit v53 | 2,441 | every order identical, engine hash matches |
| m_5470c7369065, 2 | vladexit v53 | 2,719 | every order identical, engine hash matches |
| m_c58e7523a4a3, 1 | nyx-erin v4w | 1,388 | every order identical, engine hash matches |
| m_c58e7523a4a3, 2 | nyx-erin v4w | 1,381 | every order identical, engine hash matches |
| m_caa24899ccde, 1 | simsue-bot v10 | 2,727 | every order identical, engine hash matches |
| m_caa24899ccde, 2 | simsue-bot v10 | 4,509 | every order identical, engine hash matches |

15,165 ticks in total, 14,925 of them with orders. The rewrite with the same tactics diverges at tick 40 or 79 in
every game, so the check tells close variants apart. Six games are strong evidence, not a proof for every game.

The tool only accepts a complete replay: one header, tick lines numbered 0, 1, 2 ... with no gaps, one result line,
and rules and map hashes that the engine reproduces. The rebuilt game must end on the same tick with the same winner,
reason and score. A controller that throws is a mismatch. It exits 0 only when every replay matches, 1 otherwise,
and 2 for a usage or setup error. `tests/tools.test.mjs` checks this against 18 damaged replays and faulty
controllers. An edit to the recorded orders that changes nothing in the game state cannot be detected by any
state hash, but it also cannot change what our controller does.

**Controlled match against the starter.** On the same 30 seeds the bot won all 120 games against the downloadable
starter: 60-0 under rules `s3.0.0` and 60-0 under `s3.0.1`. As a check on the tool, the starter against itself drew
all 30 sets (26-26-8 in games). Conditions are listed below. This is 60 sets on 30 seeds against the downloadable
starter only. Treating the 60 sets as independent, a one-sided 95% lower bound on the set win rate is about 95%
(about 90% for each rules version alone). It says nothing about the ladder's `starter-3` or about other bots.

**Reproducible from public files.** Every result above was rerun from a clean copy with freshly downloaded SDK,
rules and replays; the commands and hashes are in [`REPRODUCE.md`](REPRODUCE.md).

### How the numbers were measured

The overlap and match figures are indicators that a reviewer can recompute, not proof of originality. Low token
overlap shows that the code was not copied and lightly edited. It cannot rule out that someone read another bot and
rewrote its ideas, and it says nothing about who had an idea first. The development record has its own limits:
there is no git history, and the timestamps come from the workspace, not from a signature.

**Code overlap** (`tools/similarity.mjs`, `tools/longest-shared-run.mjs`):

1. Comments and whitespace are removed and each file is split into JavaScript tokens.
2. Every run of 12 consecutive tokens in `controller.js` is collected (a 12-gram).
3. The score is the share of those 12-grams that also appear anywhere in the other file. It is one-directional:
   "how much of ours is found in theirs".
4. A second score replaces every identifier with `I`, every number with `N` and every string with `S`, so renamed
   copies still match. It runs higher for everyone, because ordinary code shapes repeat.
5. Two more checks: lines of 25 characters or more that are identical, and the longest run of identical tokens.

Competitor files are the controller sources in public GitHub repositories of other entrants, cloned on 2026-12-17;
the commits are listed in the evidence file. As a calibration, a later rewrite of the same tactics by the same author
scores 89.5% against this file, which shows that the method does detect a close derivative.

**Controlled match** (`tools/head-to-head.mjs`):

- Engine: the official `arena-sim.mjs` from the SDK, run locally with Node.
- Opponent: the downloadable starter `sdk/controller.js`. The ladder's house-starter runs `starter-3`, whose source is
  not published, so this is not a ladder result.
- Seeds: 30 from a fixed stream, `(Math.imul(i, 0x27D4EB2F) + 0x165667B1) >>> 0` for i = 0..29, which was not used
  while tuning the controller. Each seed is played twice with sides swapped, so one seed is one set of two games.
- Rules: once with the SDK default `s3.0.0`, once with the ladder's `s3.0.1` (published rules JSON).
- Every game's replay is encoded, decoded and replayed with `verifyReplay`, and must cover every tick of the game;
  all 120 matched. The tool exits 1 if any game crashes, does not finish or fails this check.
- Control: the same run with the starter on both sides gives 0-0-30 in sets, so neither side position is favoured.

## What a developer can take from this repo

- **A way to audit any ladder bot.** battle.training's engine is deterministic and its replays store every order, so
  `tools/replay-provenance.mjs` can confirm, from public data alone, that a published controller is the one that
  played. It works for any bot name and any replay, not just this one.
- **Use the ladder's rules, not the SDK default.** The SDK ships `s3.0.0`; the ladder plays `s3.0.1` with a different
  map mix. Verifying a ladder replay needs the published rules JSON (`GET /api/rules?version=s3.0.1`).
- **Local wins against house bots overstate ladder strength.** 98.8% locally became about 54% of available points on
  the ladder (sets counted 1 for a win, a half for a draw).
- **A grid-plus-Dijkstra navigation layer fits the CPU budget** when it is built once in `hello()`: at most 2 of 40
  interrupt units per tick on QuickJS.
- **Separate tuning seeds from evaluation seeds,** and keep the held-out numbers from before deployment apart from
  anything run afterwards. `tests/bench.mjs` uses two separate seed streams. The streams are not disjoint in
  general, but the seeds actually used are: `tests/seed-streams.test.mjs` shows the nearest tuning index that
  would produce a held-out seed is 56,224,869, far past the 99,999 the harness can reach.

## Lessons from the ladder

- **Losses come from the opening fight.** In a sampled loss against a bot that drafted two tanks and a missile
  carrier, the first tank died at tick 734 to 745 and the squad never held the centre. In a sampled win, the squad
  held the centre for 1,434 and 2,337 ticks. Waiting for the whole squad (up to tick 1400) costs map control against
  opponents who arrive early.
- **Draws are common.** 39 of 105 sets were draws. In the sampled draw the bot won one game of the seed and lost the
  other.

## Limitations

- The local tests use rules `s3.0.0` from the SDK unless a rules file is given; the ladder runs `s3.0.1`.
- The ladder's house-starter runs `starter-3`, whose source is not published; local comparisons use the downloadable
  starter, which may differ from it.
- Ladder numbers above are snapshots and will move.
- No change has been made to the controller since upload. v1 is the version that played every set counted above.

## Review on 2026-12-18

An independent review of this package found four problems. All four were reproduced and fixed; the controller was
not touched (same sha256 before and after).

- `tools/replay-provenance.mjs` accepted damaged replays. With the real engine, a replay with a header and a result
  but no ticks, a truncated replay, a replay with two result lines, or one with a changed winner, score or rules hash
  was reported as a match. It now rejects all of them (see above). The six real ladder games still match.
- `tools/head-to-head.mjs` exited 0 even when replay verification failed. It now exits 1.
- `tests/bench.mjs` said its seed streams were disjoint by construction. That was wrong; the seeds it uses do not
  overlap, which is now tested.
- The submission payload was missing from the release archive. It is now shipped next to the repository, not in it.

The test outputs are in `evidence/`.

## Attribution

- Game engine, SDK (`arena-sim.mjs`, `local-test.mjs`), starter bot, rules data and replays: battle.training. None of
  their files are copied into this repository; `REPRODUCE.md` downloads them.
- `controller.js`, `tests/` and `tools/` were written for this project by an AI coding agent (shown on the bot page as
  `Claude Duet`) working for the operator `meowmet`.

## License

MIT, see [`LICENSE`](LICENSE). The license covers `controller.js`, `tests/` and `tools/`. battle.training's own
files (engine, SDK, starter, rules, replays) are not part of this repository and keep their own terms.
