import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {R} from "./helpers.ts";
import {customLevel,HistoryBook,referenceBoard} from "../web/replay.ts";
import {scenarioLevels} from "../web/scenarios.ts";
import {loadLevels,starsOf} from "../web/levels.ts";
import {evaluate} from "../src/evaluate.ts";
import {seedHash,readSeed} from "../web/seed.ts";
import {generateSandboxMap,MAP_PRESETS} from "../src/map_generator.ts";
import {planDistrict} from "../src/planning.ts";
const {levels}=loadLevels(R,Object.fromEntries(["levels.csv","level_tiles.csv"].map(n=>
  [n,readFileSync(new URL("../配置表/"+n,import.meta.url),"utf8")])));
levels.push(...scenarioLevels(R));
const catalog={techs:new Set(levels.flatMap(l=>[...l.初始局面.已解锁科技])),
  civics:new Set(levels.flatMap(l=>[...l.初始局面.已解锁市政]))};
const saved=new Map<string,string>();
const storage={getItem:(k:string)=>saved.get(k)??null,setItem:(k:string,v:string)=>saved.set(k,v)};
for(const l of levels) test(l.关卡id+" 参考路线逐步合法、三星，刷新后复盘完整",()=>{
  const b=referenceBoard(R,l)!;
  assert.ok(b);
  const history=new HistoryBook(storage,R,catalog);
  history.save(l,b);
  const pair=new HistoryBook(storage,R,catalog).get(l)!;
  assert.ok(pair);
  assert.equal(starsOf(l,evaluate(R,pair.best).合计),3);
  assert.deepEqual(evaluate(R,pair.last).合计,evaluate(R,b).合计);
});
test("同图继承及历史最佳与最近成绩分离",()=>{
  const l=levels.find(x=>x.关卡id==="L-09")!;
  const tiles=referenceBoard(R,levels.find(x=>x.关卡id==="L-08")!)!.tiles;
  assert.ok(referenceBoard(R,{...l,初始局面:{...l.初始局面,tiles}}));
  const book=new HistoryBook(storage,R,catalog);
  const b=referenceBoard(R,l)!;
  book.save(l,b);
  const first=planDistrict(R,l.初始局面,"DISTRICT_HOLY_SITE",{mode:"挑战",challengeBudgetRemaining:3},
    [...l.初始局面.tiles].find(([,t])=>t.区域==="DISTRICT_HOLY_SITE")![0]).options.get("-3,0")!.board;
  book.save(l,first);
  const pair=new HistoryBook(storage,R,catalog).get(l)!;
  assert.equal(starsOf(l,evaluate(R,pair.last).合计),1);
  assert.equal(starsOf(l,evaluate(R,pair.best).合计),3);
  saved.set(book.key(l),"{");
  assert.equal(new HistoryBook(storage,R,catalog).get(l),undefined);
});
test("双城转自定义挑战时保留城市与配额，拒绝空目标",()=>{
  const b=referenceBoard(R,levels.at(-1)!)!;
  const challenge=customLevel(R,b,"生产力");
  assert.equal(challenge.约束值,4);
  assert.equal(challenge.初始局面.城市!.length,2);
  assert.equal(challenge.三星阈值.n,11);
  assert.throws(()=>customLevel(R,b,"科技"));
  assert.throws(()=>customLevel(R,challenge.初始局面,"生产力"));
  const book=new HistoryBook(storage,R,catalog);
  book.save(challenge,b);
  assert.equal(book.get(challenge),undefined);
});
test("实际候选种子能重现布局，拒绝异常参数",()=>{
  const original=generateSandboxMap(R,{...MAP_PRESETS.balanced,seed:42});
  const hash=seedHash(original.report), config=readSeed(hash)!;
  assert.equal(config.seed,original.report.metadata.candidateSeed);
  assert.deepEqual(generateSandboxMap(R,config,{maxAttempts:1}).board,original.board);
  for(const bad of [hash+".3",hash.replace("standard","xxx"),hash.replace("#map=1","#map=0"),
    hash.replace(/\d+$/,"-1"),hash.replace(/\d+$/,"4294967296")])assert.equal(readSeed(bad),undefined);
});
