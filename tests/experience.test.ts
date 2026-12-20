import { test } from "node:test";
import assert from "node:assert/strict";
import { R } from "./helpers.ts";
import { planDistrict } from "../src/planning.ts";
import { evaluate, total } from "../src/evaluate.ts";
import { rat, fmt } from "../src/rational.ts";
import { validateBoard } from "../src/legality.ts";
import { practiceBoards } from "../web/training.ts";
import { projectHeat } from "../web/sites.ts";
import { readStars } from "../web/challenge.ts";
import { compareBoards } from "../src/compare.ts";

test("练习两候选与正式局面同值，科技随相邻和政策分三步增长",()=>{
  const {campus,boards} = practiceBoards(R);
  for (const b of boards) assert.deepEqual(validateBoard(R,b),[]);
  assert.deepEqual(boards.map(b=>fmt(total(evaluate(R,b),"科技"))),["2","4.5","5","8"]);
  assert.deepEqual(["0,1","1,0"].map(p=>fmt(campus.deltas("科技").get(p)!)),["0.5","2.5"]);
  assert.equal(fmt(total(evaluate(R,boards[2]),"信仰")),"3");
  assert.equal(boards[0].已装配政策.size,0);
  const preview = compareBoards(R,boards[2],boards[3]);
  assert.deepEqual(preview.delta.get("科技"),rat(3));
  assert.deepEqual([...new Set(preview.changes.map(c=>c.position))],["1,0"]);
});

test("目标未满足时逐项封顶，全部达标后恢复目标合计，潜力只数空地",()=>{
  const {campus,holy} = practiceBoards(R);
  const goals = new Map([["科技",rat(3)],["信仰",rat(2)]]);
  assert.deepEqual(projectHeat(R,campus,"目标贡献","科技",goals).get("1,0"),rat(1));
  assert.deepEqual(projectHeat(R,holy,"目标贡献","科技",goals).get("1,-1"),rat(2));
  assert.deepEqual(projectHeat(R,holy,"目标贡献","科技",new Map([["科技",rat(3)]])).get("1,-1"),rat(1,2));
  assert.deepEqual(projectHeat(R,campus,"即时收益","科技"),campus.deltas("科技"));
  assert.deepEqual(projectHeat(R,campus,"邻接潜力","科技").get("1,0"),rat(2));
  assert.equal(projectHeat(R,campus,"邻接潜力","科技").has("0,0"),false);
});

test("整区迁址保留建筑和所属城市，不修改原盘，不能搬回原格",()=>{
  const {boards} = practiceBoards(R);
  const tiles = new Map(boards[1].tiles);
  tiles.set("1,0",{...tiles.get("1,0")!,建筑:["BUILDING_LIBRARY"]});
  const plan = planDistrict(R,{...boards[1],tiles},"DISTRICT_CAMPUS",{mode:"自由",selectedCityId:"A"},"1,0");
  assert.equal(plan.options.has("1,0"),false);
  assert.equal(plan.options.has("2,0"),false);
  const next = plan.options.get("0,1")!.board;
  assert.deepEqual(validateBoard(R,next),[]);
  assert.equal(next.tiles.get("1,0")?.区域,undefined);
  assert.equal(next.tiles.get("1,0")?.建筑,undefined);
  assert.deepEqual(next.tiles.get("0,1")?.建筑,["BUILDING_LIBRARY"]);
  assert.equal(next.tiles.get("0,1")?.所属城市,"A");
  assert.equal(tiles.get("1,0")?.区域,"DISTRICT_CAMPUS");
});

test("旧星级只迁移未重做的五关，新版星级可完整读回",()=>{
  const all = ["01","02","03","05","06","07","08","09","10"].map(n=>"L-"+n);
  const saved = JSON.stringify(Object.fromEntries(all.map(id=>[id,3])));
  const legacy = readStars({getItem:k=>k.endsWith("v1")?saved:null});
  assert.deepEqual([...legacy.keys()].sort(),["L-01","L-05","L-06","L-07","L-08"]);
  assert.equal(readStars({getItem:()=>saved}).size,9);
});
