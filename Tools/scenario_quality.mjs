import {loadRules} from "../src/rules_node.ts";
import {scenarioLevels} from "../web/scenarios.ts";
import {scoreOf,starsOf} from "../web/levels.ts";
import {evaluate} from "../src/evaluate.ts";
import {planDistrict} from "../src/planning.ts";
import {toNumber} from "../src/rational.ts";
import {pathToFileURL} from "node:url";

// 专题关可在两城重复同类区域。按区域和格子的组合去重，保留所有首步与全部即时最高分支。
export function reviewScenario(rules,level) {
  if(!level.可开始) throw Error(level.问题.join("、"));
  const base=level.初始局面;
  const states=new Map(), first=new Map(), hist=new Map();
  const counts=[0,0,0,0], mins=[Infinity,Infinity,Infinity,Infinity];
  const rank=totals=>[...level.目标].reduce((a,[y,v])=>a+Math.min(toNumber(v),toNumber(totals.get(y)??{n:0,d:1})),0);
  let best=-1, sample=[], greedy=0, optimal=0;
  const key=path=>path.map(([d,k])=>d+"@"+k).sort().join("/");
  const visit=(board,path,greedyPath)=>{
    const id=key(path);
    const old=states.get(id);
    if(old && (!greedyPath || old.greedyPath)) return;
    const totals=evaluate(rules,board).合计, score=toNumber(scoreOf(level,totals)), stars=starsOf(level,totals);
    states.set(id,{greedyPath});
    if(greedyPath) greedy=Math.max(greedy,score);
    if(!old && path.length){
      const steps=path.length;
      counts[stars]++;mins[stars]=Math.min(steps,mins[stars]);
      const label=[...level.目标.keys()].map(y=>toNumber(totals.get(y)??{n:0,d:1})).join("+");
      hist.set(label,(hist.get(label)??0)+1);
      if(stars && score>best){best=score;sample=path;optimal=0;}
      if(stars && score===best)optimal++;
      for (const pair of path){
        const k=key([pair]), row=first.get(k)??{best:0,immediate:0};
        if(stars) row.best=Math.max(row.best,score);
        if(steps===1) row.immediate=rank(totals);
        first.set(k,row);
      }
    }
    if(path.length===level.约束值)return;
    const options=[];
    for (const d of level.限定区域){
      const plan=planDistrict(rules,board,d,{mode:"挑战",challengeBudgetRemaining:level.约束值-path.length});
      for(const [k,opt] of plan.options) options.push({d,k,b:opt.board,r:rank(opt.tree.合计)});
    }
    const max=Math.max(...options.map(o=>o.r));
    for (const o of options) visit(o.b,[...path,[o.d,o.k]],greedyPath && o.r===max);
  };
  visit(base,[],true);
  const starts=[...first.values()], top=Math.max(...starts.map(x=>x.immediate));
  const hot=starts.filter(x=>x.immediate===top);
  return {best,sample,optimal,counts,mins,greedy,hist:Object.fromEntries(hist),
    first:starts.filter(x=>x.best===best).length+"/"+starts.length,hot:hot.filter(x=>x.best===best).length+"/"+hot.length};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const rules=loadRules();
  for(const level of scenarioLevels(rules)) console.log(level.关卡id,JSON.stringify({...reviewScenario(rules,level),hist:undefined}));
}
