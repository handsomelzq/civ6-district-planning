/** 区域落位的地块级合法性。
 *
 * 这里不处理科技、市政、区域数量上限或挑战配额，只处理由目标格及其
 * 邻格决定的 Civilization VI 放置约束。UI 与静态求值器共用本模块，
 * 避免出现“界面能放、求值器判非法”的两套规则。
 */
import { distance, key, type Axial } from "./hex.ts";
import {
  MIN_CITY_CENTER_DISTANCE, type BoardState, isFreshWaterSource,
  tileAt, moveCityCenter,
} from "./board.ts";
import { type Rules } from "./rules.ts";
import { validateDistrictTile, validateBoard } from "./legality.ts";

export function districtPlacementConstraint(
  rules: Rules, board: BoardState, p: Axial, districtId: string,
): string {
  return validateDistrictTile(rules, board, p, districtId, false)[0]?.message ?? "";
}

/** 自由模式中移动城市中心的地块级约束。 */
export function cityCenterPlacementConstraint(
  board: BoardState, p: Axial, cityId: string, rules?: Rules,
): string {
  const tile = tileAt(board, p);
  if (!tile) return "不在盘面上";
  const current = board.城市?.find((city) => city.id === cityId);
  if (!current) return "未找到所选城市";
  if (key(current.中心) === key(p)) return "";
  if (tile.区域) return "目标地块已有区域";
  if (tile.世界奇观 || tile.自然奇观) return "城市中心不能放在奇观上";
  if (tile.湖泊 || tile.地形 === "TERRAIN_COAST" || tile.地形 === "TERRAIN_OCEAN" || tile.地形.endsWith("_MOUNTAIN")) {
    return "城市中心不能放在水面或山脉上";
  }
  for (const other of board.城市 ?? []) {
    if (other.id === cityId) continue;
    const gap = distance(other.中心, p);
    if (gap < MIN_CITY_CENTER_DISTANCE) {
      return `距离${other.名称}不足，城市中心至少相隔 ${MIN_CITY_CENTER_DISTANCE} 格`;
    }
  }
  if (rules) return editConstraint(rules, board, moveCityCenter(board, cityId, p));
  return "";
}

/** 编辑不能使已有区域失效。旧存档已有的诊断不阻止无关的修复。 */
export function editConstraint(rules: Rules, before: BoardState, after: BoardState): string {
  const errors = validateBoard(rules, after).filter(i => i.severity === "错误");
  if (!errors.length) return "";
  const previous = validateBoard(rules, before);
  const added = errors.find(i => !previous.some(old => old.code === i.code &&
    old.districtId === i.districtId && old.cityId === i.cityId &&
    old.position?.q === i.position?.q && old.position?.r === i.position?.r));
  return added ? `本次编辑会使布局失效 · ${added.message}` : "";
}

/** 自由模式清除资源的共享规则。只有已经满足科技条件的可收获加成资源可清除。 */
export function resourceClearanceConstraint(
  rules: Rules, board: BoardState, p: Axial,
): string {
  const tile = tileAt(board, p);
  if (!tile) return "不在盘面上";
  if (!tile.资源) return "目标地块没有资源";
  const resource = rules.resources.get(tile.资源);
  const name = rules.name(tile.资源);
  if (!resource) return `资源（${name}）缺少配置，不能清除`;
  if (resource.资源类别 !== "加成") {
    return `${resource.资源类别}资源（${name}）不能清除`;
  }
  if (!resource.是否可收获) return `加成资源（${name}）不能清除`;
  const missing = resource.收获前置科技.filter((tech) =>
    !board.已解锁科技.has(tech));
  return missing.length
    ? `清除加成资源（${name}）需要先解锁${missing.map(rules.name.bind(rules)).join("、")}`
    : "";
}
