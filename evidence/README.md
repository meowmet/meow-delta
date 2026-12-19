# Evidence

All files were produced on 2026-12-17 (UTC) unless the name says otherwise. Nothing here was edited by hand.

| File | What it is |
|---|---|
| `bot-api-2026-12-17T2013Z.json` | Raw answer of `GET https://api.battle.training/api/bots/meow-tank-division`, fetched 20:13 UTC |
| `heldout-eval-2026-12-14.txt` | `tests/bench.mjs --set eval --per-family 20`, run on 2026-12-14 on the same `controller.js` (sha256 above), before upload |
| `local-test-2026-12-17T2018Z.txt` | Official `local-test.mjs` (1.2), `--seeds 4 --vs brawler,holder,hunter,random --rules s3 --quiet --profile`, run after upload, on 2026-12-17 |
| `provenance-v1-2026-12-17.txt` | `tools/replay-provenance.mjs` with `controller.js` on six ladder games: all `MATCH` |
| `head-to-head-vs-starter-2026-12-17.txt` | `tools/head-to-head.mjs` output, 20:31 UTC: controller.js vs the official starter under s3.0.0 and s3.0.1, plus a starter mirror match as a harness check |
| `originality-2026-12-17.md` | Starter comparison with line numbers, code-overlap numbers, development record, the six replay results, head-to-head summary |
| `provenance-negative-control-2026-12-17.txt` | The same check with an unpublished variant of the controller (same tactics, fewer allocations per tick; sha256 `1eb457880c35a96c4acbdc903c5e1944b7fe9e07b4286e554728f52423e43d7a`): orders differ from tick 40 or 79 in every game, which shows the check can tell close variants apart |

The ladder runs the controller in QuickJS; the local runs use Node. Wall-time warnings in the local test are Node
measurements. The ladder's own health counters for v1 show 0 timeouts and 0 exceptions.

## Added on 2026-12-18 and later, after an independent review

Local paths in these outputs were replaced with short placeholders (`dl/`, `work/`, `comp/`); nothing else was changed.

| File | What it is |
|---|---|
| `tools-test-2026-12-18.txt` | `tests/tools.test.mjs` on the official engine and the six ladder replays: 34 of 34 pass |
| `seed-streams-test-2026-12-18.txt` | `tests/seed-streams.test.mjs`: 6 of 6 pass |
| `tools-test-vs-2026-12-17-tools.txt` | The same 34 tests run against the 2026-12-17 tools: 26 fail (some only on message wording) |
| `provenance-before-after-2026-12-18.md` | 18 damaged replays checked with the 2026-12-17 tool and with the new one: the old tool reported 7 of them as `MATCH` with exit 0 |
| `rerun-*-2026-12-18.txt` | Reruns of smoke tests, `local-test.mjs`, held-out eval, head-to-head, provenance and code overlap with SDK, rules and replays downloaded again at 13:09 UTC: all identical to the earlier results |
| `bot-api-2026-12-18T1320Z.json`, `house-starter-api-2026-12-18T1320Z.json` | Raw public API answers for the bot and house-starter, 13:20 UTC |
| `bot-api-2026-12-19T0934Z.json`, `house-starter-api-2026-12-19T0934Z.json` | Raw public API answers for the bot and house-starter, 2026-12-19 09:34 UTC |
| `lessons-check-2026-12-18.txt`, `lessons-step.mjs` | Steps the six ladder replays on the engine and prints unit deaths and centre holding, which back the "Lessons" section of the README |
