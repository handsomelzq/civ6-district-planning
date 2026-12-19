import { test } from "node:test";
import assert from "node:assert/strict";
import { R, board, at } from "./helpers.ts";
import { cityTerritoryOwner, cityTerritoryOwners, withDistrict } from "../src/board.ts";
import { validateDistrictPlacement, validateBoard } from "../src/legality.ts";
import { applyEdit } from "../src/editor.ts";
import { parseKey } from "../src/hex.ts";
import { planDistrict } from "../src/planning.ts";
import { compareBoards } from "../src/compare.ts";
import { rat } from "../src/rational.ts";
import { renderMap } from "../web/render.ts";
import { sandboxBoard } from "../web/presets.ts";

const campus = "DISTRICT_CAMPUS", center = "DISTRICT_CITY_CENTER";
const free = { mode: "自由", cityId: "A" } as const;
const a = { id: "A", 名称: "甲", 中心: at(0,0), 人口: 10 };
const two = { ...sandboxBoard(), 已解锁科技: new Set(["TECH_WRITING"]) };

test("两座城市逐格对照合法性、实际放置、分城与分规则收益", () => {
  for (const city of two.城市!) {
    const ctx = { mode: "自由", selectedCityId: city.id } as const;
    const plan = planDistrict(R, two, campus, ctx);
    const values = plan.deltas("科技");
    assert.ok(plan.options.size > 0);
    for (const id of two.tiles.keys()) {
      const p = parseKey(id);
      const issues = validateDistrictPlacement(R, two, p, campus, ctx);
      assert.deepEqual(plan.blocked.get(id) ?? [], issues);
      if (issues.length) {
        assert.equal(plan.options.has(id), false);
        assert.equal(plan.explain(id), undefined);
        assert.equal(values.has(id), false);
        continue;
      }
      const placed = withDistrict(two, p, campus, R.removedByDistrict, city.id);
      const { sameGeography, ...comparison } = compareBoards(R, two, placed);
      assert.deepEqual(plan.options.get(id)?.board, placed);
      assert.deepEqual(plan.explain(id), comparison);
      assert.deepEqual(values.get(id), comparison.delta.get("科技"));
    }
  }
  assert.equal(two.tiles.get("1,0")?.区域, undefined);
});

test("挑战配额耗尽后没有可提交的预览，关卡初始区域不能删除", () => {
  const plan = planDistrict(R, two, campus, { mode: "挑战", challengeBudgetRemaining: 0 });
  assert.equal(plan.options.size, 0);
  assert.equal(plan.blocked.size, two.tiles.size);
  const ctx = { mode: "挑战", start: two } as const;
  assert.match(String(applyEdit(R, two, a.中心, { kind: "移除" }, ctx)), /初始/);
  assert.match(String(applyEdit(R, two, at(1,0), { kind: "地形", id: "TERRAIN_GRASS" }, ctx)), /挑战/);
});

test("等距格按坐标稳定分配，反转城市顺序不改变领土，地图外不分配", () => {
  const b = board({ "2,0": {}, "3,-2": {}, "0,0": {}, "0,4": {} },
    { 城市: [a, { ...a, id: "B", 中心: at(4,0) }] });
  const reversed = { ...b, 城市: [...b.城市!].reverse() };
  const owners = cityTerritoryOwners(b);
  assert.equal(owners.get("2,0"), "A");
  assert.equal(owners.get("3,-2"), "B");
  for (const id of b.tiles.keys()) assert.equal(cityTerritoryOwner(reversed, parseKey(id)), owners.get(id));
  assert.equal(cityTerritoryOwner(b, at(0,4)), undefined);
  assert.equal(cityTerritoryOwner(b, at(1,0)), undefined);
});

test("迁城保留建筑和奢侈资源，不允许直接删除中心或移到水面", () => {
  const buildings = ["BUILDING_PALACE", "BUILDING_GRANARY"];
  const b = board({ "0,0": { 区域: center, 所属城市: "A", 建筑: buildings },
    "1,0": { 资源: "RESOURCE_WINE" }, "0,1": { 地形: "TERRAIN_COAST" } }, { 城市: [a] });
  const tool = { kind: "城市中心" } as const;
  const moved = applyEdit(R, b, at(1,0), tool, free);
  assert.ok(typeof moved !== "string");
  assert.deepEqual(moved.tiles.get("1,0")?.建筑, buildings);
  assert.equal(moved.tiles.get("1,0")?.资源, "RESOURCE_WINE");
  assert.deepEqual(validateBoard(R, moved), []);
  assert.match(String(applyEdit(R, b, at(0,1), tool, free)), /水面/);
  assert.match(String(applyEdit(R, b, at(0,0), { kind: "移除" }, free)), /移动城市中心/);
});

test("迁城与改地形不能破坏已有区域，重复笔刷不生成新局面", () => {
  const b = board({ "0,0": { 区域: center, 所属城市: "A" },
    "3,0": { 区域: campus, 所属城市: "A" }, "-1,0": {} },
    { 城市: [a], 已解锁科技: ["TECH_WRITING"] });
  assert.match(String(applyEdit(R, b, at(-1,0), { kind: "城市中心" }, free)), /布局失效/);
  assert.match(String(applyEdit(R, b, at(3,0), { kind: "地形", id: "TERRAIN_GRASS_MOUNTAIN" }, free)), /布局失效/);
  assert.equal(applyEdit(R, b, at(-1,0), { kind: "地形", id: "TERRAIN_GRASS" }, free), b);
  assert.equal(b.tiles.get("3,0")?.区域, campus);
});

test("地图编辑后原存档和建筑列表不变，只有新局面移除归属信息", () => {
  const placed = withDistrict(two, at(1,0), campus, R.removedByDistrict, "A");
  const before = structuredClone(placed);
  const next = applyEdit(R, placed, at(1,0), { kind: "移除" }, free);
  assert.ok(typeof next !== "string");
  assert.equal(next.tiles.get("1,0")?.所属城市, undefined);
  assert.equal(next.tiles.get("1,0")?.区域, undefined);
  assert.deepEqual(placed, before);
});

test("负预览显示单个负号，导入的城市 ID 不能改变 SVG 结构", () => {
  const b = board({ "0,0": {} }, { 城市: [{ ...a, id: 'x" title="other' }] });
  const html = renderMap(R, b, { preview: new Map([["0,0", rat(-1)]]) });
  assert.match(html, />-1<\/text>/);
  assert.doesNotMatch(html, /\+-1| title="other/);
});
