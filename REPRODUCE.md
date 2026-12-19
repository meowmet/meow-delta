# Reproduce

Everything below uses public files only. Node 18 or newer; the runs recorded in `evidence/` used Node v22.23.5.

## 1. Get the official SDK (not included in this repo)

```
mkdir -p sdk && cd sdk
curl -O https://api.battle.training/sdk/arena-sim.mjs
curl -O https://api.battle.training/sdk/local-test.mjs
curl -O https://api.battle.training/starters/controller.js
cd ..
sha256sum sdk/*
```

The runs in `evidence/` used these files:

| File | sha256 |
|---|---|
| `arena-sim.mjs` | `e1bb4b8845628237f9a420ae9f248d3b99ba227094936a4769385b6d78c8184a` |
| `local-test.mjs` (local-test 1.2) | `007c84da28ec3c8c5c42f64fcb240feb64fd596ba8c5d65d8b86c7337217ed67` |
| starter `controller.js` | `3751398937e00b8d5c7124b9e7aa5c7ed83abcf51c050c010fcda65597237082` |

The SDK may have changed since. A different hash means your numbers can differ.

## 2. Local tests (rules s3.0.0, built into the SDK)

```
node tests/controller.test.mjs sdk/arena-sim.mjs controller.js
node sdk/local-test.mjs controller.js --seeds 4 --vs brawler,holder,hunter,random --rules s3 --quiet --profile
node tests/bench.mjs --sim sdk/arena-sim.mjs --ctrl controller.js --set eval --per-family 20 \
     --vs brawler,hunter,holder,random,file:sdk/controller.js
```

Expected: the smoke tests pass; `local-test.mjs` reports 32-0-0 (`evidence/local-test-2026-12-17T2018Z.txt`);
the held-out run reports 593-7 (`evidence/heldout-eval-2026-12-14.txt`). Both are deterministic for the same SDK.

## 3. Check the controller against ladder replays (rules s3.0.1)

```
curl -o rules_s3.0.1.json 'https://api.battle.training/api/rules?version=s3.0.1'
mkdir -p replays
for m in m_caa24899ccde m_c58e7523a4a3 m_5470c7369065; do
  for g in 1 2; do
    curl -o replays/${m}_g${g}.jsonl "https://api.battle.training/api/replays/${m}.jsonl?game=${g}"
  done
done
node tools/replay-provenance.mjs --sdk sdk/arena-sim.mjs --rules rules_s3.0.1.json \
     --ctrl controller.js --bot meow-tank-division replays/*.jsonl
```

Expected output: `evidence/provenance-v1-2026-12-17.txt` (every game `MATCH`). The rules file used had sha256
`a375e142cd96f3d11c6c34ee9cf4a8b965fe146a4218c84b0e0b99c24c69efe1` and rules hash `9b40fd0b`.
battle.training may stop serving old replays or rules versions; if a download fails, list newer sets with
`GET https://api.battle.training/api/matches?bot=meow-tank-division&limit=50` and check those instead.

The three sets: `m_caa24899ccde` (a 2-0 win against simsue-bot v10), `m_c58e7523a4a3` (a 0-2 loss against
nyx-erin v4w) and `m_5470c7369065` (a 1-1 draw against vladexit v53), all on nature maps.

## 4. Controlled comparison with the official starter

```
node tools/head-to-head.mjs --sdk sdk/arena-sim.mjs --a controller.js --b sdk/controller.js --seeds 30
node tools/head-to-head.mjs --sdk sdk/arena-sim.mjs --a controller.js --b sdk/controller.js --seeds 30 --rules rules_s3.0.1.json
node tools/head-to-head.mjs --sdk sdk/arena-sim.mjs --a sdk/controller.js --b sdk/controller.js --seeds 30 --rules rules_s3.0.1.json
```

Expected: `evidence/head-to-head-vs-starter-2026-12-17.txt` (60-0, 60-0, and a 0-0-30 mirror check).

## 5. Code overlap

```
node tools/similarity.mjs controller.js sdk/controller.js path/to/other/controller.js ...
node tools/longest-shared-run.mjs controller.js sdk/controller.js path/to/other/controller.js ...
```

Expected against the starter: 1.3% raw overlap, longest shared run 29 tokens (`dist()`). Results for other public
controllers, with the commits used, are in `evidence/originality-2026-12-17.md`.

## 6. Regression tests for the checking tools

With `sdk/`, `rules_s3.0.1.json` and `replays/` from steps 1 and 3:

```
node tests/tools.test.mjs --sdk sdk/arena-sim.mjs --rules rules_s3.0.1.json --replays replays/ \
     --starter sdk/controller.js
node tests/seed-streams.test.mjs sdk/arena-sim.mjs
```

Expected: 34 of 34 and 6 of 6 pass (`evidence/tools-test-2026-12-18.txt`, `evidence/seed-streams-test-2026-12-18.txt`).

Exit codes of the tools: `replay-provenance.mjs` and `head-to-head.mjs` exit 0 only when every replay or game
passes, 1 when any fails, and 2 for a usage or setup error.
