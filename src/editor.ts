/** 编辑命令只返回新局面或具体原因。无变化时返回原引用，不消耗撤销步数。 */
import { cityTerritoryOwner, inWorkRange, moveCityCenter, withoutResource, type BoardState } from "./board.ts";
import { key, type Axial } from "./hex.ts";
import { cityCenterPlacementConstraint, editConstraint, resourceClearanceConstraint } from "./placement.ts";
import { isWaterTile, syncRiverBanks } from "./river.ts";
import { validateBoard } from "./legality.ts";
import { type Rules } from "./rules.ts";

export type EditTool =
  | { kind: "移除" | "丘陵" | "清除资源" | "城市中心" }
  | { kind: "地形" | "地貌" | "世界奇观"; id: string };
export type EditContext = { mode: "自由"; cityId: string } | { mode: "挑战"; start: BoardState };

export function hillsTerrainId(terrain: string): string | undefined {
  const land = /^TERRAIN_(GRASS|PLAINS|DESERT|TUNDRA|SNOW)(?:_(HILLS|MOUNTAIN))?$/.exec(terrain);
  return land ? `TERRAIN_${land[1]}_HILLS` : undefined;
}

/** 在临时盘面处理替换关系。只有用户确认后才提交清理结果。 */
export function switchProposal(rules: Rules, board: BoardState, civ: string) {
  const proposed = { ...board, 文明: civ, 领袖: rules.leadersByCiv.get(civ)?.[0]?.id };
  const issues = validateBoard(rules, proposed);
  const affected = new Set(issues.flatMap(issue => issue.position ? [key(issue.position)] : []));
  const tiles = new Map(proposed.tiles);
  for (const id of affected) {
    const tile = tiles.get(id);
    if (!tile?.区域 || tile.区域 === "DISTRICT_CITY_CENTER") continue;
    const { 区域, 所属城市, 建筑, ...rest } = tile;
    tiles.set(id, rest);
  }
  const cleaned = { ...proposed, tiles };
  return { proposed, issues, cleaned: validateBoard(rules, cleaned).length ? undefined : cleaned };
}

/** 地图遮罩和提交共用地块条件。涉及已有区域的连带变化在提交前整盘检查。 */
export function editBlockReason(rules: Rules, board: BoardState, p: Axial, tool: EditTool, ctx: EditContext): string {
  const id = key(p), tile = board.tiles.get(id);
  if (!tile) return "地块不在当前地图内";
  if (ctx.mode === "挑战") {
    if (tool.kind !== "移除") return "挑战模式不能修改地图";
    if (ctx.start.tiles.get(id)?.区域) return "关卡初始区域不可移除";
  }
  if (tool.kind === "移除") {
    if (tile.区域 === "DISTRICT_CITY_CENTER") return "请使用移动城市中心工具";
    return tile.区域 ? "" : "此处没有区域";
  }
  if (ctx.mode !== "自由") return "挑战模式不能修改地图";
  switch (tool.kind) {
    case "城市中心": return cityCenterPlacementConstraint(board, p, ctx.cityId, rules);
    case "清除资源": return resourceClearanceConstraint(rules, board, p);
    case "丘陵": return tile.湖泊 || !hillsTerrainId(tile.地形) ? "丘陵只能设置在陆地上" : "";
    case "地形":
      if (tile.区域 === "DISTRICT_CITY_CENTER" &&
          (isWaterTile({ 地形: tool.id }) || tool.id.endsWith("_MOUNTAIN"))) return "请先移动城市中心";
      return "";
    case "地貌": return "";
    case "世界奇观":
      if (!tool.id) return tile.世界奇观 ? "" : "此处没有世界奇观";
      if (tile.区域 || tile.世界奇观 || tile.自然奇观 || tile.资源 || !rules.buildableTerrain.has(tile.地形))
        return "请选择可建造且没有区域、奇观或资源的地块";
      if (!inWorkRange(board, p, ctx.cityId) ||
          (board.城市?.length && cityTerritoryOwner(board, p) !== ctx.cityId)) return "请在当前城市的领土内选择地块";
      return "";
  }
}

export function applyEdit(rules: Rules, board: BoardState, p: Axial, tool: EditTool, ctx: EditContext): BoardState | string {
  const reason = editBlockReason(rules, board, p, tool, ctx);
  if (reason) return reason;
  const id = key(p), tile = board.tiles.get(id)!;
  if (tool.kind === "城市中心" && ctx.mode === "自由")
    return tile.区域 ? board : moveCityCenter(board, ctx.cityId, p);
  if (tool.kind === "清除资源") return withoutResource(board, p);
  const tiles = new Map(board.tiles);
  switch (tool.kind) {
    case "移除": {
      const { 区域, 建筑, 所属城市, ...rest } = tile;
      tiles.set(id, rest);
      break;
    }
    case "地形":
    case "丘陵": {
      const terrain = tool.kind === "地形" ? tool.id : hillsTerrainId(tile.地形)!;
      if (terrain === tile.地形) return board;
      tiles.set(id, { ...tile, 地形: terrain, 湖泊: undefined, 淡水: tile.湖泊 ? undefined : tile.淡水 });
      break;
    }
    case "地貌":
      if ((tile.地貌 ?? "") === tool.id) return board;
      tiles.set(id, { ...tile, 地貌: tool.id || undefined });
      break;
    case "世界奇观": tiles.set(id, { ...tile, 世界奇观: tool.id || undefined }); break;
    default: return "无效的编辑工具";
  }
  const updated = { ...board, tiles };
  const next = tool.kind === "地形" || tool.kind === "丘陵" ? syncRiverBanks(updated) : updated;
  return editConstraint(rules, board, next) || next;
}
