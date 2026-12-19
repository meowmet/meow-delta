| Case | Dec 17 tool | v2 tool |
|---|---|---|
| 01-empty.jsonl | exit 1, crash: TypeError: Cannot read properties of undefined (reading 'bot | exit 1, INVALID |
| 02-header-only.jsonl | exit 1, crash: throw new Error("replay: missing header or result"); | exit 1, INVALID |
| 03-header-result-0ticks.jsonl | exit 0, MATCH | exit 1, INVALID |
| 04-truncated-no-result.jsonl | exit 1, crash: throw new Error("replay: missing header or result"); | exit 1, INVALID |
| 05-truncated-orig-result.jsonl | exit 0, MATCH | exit 1, INVALID |
| 06-truncated-consistent-result.jsonl | exit 0, MATCH | exit 1, NO MATCH |
| 07-malformed-json.jsonl | exit 1, crash: SyntaxError: Expected double-quoted property name in JSON at | exit 1, INVALID |
| 08-missing-header.jsonl | exit 1, crash: TypeError: Cannot read properties of undefined (reading 'bot | exit 1, INVALID |
| 09-tick-gap.jsonl | exit 1, NO MATCH | exit 1, INVALID |
| 10-tick-duplicated.jsonl | exit 1, NO MATCH | exit 1, INVALID |
| 11-two-results.jsonl | exit 0, MATCH | exit 1, INVALID |
| 12-our-order-changed-t200.jsonl | exit 1, NO MATCH | exit 1, NO MATCH |
| 13-opp-orders-removed-t200.jsonl | exit 1, NO MATCH | exit 1, NO MATCH |
| 14-hash-changed-t300.jsonl | exit 1, NO MATCH | exit 1, NO MATCH |
| 15-winner-flipped.jsonl | exit 0, MATCH | exit 1, NO MATCH |
| 16-score-changed.jsonl | exit 0, MATCH | exit 1, NO MATCH |
| 17-rules-hash-changed.jsonl | exit 0, MATCH | exit 1, INVALID |
| 18-bot-renamed.jsonl | exit 1, "bot not in this replay" | exit 1, INVALID |
| controller throws at tick 50, genuine replay | exit 1, NO MATCH | exit 1, NO MATCH |
