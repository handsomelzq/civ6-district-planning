import { type BoardState, cityTerritoryOwner, withDistrict } from "./board.ts";
import { compareYields } from "./compare.ts";
import { evaluate, total, type YieldTree } from "./evaluate.ts";
import { parseKey } from "./hex.ts";
import { validateBoard, validateDistrictPlacement, type LegalityIssue, type PlacementContext } from "./legality.ts";
import { type Rat, sub } from "./rational.ts";
import { type Rules } from "./rules.ts";

/** 一次选址对应一个不可变局面。切换产出只投影数值，点击直接使用预览过的局面。 */
export function planDistrict(rules: Rules, board: BoardState, district: string, context: PlacementContext,
  origin?: string, reserved?: ReadonlySet<string>) {
  const source = origin ? board.tiles.get(origin) : undefined;
  let base = board;
  if (origin) {
    if (!source || source.区域 !== district || district === "DISTRICT_CITY_CENTER") throw Error("无效的迁址来源");
    const { 区域, 建筑, 所属城市, ...tile } = source;
    const tiles = new Map(board.tiles);
    tiles.set(origin, tile);
    base = { ...board, tiles };
  }
  const before = evaluate(rules, board);
  const blocked = new Map<string, readonly LegalityIssue[]>();
  const options = new Map<string, { board: BoardState; tree: YieldTree }>();
  for (const id of board.tiles.keys()) {
    const position = parseKey(id);
    const city = context.mode==="挑战" && base.城市?.length ? cityTerritoryOwner(base,position) : context.selectedCityId;
    const issues = validateDistrictPlacement(rules, base, position, district, {...context, selectedCityId:city});
    if (context.mode==="挑战" && base.城市?.length && !city)
      issues.unshift({code:"E16b",layer:"城市",severity:"错误",message:"只能在城市领土内规划",position});
    if (id === origin || reserved?.has(id)) issues.unshift({ code:"MOVE",layer:"模式",severity:"错误",
      message:"请选择新的空地",position });
    if (issues.length) {
      blocked.set(id, issues);
      continue;
    }
    let next = withDistrict(base, position, district, rules.removedByDistrict, source?.所属城市 ?? city);
    if (origin) {
      if (source?.建筑) {
        const tiles = new Map(next.tiles);
        tiles.set(id, { ...tiles.get(id)!, 建筑: source.建筑 });
        next = { ...next, tiles };
      }
      const conflicts = validateBoard(rules, next);
      if (conflicts.length) { blocked.set(id, conflicts); continue; }
    }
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
  return { board, district, context, origin, before, blocked, options, deltas, explain };
}
