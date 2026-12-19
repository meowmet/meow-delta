// Longest run of identical tokens (comments removed) shared by two files, with the text of that run in ours.
//   node tools/longest-shared-run.mjs controller.js other1.js [other2.js ...]
import { readFileSync } from "node:fs";
const tok = s => (s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1").match(/[A-Za-z_$][\w$]*|0x[0-9a-fA-F]+|\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|[^\s\w]/g) || []);
const [a, ...bs] = process.argv.slice(2); const A = tok(readFileSync(a, "utf8"));
for (const b of bs) {
  const B = tok(readFileSync(b, "utf8")); let best = 0, end = 0; let prev = new Uint16Array(B.length + 1);
  for (let i = 1; i <= A.length; i++) { const cur = new Uint16Array(B.length + 1);
    for (let j = 1; j <= B.length; j++) if (A[i - 1] === B[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) { best = cur[j]; end = i; } }
    prev = cur; }
  console.log(`${b}: longest shared run ${best} tokens: ${A.slice(end - best, end).join(" ").slice(0, 160)}`);
}
