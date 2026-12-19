/** 本地选址基准。先逐格核对结果，然后只测选址计算，不含生成、SVG 或浏览器绘制。 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { loadRules } from "../src/rules_node.ts";
import { generateSandboxMap, MAP_PRESETS } from "../src/map_generator.ts";
import { planDistrict } from "../src/planning.ts";
import { validateDistrictPlacement } from "../src/legality.ts";
import { parseKey } from "../src/hex.ts";
import { withDistrict } from "../src/board.ts";
import { evaluate, total } from "../src/evaluate.ts";
import { sub } from "../src/rational.ts";

const rules = loadRules();
const generated = generateSandboxMap(rules, { ...MAP_PRESETS.balanced, cityCount: 4, seed: 42 });
const board = { ...generated.board, 已解锁科技: new Set(["TECH_WRITING"]) };
const context = { mode: "自由", selectedCityId: board.城市[0].id };
const district = "DISTRICT_CAMPUS";
const sweep = () => planDistrict(rules, board, district, context).deltas("科技");
const base = total(evaluate(rules, board), "科技");
const expected = new Map();
for (const id of board.tiles.keys()) {
  const p = parseKey(id);
  if (validateDistrictPlacement(rules, board, p, district, context).length) continue;
  const next = withDistrict(board, p, district, rules.removedByDistrict, context.selectedCityId);
  expected.set(id, sub(total(evaluate(rules, next), "科技"), base));
}
assert.deepEqual(sweep(), expected);
sweep();
const timings = Array.from({ length: 11 }, () => {
  const start = performance.now();
  sweep();
  return performance.now() - start;
}).sort((a, b) => a - b);
console.log(`${board.tiles.size} 格 · ${board.城市.length} 城 · ${expected.size} 个合法落点 · 11 次中位数 ${timings[5].toFixed(2)} ms`);
