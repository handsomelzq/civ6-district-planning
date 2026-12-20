/** 当前九关均为每种区域至多一座，空格落位不依赖顺序。按类型组合去重。 */
import { readFileSync } from "node:fs";
import { loadRules } from "../src/rules_node.ts";
import { parseKey } from "../src/hex.ts";
import { withDistrict } from "../src/board.ts";
import { evaluate } from "../src/evaluate.ts";
import { validateDistrictPlacement } from "../src/legality.ts";
import { loadLevels, starsOf, scoreOf } from "../web/levels.ts";
import { relocations, relocationPlan } from "../web/challenge.ts";
import { toNumber } from "../src/rational.ts";
import { scenarioLevels } from "../web/scenarios.ts";
import { reviewScenario } from "./scenario_quality.mjs";
import { PALETTE } from "../web/palette.ts";

const rules = loadRules();
const {levels,problems} = loadLevels(rules,Object.fromEntries(["levels.csv","level_tiles.csv"]
  .map(f=>[f,readFileSync(new URL("../配置表/"+f,import.meta.url),"utf8")])));
if (problems.length) throw Error(problems.join("；"));
const reports = [], signatures = new Map(), errors = [];
for (const lv of levels) {
  const id = lv.关卡id, base = lv.初始局面, moving = lv.约束类型 === "迁址";
  const valid = (b,d,k,n) => !validateDistrictPlacement(rules,b,parseKey(k),d,
    {mode:"挑战",challengeBudgetRemaining:lv.约束值-n}).length;
  const ops = moving ? [...relocations(lv,base).keys()] : PALETTE.filter(d=>[...base.tiles.keys()].some(k=>valid(base,d,k,0)));
  const sig = JSON.stringify([[...base.tiles].sort(),lv.文明,[...lv.目标],lv.约束值,ops,lv.约束类型]);
  if (signatures.has(sig)) errors.push(id+" 与 "+signatures.get(sig)+" 重复");
  signatures.set(sig,id);
  const counts=[0,0,0,0], mins=[Infinity,Infinity,Infinity,Infinity], first=new Map();
  let best=-Infinity, optimal=0, bypass=0;
  const need = Number(lv.三星阈值.n)/lv.三星阈值.d;
  const passScore = (total) => [...lv.目标].reduce((s,[y,v])=>s+Math.min(toNumber(v),total.has(y)?toNumber(total.get(y)):0),0);
  function visit(b,start,path) {
    for(let i=start;i<ops.length;i++){
      const d=ops[i], moves=moving ? relocationPlan(rules,lv,b,d).options : undefined;
      for(const k of moves?.keys() ?? b.tiles.keys()) {
        if (!moves && !valid(b,d,k,path.length)) continue;
        const next=moves?.get(k)?.board ?? withDistrict(b,parseKey(k),d,rules.removedByDistrict);
        const total=evaluate(rules,next).合计, score=toNumber(scoreOf(lv,total)), stars=starsOf(lv,total);
        const steps=[...path,d+"@"+k];
        counts[stars]++; mins[stars]=Math.min(mins[stars],steps.length);
        if(stars && score>best) {best=score;optimal=0;}
        if(stars && score===best) optimal++;
        if(stars && (id==="L-02" && (steps.length<3 || d==="DISTRICT_GOVERNMENT") ||
          id==="L-03" && !steps.some(s=>s.startsWith("DISTRICT_GOVERNMENT@")) ||
          id==="L-09" && stars>steps.length)) bypass++;
        // 每个组合内的任意区域都可以作为首步。只统计有解的最佳终局。
        for(const step of steps){
          const row=first.get(step)??{immediate:0,best:0};
          if(steps.length===1) row.immediate=passScore(total);
          if(stars) row.best=Math.max(score,row.best);
          first.set(step,row);
        }
        if(steps.length<lv.约束值) visit(next,i+1,steps);
      }
    }
  }
  visit(base,0,[]);
  const starts=[...first.values()], top=Math.max(...starts.map(x=>x.immediate));
  const hot=starts.filter(x=>x.immediate===top);
  if(best!==need || bypass || (lv.关卡类别!=="教学" && counts.slice(1).includes(0)))
    errors.push(id+" 星级不可达、教学可绕过或三星不等于最优");
  reports.push([id,lv.名称,lv.贪心基线.replaceAll("|","、"),Math.min(...mins.slice(1)),mins[3],...counts.slice(1),optimal,
    starts.filter(x=>x.best===best).length+"/"+starts.length,hot.filter(x=>x.best===best).length+"/"+hot.length,bypass]);
}
for (const lv of scenarioLevels(rules)) {
  const q=reviewScenario(rules,lv);
  if(q.best!==toNumber(lv.三星阈值) || q.counts.slice(1).includes(0) || q.mins[3]!==lv.约束值)
    errors.push(lv.关卡id+" 专题星级或最少步数异常");
  reports.push([lv.关卡id,lv.名称,q.greedy,Math.min(...q.mins.slice(1)),q.mins[3],...q.counts.slice(1),q.optimal,q.first,q.hot,"—"]);
}
console.log("# 十三关质量复核\n\n以当前配置与产品求值器枚举合法布局。同一终局的不同操作顺序只计一次，包含达标后可继续调整的布局。教学达标即三星，其他关必须能分别取得一、二、三星。\n");
console.log("| 编号 | 关卡 | 配置贪心 | 最少通关 | 最少三星 | 一星解 | 二星解 | 三星解 | 最优解 | 可达最优首步 / 全部 | 其中即时报酬最高 | 绕过 |\n|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const row of reports) console.log("| "+row.join(" | ")+" |");
console.log("\n首步按区域与位置区分，迁址按迁出区域与目的地区分。最高首步按各目标封顶后求和，列中分母为并列最高首步数，分子为其中可延展到最优的数量。前九关贪心列来自设计工具，迁址按每步提升 1 科技计算。专题关用产品求值器遍历并列首选，贪心列为这些路径中的最高目标合计。\n\n绕过检查覆盖 L-02 的三个普通落位、L-03 的共享广场和 L-09 的逐次迁址，其余关不作机制判定。重复检测比较地形、初始布局、文明、目标、可用类型和配额。");
if(errors.length) throw Error(errors.join("；"));
