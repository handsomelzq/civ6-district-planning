import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { R } from "./helpers.ts";
import { rat } from "../src/rational.ts";
import { planDistrict } from "../src/planning.ts";
import { sandboxBoard } from "../web/presets.ts";
import { heatGrades, toggleSite, siteComparison, sitePanel } from "../web/sites.ts";
import { renderMap } from "../web/render.ts";
import { relocationPlan, CHAPTERS, LESSONS, readStars, saveStars, challengeRemaining, challengeStatus } from "../web/challenge.ts";
import { loadLevels } from "../web/levels.ts";

const board = { ...sandboxBoard(), 已解锁科技: new Set(["TECH_WRITING"]) };
const plan = planDistrict(R, board, "DISTRICT_CAMPUS", { mode: "自由", selectedCityId: "A" });
const ids = ["1,0", "0,1"];

test("色阶区分负数、零、半数边界及并列最高，非正值不标金色", () => {
  const heat = (ns: number[]) => [...heatGrades(new Map(ns.map((n,i) => [String(i), rat(n,2)]))).values()];
  assert.deepEqual(heat([-1,0,1,2,4,4]), ["loss","flat","low","high","best","best"]);
  assert.deepEqual(heat([-2,-1]), ["loss","loss"]);
  assert.deepEqual(heat([]), []);
});

test("标记排除市中心，重复取消，第三个合法候选只替换 B", () => {
  assert.deepEqual(toggleSite(plan, [], "0,0"), []);
  const two = toggleSite(plan, toggleSite(plan, [], ids[0]), ids[1]);
  assert.deepEqual(two, ids);
  assert.deepEqual(toggleSite(plan, two, ids[0]), [ids[1]]);
  assert.deepEqual(toggleSite(plan, two, "1,-1"), ["1,0","1,-1"]);
  assert.deepEqual(two, ids);
});

test("学院两个候选从原局面独立计算，切换指标保留非零差和双目标", () => {
  const { sites, rows } = siteComparison(plan, ids, "粮食", ["信仰","科技"]);
  assert.deepEqual(rows.map(r => r.y), ["粮食","信仰","科技"]);
  const science = rows[2];
  assert.deepEqual(science.values, [rat(5,2), rat(1,2)]);
  assert.deepEqual(science.diff, rat(-2));
  assert.deepEqual(siteComparison(plan, [...ids].reverse(), "科技", []).rows[0].diff, rat(2));
  assert.equal(siteComparison(plan, ["0,0","1,0"], "科技", []).rows[0].diff, undefined);
  for (const site of sites) {
    assert.deepEqual(site.effects, plan.explain(site.id));
    assert.equal(board.tiles.get(site.id)?.区域, undefined);
  }
  assert.match(sitePanel(plan,ids,"科技",[],()=>"核对"), /B−A.*class="loss">-2/);
});

test("公开地图只给合法格着色，关闭热力图仍可见标记", () => {
  const preview = plan.deltas("科技");
  const render = (heat: boolean) => renderMap(R, board, { preview, terrainArt: false, sites: ids,
    grades: heat ? heatGrades(preview) : undefined });
  const svg = render(true);
  assert.equal(svg.match(/class="heat-tile"/g)?.length, plan.options.size);
  assert.equal(svg.match(/class="pv"/g)?.length, plan.options.size);
  assert.match(svg, /class="land-art"/);
  assert.match(svg, />\+2.5<\/text>/);
  assert.equal(render(false).match(/class="site-pin"/g)?.length, 2);
});

test("原四章覆盖 CSV 关卡，每关三档提示，按预览合法落位可到三星", () => {
  const { levels } = loadLevels(R, Object.fromEntries(["levels.csv", "level_tiles.csv"].map(f =>
    [f, readFileSync(new URL("../配置表/" + f, import.meta.url), "utf8")])));
  const route = CHAPTERS.slice(0,4).flatMap(c => c.ids);
  assert.equal(CHAPTERS.length, 6);
  assert.deepEqual([...route].sort(), levels.map(l => l.关卡id).sort());
  const oracle = JSON.parse(readFileSync(new URL("fixtures/levels_oracle.json",import.meta.url), "utf8"));
  for (const level of levels) {
    const id = level.关卡id;
    assert.equal(LESSONS[id].hints.length, 3);
    let b = level.初始局面;
    for (const step of oracle.cases.find((c: { 关卡id: string }) => c.关卡id === id).最优布局) {
      const remaining = challengeRemaining(level, b);
      const p = level.约束类型 === "迁址" ? relocationPlan(R,level,b,step.区域)! : planDistrict(R, b, step.区域, { mode: "挑战", challengeBudgetRemaining: remaining });
      const selected = toggleSite(p, [], step.坐标);
      assert.deepEqual(selected, [step.坐标], id + " " + step.坐标);
      assert.equal(challengeRemaining(level,b), remaining);
      b = p.options.get(step.坐标)!.board;
      assert.equal(challengeRemaining(level,b), remaining - 1);
    }
    assert.equal(challengeStatus(R,level,b,[]).stars, 3, id);
  }
});

test("只保存个人最高星级，忽略损坏记录，禁用存储时仍保留会话进度", () => {
  let value = '{"L-01":1,"L-02":9,"unknown":3}';
  const store = { getItem: () => value, setItem: (_:string,v:string) => { value = v; } };
  const scores = readStars(store);
  assert.deepEqual([...scores], [["L-01",1]]);
  saveStars(store, scores, "L-01", 3);
  saveStars(store, scores, "L-01", 2);
  assert.equal(readStars(store).get("L-01"), 3);
  assert.ok(saveStars({ setItem() { throw Error(); } }, scores, "L-02", 2));
  assert.equal(scores.get("L-02"), 2);
  value = "{";
  assert.equal(readStars(store).size, 0);
});
