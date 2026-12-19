import { type BoardState, withDistrict } from "./board.ts";
import { compareYields } from "./compare.ts";
import { evaluate, total, type YieldTree } from "./evaluate.ts";
import { parseKey } from "./hex.ts";
import { validateDistrictPlacement, type LegalityIssue, type PlacementContext } from "./legality.ts";
import { type Rat, sub } from "./rational.ts";
import { type Rules } from "./rules.ts";

/** 一次选址对应一个不可变局面。切换产出只投影数值，点击直接使用预览过的局面。 */
export function planDistrict(rules: Rules, board: BoardState, district: string, context: PlacementContext) {
  const before = evaluate(rules, board);
  const blocked = new Map<string, readonly LegalityIssue[]>();
  const options = new Map<string, { board: BoardState; tree: YieldTree }>();
  for (const id of board.tiles.keys()) {
    const position = parseKey(id);
    const issues = validateDistrictPlacement(rules, board, position, district, context);
    if (issues.length) {
      blocked.set(id, issues);
      continue;
    }
    const next = withDistrict(board, position, district, rules.removedByDistrict, context.selectedCityId);
    options.set(id, { board: next, tree: evaluate(rules, next) });
  }
  function deltas(yieldType: string) {
    const base = total(before, yieldType);
    const out = new Map<string, Rat>();
    for (const [id, option] of options) out.set(id, sub(total(option.tree, yieldType), base));
    return out;
  }
  function explain(id: string) {
    const option = options.get(id);
    return option && compareYields(board, before, option.board, option.tree);
  }
  return { board, district, context, before, blocked, options, deltas, explain };
}
