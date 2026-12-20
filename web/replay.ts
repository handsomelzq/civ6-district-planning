import { type BoardState } from "../src/board.ts";
import { boardFromData, boardToData, type ResearchCatalog } from "../src/board_file.ts";
import { evaluate, total } from "../src/evaluate.ts";
import { validateBoard } from "../src/legality.ts";
import { planDistrict } from "../src/planning.ts";
import { cmp, ZERO } from "../src/rational.ts";
import { type Rules } from "../src/rules.ts";
import { challengeRemaining, relocationPlan } from "./challenge.ts";
import { type Level, scoreOf, starsOf } from "./levels.ts";

// 可选展示的一条解。前九关取自设计期样本，专题关取自合法终局枚举。
const routes: Record<string, [string,string][]> = {
  "L-01": [["DISTRICT_HOLY_SITE","-1,-1"],["DISTRICT_CAMPUS","-1,0"]],
  "L-02": [["DISTRICT_HOLY_SITE","-2,0"],["DISTRICT_COMMERCIAL_HUB","-2,1"],["DISTRICT_CAMPUS","-1,0"]],
  "L-03": [["DISTRICT_GOVERNMENT","0,-1"]],
  "L-05": [["DISTRICT_HOLY_SITE","-3,2"],["DISTRICT_GOVERNMENT","-1,1"],["DISTRICT_CAMPUS","0,1"],["DISTRICT_COMMERCIAL_HUB","1,0"]],
  "L-06": [["DISTRICT_CAMPUS","2,0"],["DISTRICT_GOVERNMENT","2,1"],["DISTRICT_HOLY_SITE","3,-1"],["DISTRICT_COMMERCIAL_HUB","3,0"]],
  "L-08": [["DISTRICT_GOVERNMENT","2,-1"],["DISTRICT_CAMPUS","2,0"],["DISTRICT_HOLY_SITE","2,1"],["DISTRICT_COMMERCIAL_HUB","3,-1"],["DISTRICT_THEATER","3,0"]],
  "L-07": [["DISTRICT_GOVERNMENT","-1,3"],["DISTRICT_CAMPUS","0,2"],["DISTRICT_HOLY_SITE","0,3"],["DISTRICT_COMMERCIAL_HUB","1,2"]],
  "L-10": [["DISTRICT_CAMPUS","-3,0"],["DISTRICT_GOVERNMENT","-1,3"],["DISTRICT_HOLY_SITE","0,2"],["DISTRICT_COMMERCIAL_HUB","0,3"],["DISTRICT_THEATER","1,2"]],
  "L-09": [["DISTRICT_HOLY_SITE","-3,0"],["DISTRICT_COMMERCIAL_HUB","-3,3"],["DISTRICT_THEATER","0,-3"]],
  "L-11": [["DISTRICT_INDUSTRIAL_ZONE","2,-1"],["DISTRICT_COMMERCIAL_HUB","1,0"],["DISTRICT_AQUEDUCT","1,-1"]],
  "L-12": [["DISTRICT_THEATER","-2,1"],["DISTRICT_COMMERCIAL_HUB","-1,0"],["DISTRICT_CAMPUS","-2,0"]],
  "L-13": [["DISTRICT_HOLY_SITE","1,0"],["DISTRICT_GOVERNMENT","1,1"],["DISTRICT_CAMPUS","0,1"]],
  "L-14": [["DISTRICT_INDUSTRIAL_ZONE","0,0"],["DISTRICT_INDUSTRIAL_ZONE","0,1"],["DISTRICT_COMMERCIAL_HUB","-1,1"],["DISTRICT_COMMERCIAL_HUB","1,0"]],
};

function replay(rules:Rules, lv:Level, steps:[string,string][]) {
  let board = lv.初始局面;
  for (const [district, key] of steps) {
    if (lv.限定区域 && !lv.限定区域.includes(district)) return;
    const plan = lv.约束类型==="迁址" ? relocationPlan(rules,lv,board,district) :
      planDistrict(rules,board,district,{mode:"挑战",challengeBudgetRemaining:challengeRemaining(lv,board)});
    const result = plan?.options.get(key);
    if (!result) return;
    board = result.board;
  }
  return board;
}

