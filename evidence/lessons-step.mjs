import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [sdkp, rulesp, me_name, ...files] = process.argv.slice(2);
const sim = await import(pathToFileURL(sdkp).href);
const rj = JSON.parse(readFileSync(rulesp,"utf8")); const rules = rj.rules ?? rj;
for (const f of files) {
  const text = readFileSync(f,"utf8");
  const lines = text.trim().split("\n").map(JSON.parse);
  const header = lines[0], result = lines.at(-1);
  const rep = sim.decodeReplay(text);
  const me = header.bots.findIndex(b=>b.name===me_name);
  const m = new sim.Match(header.seed,{rules});
  if (m.needsDraft){ m.draft(0,header.drafts[0]); m.draft(1,header.drafts[1]); m.start(); }
  const deaths = [[],[]]; const alivePrev = new Map();
  for (const u of m.units) alivePrev.set(u.id, u.alive);
  let hold = {0:0,1:0,null:0}; let firstOpen=null; let runs=[]; let cur=null, curStart=0;
  for (let i=0;i<rep.ticks.length;i++){
    m.step(rep.ticks[i].o);
    for (const u of m.units){ if (alivePrev.get(u.id) && !u.alive){ deaths[u.side].push(m.currentTick); } alivePrev.set(u.id,u.alive); }
    const o = m.hillOwner; hold[o]=(hold[o]??0)+1;
    if (o!==cur){ if(cur!==null) runs.push([cur,curStart,m.currentTick-curStart]); cur=o; curStart=m.currentTick; }
    if (firstOpen===null && m.hillState && m.hillState!=="empty" && m.hillState!=="locked") firstOpen=[m.currentTick,m.hillState];
  }
  if (cur!==null) runs.push([cur,curStart,m.currentTick-curStart]);
  console.log(f.split("/").pop(), "me side",me, "drafts",JSON.stringify(header.drafts), "result",JSON.stringify(result));
  console.log("  my deaths",deaths[me].join(","), "| opp deaths",deaths[1-me].join(","));
  console.log("  hill owner ticks: me",hold[me],"opp",hold[1-me]);
  console.log("  my hold runs >100:", runs.filter(r=>r[0]===me&&r[2]>100).map(r=>`${r[1]}+${r[2]}`).join(" "));
  console.log("  hillState samples:", [0,450,499,500,501,600].map(t=>t).join(","));
}
