import { type Rules } from "../src/rules.ts";
import { type BoardState, districtPositions } from "../src/board.ts";
import { planDistrict } from "../src/planning.ts";
import { parseKey } from "../src/hex.ts";
import { validateDistrictPlacement } from "../src/legality.ts";
import { evaluate } from "../src/evaluate.ts";
import { boardToData } from "../src/board_file.ts";
import { cmp, sub, ZERO, fmt } from "../src/rational.ts";
import { type Level, meetsGoal, starsOf, scoreOf } from "./levels.ts";

export const FEATURED_LEVELS = ["L-01", "L-05", "L-08", "L-09", "L-07"];
/** 教学、协同、对照、综合。只改变推荐顺序，所有关卡可任选。 */
export const CHAPTERS = [
  { title: "读懂相邻", ids: ["L-01", "L-02", "L-03"] },
  { title: "规划组团", ids: ["L-05", "L-06"] },
  { title: "同图换文明", ids: ["L-08", "L-09"] },
  { title: "平衡双目标", ids: ["L-07", "L-10"] },
  { title: "产业与密度", ids:["L-11","L-12"] },
  { title: "信仰与都市圈", ids:["L-13","L-14"] },
];
const progressKey = "district-planning-stars-v2";
export function readStars(storage: Pick<Storage, "getItem">) {
  const result = new Map<string, number>();
  try {
    const current = storage.getItem(progressKey);
    const saved = JSON.parse(current ?? storage.getItem("district-planning-stars-v1") ?? "{}");
    for (const id of CHAPTERS.flatMap(c => c.ids)) {
      if (!current && ["L-02","L-03","L-09","L-10"].includes(id)) continue;
      if ([1, 2, 3].includes(saved?.[id])) result.set(id, saved[id]);
    }
  } catch { /* 不可读的进度不会阻止选关 */ }
  return result;
}
export function saveStars(storage: Pick<Storage, "setItem">, best: Map<string, number>, id: string, stars: number) {
  if (stars <= (best.get(id) ?? 0)) return;
  best.set(id, stars);
  try { storage.setItem(progressKey, JSON.stringify(Object.fromEntries(best))); }
  catch { return "本次星级仅保留在当前窗口"; }
}

export const LESSONS: Record<string, { title: string; hints: string[]; review: string }> = {
  "L-11": {title:"钢铁走廊", hints:["矿藏越密的地方不一定越适合最终选址。","先找水渠能同时接触市中心和山峰的位置。","在东侧两处矿藏旁预留工会，水渠与商业中心各占它的一格邻位。"],review:"专属加成和普通邻区叠加。商业中心与水渠各给工会 2.5 生产力，矿藏另计。"},
  "L-12": {title:"城下町", hints:["三项产出要分别达标。","让三个区域互为邻居，剧院或商业中心至少有一个紧贴市中心。","把学院留在西北山脚，与另外两个区域组成三角形。"],review:"日本每个普通邻区贡献 1 点。紧凑三角能同时提高三个区域的收益。"},
  "L-13": {title:"北境工坊", hints:["观察冻土环绕的空地，职业道德会复制拉夫拉的信仰相邻。","靠近冻土建拉夫拉，给学院留出山脚。","市政广场要同时贴着两个区域，学院还要兼顾市中心。"],review:"经文翻倍信仰相邻后，职业道德再将其计入生产力。三星布局还要兼顾学院收益。"},
  "L-14": {title:"双港共建", hints:["查看领土归属，两城可各放同一种区域。","让两城的工会彼此相邻，并共享商业中心。","先把两座工会排在边界中央，再在两侧共同邻格放商业中心。"],review:"土地归各城，相邻跨城结算。两座工会可以共享两座商业中心。"},
  "L-01": { title: "读地形", hints: ["先找山脉，再比较邻山数量。", "学院的山脉收益可以叠加。", "用候选对比找出学院收益更高的一格，再让圣地与它相邻。"], review: "地形提供起点收益；放置前先读懂来源，而不只看合计。" },
  "L-02": { title: "相邻成群", hints: ["留意能连成一片的空格。","每个邻区都能给学院带来半点科技。","让学院同时贴近市中心、圣地与商业中心。"], review: "小额加成能累积。留给邻区的空间会影响学院的最终收益。" },
  "L-03": { title: "布局枢纽", hints: ["学院和圣地已建成，只能放一座市政广场。","市政广场可以同时触发两种相邻规则。","在两者的共同邻格放市政广场，为两边各加 1.5。"], review: "市政广场的专属加成和普通邻区加成可以叠加。" },
  "L-06": { title: "为后手铺路", hints: ["观察哪些格子还有可用邻居。","比较孤立格与连片格能容纳几个区域。","找出能同时贴着三个辅助区域的位置，再安排学院。"], review: "第一步的直接收益有限，后续能围绕学院放下的区域数量才决定上限。" },
  "L-10": { title: "留白与聚集", hints: ["分别观察科技和信仰的缺口。","看清书院旁新增区域带来的负数。","给书院留出空地，再让其他区域围绕圣地协作。"], review: "同一张地图上，书院和圣地需要不同的邻居密度。两项目标都达成后再争取更高合计。" },
  "L-05": { title: "给后续留位置", hints: ["当前最高收益，不一定带来最后最高收益。", "比较相互靠近的空格与孤立空格。", "把学院与辅助区域作为一组规划，观察已有学院的增量。"], review: "辅助区域的价值可能落在已有学院上。即时收益与最终收益需要分开比较。" },
  "L-08": { title: "德国：协同布局", hints: ["先确认每城区域唯一性。", "学院周围的辅助区域也能贡献科技。", "留住能围绕学院形成一组的位置，不要只挑单格最高值。"], review: "这张图要与韩国关对照；区域之间的正向协同会影响位置选择。" },
  "L-09": { title: "韩国：疏解邻区", hints: ["书院和市政广场固定，选择其他区域再点空地迁址。","移走书院旁的普通区域，每个回升 1 科技。","分别迁走圣地、剧院广场与商业中心，市政广场正负抵消。"], review: "书院每多一个普通邻区就少 1 科技。保留市政广场的专属加成可抵消它自己的负项。" },
  "L-07": { title: "兼顾两种产出", hints: ["科技和信仰必须分别达标。", "山地位置同时吸引学院和圣地。", "先为两个目标留出位置，再用辅助区域补足；总分高不等于通关。"], review: "多目标不能只追求合计最大；先满足各项底线，再提高星级。" },
};
/** 对辅助区域自动跟踪唯一未达标项。玩家手动切换后持续生效，直到换工具。 */
export function goalFocus(level: Level, boardTotals: ReturnType<typeof evaluate>["合计"], current: string) {
  const missing = [...level.目标].filter(([y, target]) => cmp(boardTotals.get(y) ?? ZERO, target) < 0);
  return missing.length === 1 ? missing[0][0] : level.目标.has(current) ? current : [...level.目标.keys()][0];
}