export function referenceBoard(rules:Rules, lv:Level) {
  const board = replay(rules,lv,routes[lv.关卡id] ?? []);
  if (board && starsOf(lv,evaluate(rules,board).合计)===3) return board;
}

// 只读复盘。保存失败仍保留窗口内的成绩，旧版单独保存的星数不会被清空。
type Pair = { last:BoardState; best:BoardState };
export class HistoryBook {
  cache = new Map<string,Pair>();
  storage:Pick<Storage,"getItem"|"setItem">;
  rules:Rules;
  catalog:ResearchCatalog;
  constructor(storage:HistoryBook["storage"],rules:Rules,catalog:ResearchCatalog) {
    this.storage=storage; this.rules=rules; this.catalog=catalog;
  }
  key(lv:Level) {return "district-reviews-v1-"+lv.关卡id;}
  get(lv:Level) {
    const id=lv.关卡id;
    if (this.cache.has(id)) return this.cache.get(id);
    try {
      const raw = this.storage.getItem(this.key(lv));
      if (!raw || raw.length>250000) return;
      const data = JSON.parse(raw);
      const read = (x:unknown) => {
        const b = boardFromData(x,this.rules,this.catalog);
        if (b.文明!==lv.文明 || b.tiles.size!==lv.初始局面.tiles.size ||
            [...b.tiles.keys()].some(k=>!lv.初始局面.tiles.has(k)) || validateBoard(this.rules,b).length ||
            !starsOf(lv,evaluate(this.rules,b).合计)) throw Error("无效复盘");
        return b;
      };
      const pair = {last:read(data.last),best:read(data.best)};
      this.cache.set(id,pair);
      return pair;
    } catch { return; }
  }
  save(lv:Level, last:BoardState) {
    const totals=evaluate(this.rules,last).合计;
    if (!starsOf(lv,totals) || !routes[lv.关卡id]) return;
    const old=this.get(lv)?.best;
    const best=old && cmp(scoreOf(lv,evaluate(this.rules,old).合计),scoreOf(lv,totals))>=0 ? old : last;
    this.cache.set(lv.关卡id,{last,best});
    try {
      this.storage.setItem(this.key(lv),JSON.stringify({last:boardToData(last),best:boardToData(best)}));
    } catch { return "本次布局仅保留在当前窗口"; }
  }
}

// 把已建方案作为可达性证明。带建筑的区域锁定，避免移除建筑后目标失真。
export function customLevel(rules:Rules, proof:BoardState, yieldName:string):Level {
  const tiles=new Map(proof.tiles);
  const steps:[string,string][]=[];
  for (const [k,t] of tiles) if (t.区域 && t.区域!=="DISTRICT_CITY_CENTER" && !t.建筑?.length) {
    steps.push([t.区域,k]);
    tiles.set(k,{...t,区域:undefined,所属城市:undefined});
  }
  const start={...proof,tiles};
  const target=total(evaluate(rules,proof),yieldName);
  if (!steps.length || cmp(target,ZERO)<=0 || cmp(target,total(evaluate(rules,start),yieldName))<=0)
    throw Error("先建造能提高该产出的区域。带建筑的区域会锁定，请换一个产出目标或调整布局。");
  const lv:Level={关卡id:"CUSTOM",名称:"重建我的方案",文明:proof.文明!,领袖:proof.领袖!,
    关卡类别:"自定义",母题:"无",目标类型:"单一产出达标",目标:new Map([[yieldName,target]]),
    约束类型:"区域数",约束值:steps.length,二星阈值:target,三星阈值:target,贪心基线:"无",
    初始局面:start,可开始:true,问题:[],限定区域:[...new Set(steps.map(([d])=>d))],
    说明:"按原方案的区域种类与总配额重建。带建筑的区域已固定。达到原产出即三星，不计入章节成绩。"};
  const end=replay(rules,lv,steps);
  if (validateBoard(rules,start).length || !end || !starsOf(lv,evaluate(rules,end).合计))
    throw Error("未能按挑战规则重现原方案，请检查依赖关系或调整区域。");
  return lv;
}
