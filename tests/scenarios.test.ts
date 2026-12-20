import test from "node:test";
import assert from "node:assert/strict";
import {R} from "./helpers.ts";
import {scenarioLevels} from "../web/scenarios.ts";
import {reviewScenario} from "../Tools/scenario_quality.mjs";
import {CHAPTERS, LESSONS, challengeStatus, challengeRemaining} from "../web/challenge.ts";
import {planDistrict} from "../src/planning.ts";
import {evaluate,total} from "../src/evaluate.ts";
import {fmt} from "../src/rational.ts";
import {validateBoard} from "../src/legality.ts";
import {cityTerritoryOwner} from "../src/board.ts";
import {parseKey} from "../src/hex.ts";

const levels=scenarioLevels(R);
test("专题路线与四关逐一对应，全部有三档提示",()=>{
  assert.deepEqual(CHAPTERS.slice(4).flatMap(c=>c.ids),levels.map(l=>l.关卡id));
  assert.equal(new Set(CHAPTERS.flatMap(c=>c.ids)).size,13);
  for(const l of levels)assert.equal(LESSONS[l.关卡id].hints.length,3);
});
for (const [i,l] of levels.entries()) test(l.关卡id+" 三档均可达，按真实落位路径达到最优",()=>{
  const q=reviewScenario(R,l);
  assert.deepEqual(q.counts.slice(1),[[2,4,2],[44,16,4],[9,10,1],[6,2,2]][i]);
  assert.equal(q.best,[7,9,14.5,11][i]);
  let b=l.初始局面;
  for (const [d,k] of q.sample) {
    assert.ok(l.限定区域!.includes(d));
    assert.equal(challengeStatus(R,l,b,[]).terminal,false);
    b=planDistrict(R,b,d,{mode:"挑战",challengeBudgetRemaining:challengeRemaining(l,b)}).options.get(k)!.board;
    assert.deepEqual(validateBoard(R,b),[]);
    if(b.城市)assert.equal(b.tiles.get(k)?.所属城市,cityTerritoryOwner(b,parseKey(k)));
  }
  assert.equal(challengeStatus(R,l,b,[]).stars,3);
  if(i===0) assert.ok(q.greedy<6);
  if(i===1) assert.equal(challengeStatus(R,l,{...b,文明:"CIVILIZATION_GERMANY"},[]).passed,false);
  if(i===2){
    assert.equal(fmt(total(evaluate(R,b),"生产力")),"11");
    assert.equal(fmt(total(evaluate(R,{...b,已装配政策:new Set()}),"生产力")),"5.5");
    assert.equal(fmt(total(evaluate(R,{...b,已选宗教信条:new Set()}),"生产力")),"0");
  }
  if(i===3){
    assert.equal(q.hot,"0/6");
    assert.equal(fmt(evaluate(R,b).城市合计.get("A")!.get("生产力")!), "5.5");
    assert.equal(fmt(evaluate(R,b).城市合计.get("B")!.get("生产力")!), "5.5");
  }
});