export function relocations(level: Level, board: BoardState) {
  const movable = new Map<string,string>();
  if (level.约束类型 === "迁址") for (const [id,t] of level.初始局面.tiles) {
    if (t.区域 && !["DISTRICT_CAMPUS","DISTRICT_GOVERNMENT","DISTRICT_CITY_CENTER"].includes(t.区域)
        && board.tiles.get(id)?.区域 === t.区域) movable.set(t.区域, id);
  }
  return movable;
}

export function relocationPlan(rules: Rules, level: Level, board: BoardState, district: string) {
  const origin = relocations(level, board).get(district);
  if (!origin) return;
  const reserved = new Set([...level.初始局面.tiles].filter(([,t])=>t.区域).map(([id])=>id));
  return planDistrict(rules,board,district,{mode:"挑战",challengeBudgetRemaining:challengeRemaining(level,board)},origin,reserved);
}

export function challengeRemaining(level: Level, board: BoardState) {
  if (level.约束类型 === "迁址") return relocations(level,board).size;
  return level.约束值 - (districtPositions(board).length - districtPositions(level.初始局面).length);
}

export function challengeStatus(rules: Rules, level: Level, board: BoardState, palette: readonly string[]) {
  const remaining = challengeRemaining(level, board);
  const totals = evaluate(rules, board).合计;
  const passed = meetsGoal(level, totals), stars = starsOf(level, totals);
  const canPlace = level.限定区域 ? remaining>0 && level.限定区域.some(d=>
    planDistrict(rules,board,d,{mode:"挑战",challengeBudgetRemaining:remaining}).options.size>0) :
    level.约束类型 === "迁址" ? [...relocations(level,board).keys()].some(d => relocationPlan(rules,level,board,d)?.options.size) : remaining > 0 && [...board.tiles.keys()].some(k => palette.some(d =>
    validateDistrictPlacement(rules, board, parseKey(k), d,
      { mode: "挑战", challengeBudgetRemaining: remaining }).length === 0));
  return { remaining, passed, stars, canPlace,
    terminal: stars === 3 || remaining <= 0 || !canPlace,
    reason: stars === 3 ? "已达三星" : remaining <= 0 ? "配额已用完" : !canPlace ? "没有合法放置位置" : "仍可继续规划" };
}

export function challengeReview(rules: Rules, level: Level, board: BoardState) {
  const tree = evaluate(rules, board);
  const difference = sub(level.三星阈值, scoreOf(level, tree.合计));
  const gap = cmp(difference, ZERO) > 0 ? difference : ZERO;
  return { tree, gap, goals: [...level.目标].map(([yieldType, target]) => {
    const actual = tree.合计.get(yieldType) ?? ZERO;
    return { yieldType, target, actual, passed: cmp(actual, target) >= 0 };
  }) };
}

/** Local export only. No names, account identifiers or network transmission. */
export function playtestRecord(rules: Rules, level: Level, board: BoardState, info: {
  seconds: number; hints: number; undos: number; moves: number;
  result: string; build: string;
}) {
  const review = challengeReview(rules, level, board);
  return { level: level.关卡id, ...info,
    stars: starsOf(level, review.tree.合计), threeStarGap: fmt(review.gap),
    goals: review.goals.map(g => ({ yield: g.yieldType, target: fmt(g.target),
      actual: fmt(g.actual), passed: g.passed })),
    finalBoard: boardToData(board) };
}
