// Token n-gram containment between one controller and others. Comments and whitespace removed.
// raw: exact tokens. norm: identifiers -> I, numbers -> N, strings -> S (catches renamed copies).
//   node tools/similarity.mjs controller.js other1.js [other2.js ...]
import { readFileSync } from "node:fs";
const [ours, ...others] = process.argv.slice(2);
const K = 12;
function tokens(src) {
  src = src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
  return src.match(/[A-Za-z_$][\w$]*|0x[0-9a-fA-F]+|\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|[^\s\w]/g) || [];
}
const KW = new Set("const let var function return if else for while do of in new break continue true false null undefined typeof this switch case default Math globalThis".split(" "));
function norm(t) { if (KW.has(t)) return t; if (/^[A-Za-z_$]/.test(t)) return "I"; if (/^[\d0]/.test(t)) return "N"; if (/^["'`]/.test(t)) return "S"; return t; }
function grams(toks) { const s = new Set(); for (let i = 0; i + K <= toks.length; i++) s.add(toks.slice(i, i + K).join(" ")); return s; }
function lines(src) { return new Set(src.split("\n").map(l => l.replace(/\/\/.*$/, "").trim()).filter(l => l.length >= 25)); }
const a = readFileSync(ours, "utf8"), ta = tokens(a);
const A = { raw: grams(ta), norm: grams(ta.map(norm)), lines: lines(a) };
console.log(`ours: ${ours} tokens ${ta.length}, ${K}-grams raw ${A.raw.size}`);
console.log("file | tokens | raw 12-gram containment (ours in theirs) | normalized containment | identical lines (>=25 chars)");
for (const f of others) {
  const b = readFileSync(f, "utf8"), tb = tokens(b);
  const B = { raw: grams(tb), norm: grams(tb.map(norm)), lines: lines(b) };
  const c = (x, y) => { let n = 0; for (const g of x) if (y.has(g)) n++; return n; };
  const lr = c(A.raw, B.raw), ln = c(A.norm, B.norm), ll = [...A.lines].filter(l => B.lines.has(l));
  console.log(`${f} | ${tb.length} | ${(100 * lr / A.raw.size).toFixed(1)}% (${lr}) | ${(100 * ln / A.norm.size).toFixed(1)}% | ${ll.length}${ll.length ? " : " + ll.map(s => JSON.stringify(s.slice(0, 90))).join(" ; ") : ""}`);
}
