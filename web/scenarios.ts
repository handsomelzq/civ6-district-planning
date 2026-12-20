import { disc, key, parseKey } from "../src/hex.ts";
import { type Tile, type City, type BoardState, cityTerritoryOwner } from "../src/board.ts";
import { validateBoard } from "../src/legality.ts";
import { type Rules } from "../src/rules.ts";
import { evaluate, total } from "../src/evaluate.ts";
import { parseRat, cmp } from "../src/rational.ts";
import { type Level } from "./levels.ts";

// 完整扩展关定义。与原九关的 CSV 隔离，重跑 Python 原型不会删掉多城和信条条件。
type Spec = {
  id:string; title:string; civ:string; leader:string; tools:string[]; techs:string[];
  civics?:string[]; terrain?:string; cities?:City[]; land:string[]; peaks?:string[];
  ore?:string[]; tundra?:string[]; policies?:string[]; beliefs?:string[];
  goals:Record<string,string>; budget:number; two:string; three:string; brief:string;
};
const twins = [
  {id:"A",名称:"西港",中心:parseKey("-2,0"),人口:7},
  {id:"B",名称:"东港",中心:parseKey("2,0"),人口:7},
];
const specs: Spec[] = [
  { id:"L-11",title:"钢铁走廊",civ:"GERMANY",leader:"BARBAROSSA",
    tools:["INDUSTRIAL_ZONE","COMMERCIAL_HUB","AQUEDUCT"],techs:["APPRENTICESHIP","CURRENCY","ENGINEERING"],
    land:["-2,0","-1,0","-1,1","0,1","1,-1","1,0","2,-1","2,0","1,1"],
    peaks:["0,-1","-1,2"],ore:["2,-2","3,-1","0,2","-2,2","-3,1","-3,0","-2,-1"],
    goals:{生产力:"6"},budget:3,two:"6.5",three:"7",
    brief:"让商业同业工会同时利用水渠、商业中心和矿藏。水渠要靠市中心和水源。"},
  { id:"L-12",title:"城下町",civ:"JAPAN",leader:"HOJO",
    tools:["THEATER","COMMERCIAL_HUB","CAMPUS"],techs:["WRITING","CURRENCY"],civics:["DRAMA_POETRY"],
    land:["-2,0","-1,0","-2,1","-1,1","0,1","1,0","1,-1","2,-1","2,0","0,-2"],
    peaks:["-2,-1","-1,-1","0,-3","1,-3"],
    goals:{文化:"2",金币:"2",科技:"2"},budget:3,two:"8",three:"9",
    brief:"明治维新让普通邻区也提供整点收益。剧院、商业中心和学院都要达标。"},
  { id:"L-13",title:"北境工坊",civ:"RUSSIA",leader:"PETER_GREAT",
    tools:["HOLY_SITE","GOVERNMENT","CAMPUS"],techs:["ASTROLOGY","WRITING"],civics:["STATE_WORKFORCE"],
    land:["-2,0","-1,0","0,1","1,0","1,1","-1,2","-1,1"],
    tundra:["0,-1","1,-1","2,-1","2,0","-2,1","-3,0"],peaks:["0,2","-2,-1"],
    policies:["SCRIPTURE"],beliefs:["WORK_ETHIC","DANCE_OF_THE_AURORA"],
    goals:{生产力:"10",科技:"1.5"},budget:3,two:"13",three:"14.5",
    brief:"已固定极光之舞、经文与职业道德。拉夫拉的信仰相邻转为生产力，别忘了学院的科技。"},
  { id:"L-14",title:"双港共建",civ:"GERMANY",leader:"BARBAROSSA",cities:twins,
    tools:["INDUSTRIAL_ZONE","COMMERCIAL_HUB"],techs:["APPRENTICESHIP","CURRENCY"],
    land:["-2,1","-1,-1","-1,0","-1,1","0,-1","0,0","0,1","1,-1","1,0","1,1","2,-1"],
    goals:{生产力:"9"},budget:4,two:"10.5",three:"11",
    brief:"按领土自动归城，每城各能建一座工会和商业中心。边界两侧的邻区可以互相加成。"},
];

export function scenarioLevels(rules:Rules):Level[] {
  return specs.map(s=>{
    const cities = s.cities ?? [{id:"A",名称:"本城",中心:parseKey("0,0"),人口:9}];
    const tiles = new Map<string,Tile>();
    for (const c of cities) for (const p of disc(s.cities ? 2 : 3,c.中心)) tiles.set(key(p),{地形:"TERRAIN_OCEAN"});
    const set = (id:string,t:Tile) => {
      if (!tiles.has(id)) throw Error(s.id+" 地图外的格子 "+id);
      tiles.set(id,t);
    };
    for (const k of s.land) set(k,{地形:s.terrain ?? "TERRAIN_PLAINS"});
    for (const k of s.tundra ?? []) set(k,{地形:"TERRAIN_TUNDRA"});
    for (const k of s.peaks ?? []) set(k,{地形:"TERRAIN_GRASS_MOUNTAIN"});
    for (const k of s.ore ?? []) set(k,{地形:"TERRAIN_PLAINS_HILLS",资源:"RESOURCE_IRON"});
    for (const c of cities) set(key(c.中心),{地形:"TERRAIN_GRASS",区域:"DISTRICT_CITY_CENTER",所属城市:s.cities ? c.id : undefined});
    const board: BoardState = {tiles,城市:s.cities,中心:cities[0].中心,人口:cities[0].人口,
      文明:"CIVILIZATION_"+s.civ,领袖:"LEADER_"+s.leader,
      已解锁科技:new Set(s.techs.map(x=>"TECH_"+x)),已解锁市政:new Set(s.civics?.map(x=>"CIVIC_"+x)),
      已装配政策:new Set(s.policies?.map(x=>"POLICY_"+x)),已选宗教信条:new Set(s.beliefs?.map(x=>"BELIEF_"+x))};
    const goals = new Map(Object.entries(s.goals).map(([y,v])=>[y,parseRat(v)]));
    const tools = s.tools.map(d=>"DISTRICT_"+d);
    const errors = validateBoard(rules,board).map(x=>x.message);
    if (s.cities) for (const id of s.land) if (!cityTerritoryOwner(board,parseKey(id))) errors.push("无主地 "+id);
    const tree = evaluate(rules,board);
    if ([...goals].every(([y,v])=>cmp(total(tree,y),v)>=0)) errors.push("初始已达标");
    if (!rules.leadersByCiv.get(board.文明!)?.some(l=>l.id===board.领袖)) errors.push("文明与领袖不匹配");
    return {关卡id:s.id,名称:s.title,文明:board.文明!,领袖:board.领袖!,关卡类别:"专题",母题:"专题",
      目标类型:goals.size>1?"多产出同时达标":"单一产出达标",目标:goals,约束类型:"区域数",约束值:s.budget,
      二星阈值:parseRat(s.two),三星阈值:parseRat(s.three),贪心基线:"见解数报告",初始局面:board,
      可开始:!errors.length,问题:errors,限定区域:tools,说明:s.brief};
  });
}
