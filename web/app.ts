/** 应用层：状态、交互、两个模式的接线。
 *
 * 地图控件只传递操作意图。区域候选由 planning 生成，地块编辑由 editor 校验。
 */
import { Rules } from "../src/rules.ts";
import { TABLE_TEXTS } from "./tables.gen.js";      // 构建期生成，见 Tools/build_web.mjs
import { LEVEL_TEXTS } from "./levels.gen.js";      // 同上
import { BUILD_INFO } from "./build.gen.js";
import { PlanWorkspace } from "./workspace.ts";
import { MAX_PLAN_LENGTH } from "./plan_files.ts";
import { parseCsv } from "../src/csv.ts";
import { HistoryBook, referenceBoard, customLevel } from "./replay.ts";
import { readSeed, seedHash } from "./seed.ts";
import { scenarioLevels } from "./scenarios.ts";
import { startPractice } from "./training.ts";
import { projectHeat, type HeatView, heatGrades, toggleSite, sitePanel } from "./sites.ts";
import { planDistrict } from "../src/planning.ts";
import { bindMapView } from "./map_view.ts";
import { compareBoards, compareYields } from "../src/compare.ts";
import { relocations, relocationPlan, goalFocus, CHAPTERS, readStars, saveStars, LESSONS, challengeRemaining, challengeStatus, challengeReview, playtestRecord } from "./challenge.ts";
import {
  evaluate, SUPPORTED_POLICY_IDS, SUPPORTED_BELIEF_IDS, type YieldTree,
} from "../src/evaluate.ts";
import { type BoardState, cityTerritoryOwner } from "../src/board.ts";
import { switchProposal, applyEdit, editBlockReason, type EditContext, type EditTool } from "../src/editor.ts";
import {
  missingResearch, validateBoard,
  type LegalityIssue,
} from "../src/legality.ts";
import { type Axial, key, parseKey } from "../src/hex.ts";
import { fmt, cmp, sub, ZERO, isZero, type Rat } from "../src/rational.ts";
import {
  renderMap, renderTotals, renderBreakdown, yieldColor,
} from "./render.ts";
import {
  loadLevels, meetsGoal, starsOf, scoreOf, goalText, type Level,
} from "./levels.ts";
import { PRESETS, randomSandboxBoard, sandboxBoard, type PresetId } from "./presets.ts";
import {
  brushInfo, formatLegalityIssue, formatResearchAlert, type InfoBrush,
} from "./brush_info.ts";
import { localIconSrc } from "./local_icons.ts";
import {
  eraName, loadProgression, prerequisiteClosure, unlockResearch, progressionGraphLayout,
  type ProgressionData, type ProgressionNode, type TreeKind,
} from "./progression.ts";
import {
  MAP_PRESETS, MapGenerationError, generateSandboxMap, type MapGeneratorConfig,
} from "../src/map_generator.ts";
import { type MapGenerationReport } from "../src/map_report.ts";
import {
  mapConfigFromForm, mergeGeneratedBoard, renderMapGeneratorContent,
  captureMapState, restoreMapState, resetGeneratedBoard, refreshMapReport, renderMapReportSummary,
  type MapStateSnapshot,
} from "./map_generator_ui.ts";

const rules = new Rules(TABLE_TEXTS as never);
const { levels, problems } = loadLevels(rules, LEVEL_TEXTS as never);
for (const level of scenarioLevels(rules)) {
  levels.push(level);
  problems.push(...level.问题.map(message=>level.关卡id+" · "+message));
}
const progression: ProgressionData = loadProgression({
  tech_tree: TABLE_TEXTS["tech_tree.csv"],
  civic_tree: TABLE_TEXTS["civic_tree.csv"],
  policy_cards: TABLE_TEXTS["policy_cards.csv"],
  religion_beliefs: TABLE_TEXTS["religion_beliefs.csv"],
});
const progressionName = (id: string): string =>
  progression.techs.get(id)?.name ?? progression.civics.get(id)?.name ?? rules.name(id);

// ── 可放置的区域调色板 ────────────────────────────────────────────────
// 只列首期用到的区域。取自 districts.csv，不硬编码名称。
import { PALETTE } from "./palette.ts";

const CIVS: [string, string][] = [
  ["CIVILIZATION_GERMANY", "德国 · 汉萨"],
  ["CIVILIZATION_JAPAN", "日本 · 明治维新"],
  ["CIVILIZATION_RUSSIA", "俄罗斯 · 拉夫拉"],
  ["CIVILIZATION_KOREA", "韩国 · 书院"],
];
const TERRAIN_EDIT: [string, string][] = [
  ["TERRAIN_GRASS", "草原"], ["TERRAIN_PLAINS", "平原"],
  ["TERRAIN_GRASS_MOUNTAIN", "山脉"], ["TERRAIN_COAST", "海岸"],
  ["TERRAIN_OCEAN", "海洋"], ["TERRAIN_DESERT", "沙漠"],
  ["TERRAIN_TUNDRA", "冻土"],
];
const FEATURE_EDIT: [string, string][] = [
  ["", "无地貌"], ["FEATURE_FOREST", "森林"], ["FEATURE_JUNGLE", "雨林"],
  ["FEATURE_MARSH", "沼泽"],
];

// ── 状态 ──────────────────────────────────────────────────────────────
type Brush = { kind: "区域"; id: string } | EditTool;

type App = {
  mode: "自由" | "挑战";
  board: BoardState;
  undo: MapStateSnapshot[];
  brush: Brush;
  selected?: Axial;
  hovered?: Axial;
  hoverBrush?: Brush;
  focusYield: string;
  level?: Level;
  settled?: "达成" | "失败";
  preset: PresetId;
  randomSeed?: number;
  selectedCity: string;
  showDebug: boolean;
  progressionTab: "政策卡" | "宗教" | TreeKind;
  mapConfigDraft: MapGeneratorConfig;
  mapReport?: MapGenerationReport;
  mapGenerationError?: string;
  mapInitialBoard?: BoardState;
  mapReportBoard?: BoardState;
};

const app: App = {
  mode: "自由",
  board: sandboxBoard(),
  undo: [],
  brush: { kind: "区域", id: PALETTE[0] },
  focusYield: "科技",
  preset: "mountain", selectedCity: "A", randomSeed: undefined,
  showDebug: false,
  progressionTab: "政策卡",
  mapConfigDraft: MAP_PRESETS.balanced,
};

const workspace = new PlanWorkspace({ getItem: k => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v) }, rules,
  { techs: new Set(progression.techs.keys()), civics: new Set(progression.civics.keys()),
    improvements: new Set(parseCsv(TABLE_TEXTS["improvements.csv"]).map(r => r["改良设施id"])) }, BUILD_INFO.revision);
const restoredPlan = workspace.restore("current");
if (restoredPlan) Object.assign(app, restoreMapState(app, restoredPlan));
else {
  app.board = { ...app.board, 文明: CIVS[0][0], 领袖: rules.leadersByCiv.get(CIVS[0][0])?.[0]?.id };
  app.mapInitialBoard = app.board;
}
let freeState = restoredPlan ?? captureMapState(app);
let freeUndo: MapStateSnapshot[] = [];
let guideOpen = false;
let hintCount = 0;
let runStarted = 0;
let runRecorded = false;
let attempt = 0;
let runMoves = 0;
let runUndos = 0;
const playRecords: object[] = [];
const starStorage = { getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value) };
const historyBook = new HistoryBook(starStorage,rules,{
  techs:new Set(progression.techs.keys()),civics:new Set(progression.civics.keys())});
const bestStars = readStars(starStorage);
let starWarning: string | undefined;
const route = CHAPTERS.flatMap(group => group.ids);
function recordRun(result: string) {
  if (!app.level || runRecorded) return;
  runRecorded = true;
  playRecords.push({attempt,...playtestRecord(rules, app.level, app.board, {
    seconds: Math.max(0, Math.round((Date.now() - runStarted) / 1000)),
    hints: hintCount, undos: runUndos, moves: runMoves, result, build: BUILD_INFO.revision,
  })});
  if (playRecords.length > 100) playRecords.shift();
}

// ── 交互：放置 / 编辑 / 撤销 ──────────────────────────────────────────
type Plan = ReturnType<typeof planDistrict>;
let plan: Plan | undefined;
let heatOn = true;
let heatView: HeatView = "即时收益";
let movingFrom: string | undefined;
let inspectOnly = false;
function clearIntent() {
  movingFrom = undefined;
  inspectOnly = false;
  stopComparing();
}
function chooseCity(id:string) {
  clearIntent();
  app.selectedCity = id;
  lastPlacement = undefined;
  app.selected = app.hovered = undefined;
  render();
}
function cancelTool() {
  if (comparing) stopComparing();
  else if (app.mode === "自由") {
    clearIntent();
    inspectOnly = true;
    lastPlacement = undefined;
    app.selected = app.hovered = undefined;
  } else return;
  render();
}
let comparing = false;
let candidates: readonly string[] = [];
function stopComparing() {
  comparing = false;
  candidates = [];
}
let lastPlacement: { board: BoardState; id: string; change: ReturnType<typeof compareYields> } | undefined;

function refreshPlan() {
  if (inspectOnly || app.brush.kind !== "区域" || app.settled) { plan = undefined; return; }
  const selectedCityId = app.mode === "自由" ? app.selectedCity : undefined;
  const challengeBudgetRemaining = app.mode === "挑战" ? remainingBudget() : undefined;
  if (plan && (app.level?.约束类型 === "迁址" || plan.origin === movingFrom) && plan.board === app.board && plan.district === app.brush.id &&
      plan.context.mode === app.mode && plan.context.selectedCityId === selectedCityId &&
      plan.context.challengeBudgetRemaining === challengeBudgetRemaining) return;
  if (app.level?.约束类型 === "迁址") {
    plan = relocationPlan(rules,app.level,app.board,app.brush.id);
    return;
  }
  plan = planDistrict(rules, app.board, app.brush.id, { mode: app.mode, selectedCityId, challengeBudgetRemaining },movingFrom);
}

function requiredResearch() {
  if (!plan || app.mode !== "自由") return;
  const district = rules.districts.get(rules.effective(plan.district, app.board.文明));
  if (!district) return;
  const missing = missingResearch(district, app.board);
  if (missing.techs.length || missing.civics.length) return missing;
}

function sandboxCurrent(): BoardState {
  if (app.mapInitialBoard) return app.mapInitialBoard;
  return app.randomSeed === undefined
    ? sandboxBoard(app.preset)
    : randomSandboxBoard(app.randomSeed);
}

function switchCiv(id: string) {
  const { proposed, cleaned, issues } = switchProposal(rules, app.board, id);
  const commit = (next: BoardState) => {
    push(); app.board = next; app.selected = app.hovered = undefined;
    $("placement-alert").hidden = true; render();
  };
  if (!issues.length) return commit(proposed);
  render();
  const message = issues.map(i => (i.position ? "(" + key(i.position) + ") " : "") + i.message).join("；");
  showNotice("切换文明有冲突", message + "。取消将保留原文明。");
  const actions = $("conflict-actions");
  actions.innerHTML = '<button id="locate-conflict">定位冲突</button> ' +
    (cleaned ? '<button id="accept-switch">移除冲突区域及其建筑并切换</button> ' : '') +
    '<button id="cancel-switch">取消</button>';
  $("cancel-switch").onclick = () => { $("placement-alert").hidden = true; };
  $("locate-conflict").onclick = () => {
    $("placement-alert").hidden = true;
    app.selected = issues[0].position; app.hovered = undefined; render();
    if (app.selected) $("map").querySelector('[data-xy="' + key(app.selected) + '"]')?.scrollIntoView({block:"nearest",inline:"nearest"});
  };
  if (cleaned) $("accept-switch").onclick = () => commit(cleaned);
}
function showNotice(title: string, body: string, research = false) {
  $("conflict-actions").replaceChildren();
  $("placement-alert-title").textContent = title;
  $("placement-alert-body").textContent = body;
  $("notice-unlock").hidden = !research;
  $("notice-hint").hidden = !research;
  $("placement-alert").hidden = false;
  $(research ? "notice-unlock" : "placement-alert-close").focus();
}

function issueText(issue: LegalityIssue): string {
  if (app.showDebug) return formatLegalityIssue(issue);
  if (issue.code === "E17c" && issue.districtId) {
    const city = app.board.城市?.find(c => c.id === issue.cityId)?.名称 ?? "本城";
    return `${city}的${rules.name(issue.districtId)}已达每城上限${app.mode === "自由" ? "，可切换建设城市" : ""}。`;
  }
  return issue.message;
}
function showPlacementAlert(issues: readonly LegalityIssue[]) {
  const reasons = app.showDebug ? issues.map(issueText) :
    [...formatResearchAlert(issues), ...issues.filter(i => i.layer !== "研究").map(issueText)];
  showNotice("无法建造区域", [...new Set(reasons)].join("；"), !!requiredResearch());
}

function editContext(): EditContext {
  return app.mode === "挑战" ? { mode: "挑战", start: app.level!.初始局面 }
    : { mode: "自由", cityId: app.selectedCity };
}

function blockedMap(): Map<string, string> {
  const m = new Map<string, string>();
  if (app.settled || inspectOnly) return m;
  if (app.brush.kind === "区域") {
    if (plan) for (const [id, issues] of plan.blocked) {
      const district = app.board.tiles.get(id)?.区域;
      if (app.mode==="自由" && district && (!movingFrom || district==="DISTRICT_CITY_CENTER")) continue;
      m.set(id, issueText(issues[0]));
    }
  } else {
    const context = editContext();
    for (const id of app.board.tiles.keys()) {
      const reason = editBlockReason(rules, app.board, parseKey(id), app.brush, context);
      if (reason) m.set(id, reason);
    }
  }
  return m;
}

const remainingBudget = () => app.level ? challengeRemaining(app.level, app.board) : Infinity;

const redoByHistory = new WeakMap<MapStateSnapshot[],MapStateSnapshot[]>();
function redoStack() {
  if (!redoByHistory.has(app.undo)) redoByHistory.set(app.undo,[]);
  return redoByHistory.get(app.undo)!;
}
function historyStep(back:boolean) {
  const state = (back ? app.undo : redoStack()).pop();
  if (!state) return;
  (back ? redoStack() : app.undo).push(captureMapState(app));
  if (app.level) { if (back) runUndos++; runRecorded = false; }
  clearIntent();
  lastPlacement = undefined;
  app.hovered = app.selected = undefined;
  Object.assign(app, restoreMapState(app, state));
  app.mapReportBoard = undefined;
  app.settled = undefined;
  if (!back) checkSettlement();
  render();
}
function push() { redoStack().length = 0; movingFrom = undefined; app.undo.push(captureMapState(app)); if (app.undo.length > 200) app.undo.shift(); }

function onClick(p: Axial, confirmSite = false) {
  if (app.settled) return;
  const k = key(p);
  if (!app.board.tiles.has(k)) return;
  const b = app.brush;
  const tile = app.board.tiles.get(k)!;
  if (app.mode==="自由" && (inspectOnly || b.kind==="区域")) {
    if (tile.区域==="DISTRICT_CITY_CENTER" && tile.所属城市) return chooseCity(tile.所属城市);
    if (inspectOnly || (tile.区域 && !movingFrom)) {
      clearIntent();
      inspectOnly = true;
      if (tile.所属城市) app.selectedCity = tile.所属城市;
      app.selected = p;
      lastPlacement = undefined;
      render(); return;
    }
  }
  if (app.level?.约束类型 === "迁址") {
    const source = [...relocations(app.level,app.board)].find(([,id]) => id === k);
    if (source) { app.brush = {kind:"区域",id:source[0]}; render(); return; }
    if (b.kind !== "区域") return;
  }
  if (b.kind === "区域") {
    const issues = plan?.blocked.get(k);
    if (issues) { showPlacementAlert(issues); return; }
    if (plan && comparing && !confirmSite) {
      candidates = toggleSite(plan, candidates, k);
      render();
      return;
    }
    const option = plan?.options.get(k);
    if (!plan || !option) return;
    push();
    lastPlacement = { board: option.board, id: k, change: plan.explain(k)! };
    app.board = option.board;
  } else {
    const next = applyEdit(rules, app.board, p, b, editContext());
    if (typeof next === "string") return showNotice("无法编辑地块", next);
    if (next === app.board) return;
    push();
    app.board = next;
  }
  app.selected = p;
  if (app.level?.限定区域 && b.kind==="区域") {
    const available = app.level.限定区域.filter(id=>planDistrict(rules,app.board,id,{
      mode:"挑战",challengeBudgetRemaining:remainingBudget()}).options.size);
    if (available.length && !available.includes(b.id)) app.brush = {kind:"区域",id:available[0]};
  }
  if (app.level?.约束类型 === "迁址") {
    const id = [...relocations(app.level,app.board).keys()][0];
    if (id) app.brush = {kind:"区域",id};
  }
  if (app.mode === "挑战") { runMoves++; runRecorded=false; }
  checkSettlement();
  render();
}

function checkSettlement() {
  if (app.mode !== "挑战" || !app.level || app.settled) return;
  const status = challengeStatus(rules, app.level, app.board, PALETTE);
  if (status.terminal) app.settled = status.passed ? "达成" : "失败";
}

// ── 渲染 ──────────────────────────────────────────────────────────────
const $ = (id: string): HTMLElement => document.getElementById(id)!;
const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const mapView = bindMapView($("map"), onClick, p => {
  app.hovered = p;
  $("tileinfo").innerHTML = tileInfo();
  $("impact").innerHTML = impactHtml();
  $("impact").scrollTop = 0;
  updateNet();
});

function updateNet() {
  const id = app.hovered && key(app.hovered);
  const delta = id && plan?.explain(id)?.delta;
  $("totals").querySelectorAll<HTMLElement>(".tot").forEach(el=>{
    const n = delta ? delta.get(el.dataset.yield!) : undefined;
    const badge = el.querySelector<HTMLElement>(".net")!;
    badge.textContent = n && !isZero(n) ? signed(n) : "";
    badge.classList.toggle("negative",!!n && n.n < 0);
  });
}
function inspector(tree:YieldTree) {
  const id = app.selected && key(app.selected);
  const tile = id && app.board.tiles.get(id);
  if (!id || !tile || !tile.区域 || tile.区域==="DISTRICT_CITY_CENTER" || app.mode!=="自由") return "";
  const name = rules.name(rules.effective(tile.区域,app.board.文明));
  const parts = tree.产出.flatMap(y=>y.来源.filter(s=>s.位置 && key(s.位置)===id)
    .flatMap(s=>s.叶子.filter(l=>!isZero(l.增量)).map(l=>esc(y.产出类型)+" "+signed(l.增量)+" · "+esc(l.说明))));
  return "<b>"+esc(name)+" ("+id+")</b>"+(movingFrom ? '<button id="cancel-move">取消移动</button>' :
    '<button id="move-district">移动区域</button>')+
    '<details><summary>本格来源</summary>'+(parts.join("<br>") || "暂无贡献")+"</details>";
}
function heatValues() {
  return plan && projectHeat(rules,plan,heatView,app.focusYield,app.level?.目标);
}
function renderTools(preview?: ReadonlyMap<string, Rat>) {
  const missing = requiredResearch();
  const label = brushInfo(app.brush, rules, app.board.文明, TABLE_TEXTS).title;
  let info = app.settled ? "本局结束" : inspectOnly ? "查看地块 · 选择左侧工具继续" : esc(label);
  const view = $("heat-view") as HTMLSelectElement;
  view.options[1].disabled = !app.level;
  view.value = heatView;
  const metric = heatView==="即时收益" ? app.focusYield : heatView==="邻接潜力" ? "邻格空地" :
    app.level && plan && meetsGoal(app.level,plan!.before.合计) ? "目标合计" : "补足缺口";
  if (missing) {
    const names = [...missing.techs, ...missing.civics].map(progressionName).join("、");
    info += `<button id="unlock-required" title="同时解锁所需前置，可撤销">解锁${esc(names)}及前置</button>`;
  } else if (preview) {
    let best: Rat | undefined;
    for (const value of preview.values()) if (!best || cmp(value, best) > 0) best = value;
    info += best ? `<span>可建 ${preview.size} 格</span><b style="color:${yieldColor(app.focusYield)}">${esc(metric)}最高 ${heatView==="邻接潜力" ? fmt(best)+" 格（估算）" : signed(best)}</b>`
      : "<span>当前无可建地块</span>";
  }
  $("site-tools").hidden = !preview?.size;
  $("heat-toggle").setAttribute("aria-pressed", String(heatOn));
  $("compare-sites").setAttribute("aria-pressed", String(comparing));
  $("compare-sites").textContent = comparing ? "退出对比" : "候选对比";
  $("heat-key").hidden = !heatOn;
  $("sites").hidden = !comparing;
  $("sites").innerHTML = comparing && plan
    ? sitePanel(plan, candidates, app.focusYield, [...(app.level?.目标.keys() ?? [])], changesHtml) : "";
  $("guide-toggle").setAttribute("aria-expanded", String(guideOpen));
  $("guide-toggle").textContent = guideOpen ? "收起" : "引导";
  $("quick-guide").hidden = !guideOpen;
  $("quick-guide").textContent = app.mode === "自由"
    ? "① 选城市和区域　② 点总产出切换热力图　③ 用候选对比标两格　④ 选 A 或 B 建造"
    : "① 查看目标　② 选区域　③ 比较落位收益　④ 尝试在配额内达成三星";
  if (app.mode === "自由") $("quick-guide").insertAdjacentHTML("beforeend",'<button data-practice>选址练习</button>　右键或 Esc 取消工具');
  if (heatView==="邻接潜力") info += " · 只数周边空地，未核验各区域前置和归属";
  $("placement-summary").innerHTML = (plan?.origin ? "迁出 ("+plan.origin+") · " : "") + info;
  const button = document.getElementById("unlock-required");
  if (button) button.onclick = unlockRequired;
}

function render() {
  if (app.mode === "挑战" && !app.level) return;
  if (lastPlacement?.board !== app.board) lastPlacement = undefined;
  if (app.level?.约束类型 === "迁址") {
    const remaining = relocations(app.level,app.board);
    if (remaining.size && (app.brush.kind !== "区域" || !remaining.has(app.brush.id)))
      app.brush = { kind:"区域", id:[...remaining.keys()][0] };
  }
  const previousPlan = plan;
  refreshPlan();
  if (!plan || plan !== previousPlan) stopComparing();
  if (app.mode === "自由" && app.mapReport && app.mapReportBoard !== app.board) {
    app.mapReport = refreshMapReport(rules, app.board, app.mapReport);
    app.mapReportBoard = app.board;
  }
  const reportSummary = document.getElementById("map-generation-summary");
  if (reportSummary) {
    reportSummary.hidden = app.mode !== "自由" || !app.mapReport;
    reportSummary.innerHTML = app.mapReport ? renderMapReportSummary(app.mapReport) : "";
  }
  const tree = plan?.before ?? evaluate(rules, app.board);
  if (app.level && heatView==="目标贡献") app.focusYield = goalFocus(app.level,tree.合计,app.focusYield);
  const preview = heatValues();
  $("map").classList.toggle("all-blocked", !!plan && !plan.options.size);
  $("map").innerHTML = renderMap(rules, app.board, {
    selected: plan?.origin ? parseKey(plan.origin) : app.selected, hovered: app.hovered,
    preview, 预览产出: app.focusYield,
    grades: heatOn && preview ? heatGrades(preview) : undefined, sites: candidates,
    blocked: blockedMap(), selectedCity: app.mode === "自由" ? app.selectedCity : undefined,
  });
  mapView.measure();
  $("totals").innerHTML = renderTotals(tree, app.focusYield);
  updateNet();
  $("inspect").innerHTML = inspector(tree);
  $("inspect").hidden = !$("inspect").innerHTML;
  $("city-section").hidden = !app.board.城市?.length;
  const activeEffects = [...progression.policies.filter(p=>app.board.已装配政策.has(p.id)),
    ...progression.beliefs.filter(b=>app.board.已选宗教信条?.has(b.id))];
  $("effects").hidden = !activeEffects.length;
  $("effects").textContent = "已选择 · "+activeEffects.map(e=>e.name).join("、");
  $("citytotals").innerHTML = cityTotals(tree);
  $("breakdown").innerHTML = renderBreakdown(tree, undefined, app.showDebug);
  $("tileinfo").innerHTML = tileInfo();
  $("impact").innerHTML = impactHtml();
  renderTools(preview);
  if (app.settled && app.level && !runRecorded && app.level.关卡id!=="CUSTOM") {
    starWarning=historyBook.save(app.level,app.board);
    const id = app.level.关卡id;
    starWarning = saveStars(starStorage, bestStars, id, starsOf(app.level, tree.合计)) ?? starWarning;
  }
  $("modebar").innerHTML = modeBar(tree);
  const scroll = $("palette").querySelector(".palette-items")?.scrollTop ?? 0;
  const scrollX = $("palette").querySelector(".palette-items")?.scrollLeft ?? 0;
  $("palette").innerHTML = paletteHtml();
  $("palette").querySelector(".palette-items")!.scrollLeft = scrollX;
  $("palette").querySelector(".palette-items")!.scrollTop = scroll;
  showBrushInfo(app.hoverBrush ?? app.brush);
  $("diag").innerHTML = tree.诊断.length === 0 ? "" :
    tree.诊断.map((d) => `<div class="warn">⚠ ${esc(d.说明)}</div>`).join("");
  const mapGenerator = document.getElementById("map-generator");
  if (mapGenerator) mapGenerator.hidden = app.mode !== "自由";
  $("plans").hidden = app.mode !== "自由";
  for (const id of ["policies", "religion", "tech-tree", "civic-tree"]) $(id).hidden = app.mode !== "自由";
  if (app.mode === "自由") {
    freeState = captureMapState(app); workspace.update(freeState);
    $("save-status").textContent = workspace.status;
  } else $("save-status").textContent = "挑战不覆盖自由局面 · 试玩记录仅在本次窗口";
  if (app.settled) {
    if (!runRecorded) $("modebar").querySelector(".stitle")?.scrollIntoView({block:"nearest"});
    recordRun(app.settled);
  }
  wire();
}

function showBrushInfo(brush: InfoBrush) {
  const info = brushInfo(brush, rules, app.board.文明, TABLE_TEXTS);
  if (!$("brushinfo")) return;
  $("brushinfo").innerHTML = `<b>${esc(info.title)}</b>${info.lines.map((line) =>
    `<div>${esc(line)}</div>`).join("")}`;
}

function removalButton(brush: Brush, label: string): string {
  const on = JSON.stringify(app.brush) === JSON.stringify(brush);
  return `<button class="tool-button ${on ? "on" : ""}" data-brush='${JSON.stringify(brush)}'
    aria-pressed="${on}">${label}</button>`;
}

function tileInfo(): string {
  const p = app.hovered ?? app.selected;
  if (!p) return `<span class="muted">悬停或点击格子看它的属性</span>`;
  const t = app.board.tiles.get(key(p));
  if (!t) return "";
  const bits = [`地形 ${esc(rules.name(t.地形))}`];
  if (t.地貌) bits.push(`地貌 ${esc(rules.name(t.地貌))}`);
  if (t.资源) bits.push(`资源 ${esc(rules.name(t.资源))}`);
  const territory = cityTerritoryOwner(app.board, p);
  if (territory) bits.push(`领土 ${esc(app.board.城市?.find((c) => c.id === territory)?.名称 ?? territory)}`);
  else if (app.board.城市?.length) bits.push("中立地块 · 不属于任何城市");
  if (t.世界奇观) bits.push(`世界奇观 ${esc(t.世界奇观)}`);
  if (t.河流边) bits.push("临河");
  if (t.湖泊) bits.push("湖泊");
  if (t.区域) {
    const did = rules.effective(t.区域, app.board.文明);
    bits.push(`区域 ${esc(rules.name(did))}`);
    if (did !== t.区域) bits.push(`（替换了 ${esc(rules.name(t.区域))}）`);
  }
  return `(${p.q},${p.r})　` + bits.join("　·　");
}

function modeBar(tree: YieldTree): string {
  if (app.mode === "自由") {
    const opts = CIVS.map(([id, nm]) =>
      `<option value="${id}" ${app.board.文明 === id ? "selected" : ""}>${esc(nm)}</option>`).join("");
    const leaders = rules.leadersByCiv.get(app.board.文明 ?? "") ?? [];
    const leaderOpts = leaders.map((l) =>
      `<option value="${esc(l.id)}" ${app.board.领袖 === l.id ? "selected" : ""}>${esc(l.名称)}</option>`).join("");
    const cityOpts = (app.board.城市 ?? []).map((c) =>
      `<option value="${esc(c.id)}" ${app.selectedCity === c.id ? "selected" : ""}>${esc(c.名称)}</option>`).join("");
    const civAbility = rules.civAbility.get(app.board.文明 ?? "") ?? "";
    return `${app.randomSeed === undefined ? "" : `<span class="civ-ability">种子 ${app.randomSeed}</span>`}
      <label>城市 <select id="city">${cityOpts}</select></label>
      <label>文明 <select id="civ">${opts}</select></label>
      <label>领袖 <select id="leader">${leaderOpts}</select></label>
      <button id="undo" ${app.undo.length ? "" : "disabled"}>撤销（${app.undo.length}）</button>
      <button id="redo" ${redoStack().length ? "" : "disabled"}>重做</button>
      <button id="reset">重置</button>
      <span class="civ-ability"><b>${esc(rules.name(app.board.文明 ?? ""))}</b> · ${esc(civAbility)}</span>`;
  }
  const lv = app.level!;
  const got = tree.合计;
  const bars = [...lv.目标].map(([y, need]) => {
    const cur = got.get(y) ?? ZERO;
    const pct = Math.min(100, Number(fmt(cur)) / Number(fmt(need)) * 100);
    const ok = cmp(cur, need) >= 0;
    return `<div class="goal">
      <span class="gname" style="color:${yieldColor(y)}">${esc(y)}</span>
      <span class="gbar"><i style="width:${pct.toFixed(0)}%;background:${yieldColor(y)}"></i></span>
      <span class="gnum ${ok ? "ok" : ""}">${fmt(cur)} / ${fmt(need)}</span></div>`;
  }).join("");
  const left = remainingBudget();
  const score = scoreOf(lv, got);
  const passed = meetsGoal(lv, got);
  const stars = starsOf(lv, got);
  const tier = stars === 3 ? "已达三星" : passed ? "下一星 " + fmt(stars === 1 ? lv.二星阈值 : lv.三星阈值)
    : "三星 " + fmt(lv.三星阈值);
  return `<div class="lvhead">
      <b>${esc(lv.关卡id)}「${esc(lv.名称)}」</b>
      <span class="chip">${esc(lv.关卡类别)}关</span>
      <span class="chip">目标合计 ${fmt(score)} · ${tier}</span>
      <span class="chip">${esc(rules.name(lv.文明))}</span>
      <span class="chip">剩余配额 <b>${left}</b> / ${lv.约束值}</span>
    </div>${bars}${lv.说明 && !app.settled ? `<p class="brief">${esc(lv.说明)}</p>` : ""}${lv.约束类型 === "迁址" ? "保留书院和市政广场，选择邻区再点空地迁址。" : app.settled ? "" : removalButton({ kind: "移除" }, "移除区域")}${settleHtml(tree)}`;
}

function cityTotals(tree: YieldTree): string {
  return (app.board.城市 ?? []).map((c) => {
    const ys = tree.城市合计.get(c.id) ?? new Map();
    const values = [...ys].filter(([, n]) => !isZero(n))
      .map(([y, n]) => `${esc(y)} ${fmt(n)}`).join(" · ") || "暂无区域产出";
    if (app.level) return `<div class="citysum"><b>${esc(c.名称)}</b><span>${values}</span></div>`;
    return `<button class="citysum ${app.selectedCity === c.id ? "active" : ""}" data-city="${esc(c.id)}">
      <b>${esc(c.名称)}</b><span>${values}</span></button>`;
  }).join("");
}

function settleHtml(tree: YieldTree): string {
  const lesson = LESSONS[app.level!.关卡id];
  const hints = lesson ? `<div class="lesson"><b>${esc(lesson.title)}</b>
    ${lesson.hints.slice(0, hintCount).map((h,i) => `<p>提示 ${i+1}：${esc(h)}</p>`).join("")}
    <button id="next-hint" ${hintCount >= lesson.hints.length ? "disabled" : ""}>${hintCount ? "再给一点提示" : "需要提示"}</button></div>` : "";
  if (!app.settled) return `${hints}<div class="lvfoot">
      ${meetsGoal(app.level!, tree.合计) ? `<span>${starsOf(app.level!, tree.合计) === 3 ? "已达三星，可重新结算" : "已达标，可继续冲三星"}</span><button id="finish-level">按当前成绩结算</button>` : ""}
      <button id="undo" ${app.undo.length ? "" : "disabled"}>撤销</button><button id="redo" ${redoStack().length ? "" : "disabled"}>重做</button>
      <button id="retry">重试</button>
      <button id="tolist">返回关卡表</button>
    </div>`;
  const lv = app.level!;
  const stars = starsOf(lv, tree.合计);
  const s = scoreOf(lv, tree.合计);
  const next = lv.关卡id==='CUSTOM' ? undefined : route[route.indexOf(lv.关卡id)+1];
  const review = challengeReview(rules, lv, app.board);
  const comparison = compareBoards(rules, lv.初始局面, app.board);
  const reason = challengeStatus(rules, lv, app.board, PALETTE).reason;
  return `<div class="settle ${app.settled === "达成" ? "win" : "lose"}">
    <div class="stitle">${app.settled === "达成" ? "关卡达成" : "本次未达成"}</div>
    <div class="stars">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</div>
    <table class="sgrid">
      <tr><td>目标</td><td>${esc(goalText(lv))}</td></tr>
      <tr><td>你的产出合计</td><td><b>${fmt(s)}</b></td></tr>
      <tr><td>二星 / 三星</td><td>${fmt(lv.二星阈值)} / ${fmt(lv.三星阈值)}</td></tr>
    </table>
    <p>${esc(reason)} · ${review.goals.some(g => !g.passed)
      ? review.goals.filter(g => !g.passed).map(g => esc(g.yieldType) + "还差 " + fmt(sub(g.target, g.actual))).join(" · ")
      : "距三星合计差 " + fmt(review.gap)}</p>
    ${starWarning ? `<small>${starWarning}</small>` : ""}
    <p>${esc(lesson?.review ?? "比较各个区域的贡献，尝试用不同的放置顺序改进。")}</p>
    <p>${[...lv.目标].map(([y,v]) => `${esc(y)}：${fmt(tree.合计.get(y) ?? ZERO)} / ${fmt(v)}`).join(" · ")}</p>
    <details><summary>关键落位带来的贡献变化</summary>${changesHtml(comparison)}</details>
    <details><summary>查看本次布局的收益来源</summary>${renderBreakdown(tree, undefined, false)}</details>
    <div class="lvfoot">
      ${stars && next ? `<button id="next-level" data-next="${next}">下一关 · ${esc(LESSONS[next].title)} →</button>` : ""}
      <button id="continue-level">继续调整</button><button id="retry">重试</button>
      ${stars && lv.关卡id!=="CUSTOM" ? '<button data-review="'+lv.关卡id+'">复盘与三星对照</button>' : ""}
      <button id="export-playtest">反馈与导出</button>
      <button id="tolist">返回关卡表</button></div></div>`;
}

function availableTools() {
  if (!app.level) return PALETTE;
  if (app.level.限定区域) return app.level.限定区域;
  if (app.level.约束类型 === "迁址") return [...relocations(app.level,app.board).keys()];
  return PALETTE.filter(id => {
    const district = rules.districts.get(rules.effective(id,app.board.文明));
    if (!district || [...app.level!.初始局面.tiles.values()].some(t=>t.区域===id)) return false;
    const missing = missingResearch(district,app.board);
    return !missing.techs.length && !missing.civics.length;
  });
}

function paletteHtml(): string {
  const btn = (b: Brush, label: string, sub = "", limit=false) => {
    const on = !inspectOnly && JSON.stringify(app.brush) === JSON.stringify(b);
    const id = b.kind === "区域" ? rules.effective(b.id, app.board.文明) :
      b.kind === "丘陵" ? "TERRAIN_GRASS_HILLS" :
      b.kind === "城市中心" ? "DISTRICT_CITY_CENTER" :
      b.kind === "清除资源" ? "RESOURCE_STONE" :
      b.kind === "移除" ? "" : b.id;
    const icon = localIconSrc(id);
    return `<button aria-pressed="${on}" class="pb ${limit ? "limit" : ""} ${on ? "on" : ""}" data-brush='${JSON.stringify(b)}'>
      ${icon ? `<img class="pb-icon" src="${icon}" alt="" onerror="this.hidden=true">` : ""}
      <span>${esc(label)}${sub ? `<i>${esc(sub)}</i>` : ""}</span></button>`;
  };
  const districts = availableTools().map((d) => {
    const eff = rules.effective(d, app.board.文明);
    const nm = rules.name(eff);
    const rule = rules.districts.get(eff)!;
    const copies = [...app.board.tiles.values()].filter(t=>t.区域===d);
    const reason = app.level?.约束类型==="迁址" ? "" : copies.length>=rule.每玩家上限 ? "全局已满" :
      app.level && app.board.城市?.length ?
        (app.board.城市.every(c=>copies.filter(t=>t.所属城市===c.id).length>=rule.每城上限) ? "各城已建" : "") :
        copies.filter(t=>app.level || t.所属城市===app.selectedCity).length>=rule.每城上限 ? "本城已建" : "";
    return btn({ kind: "区域", id: d }, nm, reason || (eff !== d ? "替换 "+rules.name(d) : ""), !!reason);
  }).join("");
  let html = `<div class="pgroup"><h4>${app.level?.约束类型==="迁址" ? "选择迁出区域" : "放置区域"}</h4><div class="prow">${districts}</div></div>`;
  if (app.mode === "自由") {
    html += `<div class="pgroup"><h4>城市编辑</h4><div class="prow">${
      btn({ kind: "城市中心" }, "移动城市中心", "当前城市")}</div></div>`;
    html += `<div class="pgroup"><h4>改地形</h4><div class="prow">${
      TERRAIN_EDIT.map(([id, nm]) => btn({ kind: "地形", id }, nm)).join("") +
      btn({ kind: "丘陵" }, "丘陵")}</div></div>`;
    html += `<div class="pgroup"><h4>改地貌</h4><div class="prow">${
      FEATURE_EDIT.map(([id, nm]) => btn({ kind: "地貌", id }, nm)).join("")}</div></div>`;
    html += `<div class="pgroup"><h4>世界奇观</h4><div class="prow">${btn({ kind: "世界奇观", id: "BUILDING_PYRAMIDS" }, "金字塔")}</div></div>`;
  }
  return `<div class="palette-items">${html}</div><div id="brushinfo" class="brush-info" aria-live="polite"></div>`;
}

function openReview(lv:Level, which:"best"|"last", reveal=false) {
  const pair=historyBook.get(lv);
  if (!pair) return;
  const board=pair[which];
  const ref=reveal ? referenceBoard(rules,lv) : undefined;
  const dialog=$("review") as HTMLDialogElement;
  const panel=(title:string,b:BoardState)=>{
    const totals=evaluate(rules,b).合计;
    const summary=[...lv.目标.keys()].map(y=>esc(y)+" "+fmt(totals.get(y)??ZERO)).join(" · ");
    return `<section><h3>${title}　${"★".repeat(starsOf(lv,totals))}</h3><b>${summary}</b>
      ${renderMap(rules,b,{terrainArt:false})}</section>`;
  };
  const diff=ref && compareBoards(rules,board,ref);
  dialog.innerHTML=`<form method="dialog"><button>关闭</button></form>
    <h2>${esc(lv.关卡id)}　${esc(lv.名称)}</h2>
    <div class="lvfoot"><button id="review-toggle">查看${which==="best"?"上次通关":"历史最佳"}</button>
    <button id="review-reference">${reveal?"收起参考":"对照一种三星方案"}</button></div>
    <div class="review-pair">${panel(which==="best"?"历史最佳":"上次通关",board)}${ref?panel("三星参考",ref):""}</div>
    ${diff ? `<h3>参考方案相对你的变化 · ${deltaText(diff.delta)}</h3>
    <p>${esc(LESSONS[lv.关卡id].review)}</p>
    ${diff.cities.length>1?diff.cities.map(c=>esc(c.name)+" "+deltaText(c.delta)).join("　"):""}
    ${diff.changes.length?`<details><summary>逐格查看变化（你的布局 → 参考）</summary>${changesHtml(diff)}</details>`:"<p>两套方案的各项贡献相同。</p>"}`:""}`;
  $("review-toggle").onclick=()=>openReview(lv,which==="best"?"last":"best",reveal);
  $("review-reference").onclick=()=>openReview(lv,which,!reveal);
  if(!dialog.open)dialog.showModal();
}

function levelListHtml(): string {
  const rows = levels.map((lv) => `<tr data-lv="${esc(lv.关卡id)}">
      <td><b>${esc(lv.关卡id)}</b></td><td>${esc(lv.名称)}</td>
      <td><span class="chip">${esc(lv.关卡类别)}</span></td>
      <td>${lv.母题 === "无" ? "—" : esc(lv.母题)}</td>
      <td>${esc(rules.name(lv.文明))}</td>
      <td>${esc(goalText(lv))}</td>
      <td>配额 ${lv.约束值}</td>
      <td class="muted">贪心 ${esc(lv.贪心基线)}</td>
      <td>${lv.可开始
        ? `<button class="play" data-lv="${esc(lv.关卡id)}">开始</button>`
        : `<button class="play" data-lv="${esc(lv.关卡id)}" disabled title="${esc(lv.问题.join("；"))}">不可开始</button>
           <small class="muted">${esc(lv.问题[0] ?? "关卡校验失败")}</small>`}</td>
    </tr>`).join("");
  const warn = problems.length === 0 ? "" :
    `<div class="warn">加载校验发现 ${problems.length} 个问题：<br>${
      problems.map(esc).join("<br>")}</div>`;
  const chapters = CHAPTERS.map((chapter,i) => {
    const cards = chapter.ids.map(id => {
      const lv = levels.find(l => l.关卡id === id);
      if (!lv) return "";
      const icon = lv.限定区域 ? rules.effective(lv.限定区域[0],lv.文明) : lv.文明 === "CIVILIZATION_KOREA" ? "DISTRICT_SEOWON" :
        lv.目标.size > 1 ? "DISTRICT_HOLY_SITE" : i === 1 ? "DISTRICT_GOVERNMENT" : "DISTRICT_CAMPUS";
      const stars = bestStars.get(id) ?? 0;
      return `<button class="play route-card" data-lv="${id}" ${lv.可开始 ? "" : "disabled"}>
        <img src="${localIconSrc(icon)}" alt="">
        <div><small>${id} · ${lv.约束值} 次${lv.约束类型==="迁址"?"迁址":"放置"}</small><b>${esc(LESSONS[id].title)}</b><span>${esc(goalText(lv))}</span></div>
        <em aria-label="最佳 ${stars} 星">${"★".repeat(stars)}<i>${"☆".repeat(3-stars)}</i></em>
      </button>${stars && historyBook.get(lv)?`<button class="revisit" data-review="${id}">回看最佳与上次通关</button>`:""}`;
    }).join("");
    return `<div class="chapter"><h3>0${i+1}　${chapter.title}</h3>${cards}</div>`;
  }).join("");
  return `${warn}<div class="journey"><div><small>CHALLENGES　/　${levels.length}</small><h2>规划挑战</h2></div>
    <span>已通过 ${bestStars.size} / ${levels.length}　 ★ ${[...bestStars.values()].reduce((a,b) => a+b,0)} / ${levels.length*3}</span></div>
    <div class="level-route">${chapters}</div>
    <button id="export-playtest">试玩反馈与记录导出</button><details><summary>全部关卡与设计指标</summary><table class="lvlist"><thead><tr>
    <th>关卡</th><th>名称</th><th>类别</th><th>母题</th><th>文明</th>
    <th>目标</th><th>约束</th><th>基线</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <p class="hint">「贪心基线」是每步选当前收益最高能达到的上限。<b>普通关的基线严格低于目标值</b>——
    这是关卡有规划含量的可计算定义（关卡设计 §1）。教学关、对照关和专题关另按机制与星级可达性验收。</p></details>`;
}

let inherited: Level | undefined;
function startLevel(id: string, custom?:Level) {
  const lv = custom ?? levels.find((l) => l.关卡id === id);
  if (!lv || !lv.可开始) return;
  clearIntent(); heatView = "目标贡献";
  recordRun("重试或切换关卡");
  stopComparing();
  plan = undefined;
  $("stage").scrollTop = $("right").scrollTop = 0;
  // 从上一关三星直接进入时沿用玩家的真实布局。独立选关使用同图三星样板。
  if (id === "L-09" && app.level?.关卡id === "L-08" && starsOf(app.level,evaluate(rules,app.board).合计) === 3)
    inherited = { ...lv, 初始局面: { ...lv.初始局面, tiles: app.board.tiles } };
  else if (app.level?.关卡id !== "L-09" || id !== "L-09") inherited = undefined;
  app.level = inherited ?? lv;
  app.randomSeed = undefined;
  app.board = app.level.初始局面;
  app.undo = [];
  app.settled = undefined;
  attempt++; starWarning = undefined;
  hintCount = 0; runStarted = Date.now(); runRecorded = false; runMoves = 0; runUndos = 0;
  app.selected = app.hovered = undefined;
  mapView.reset();
  $("app-shell").classList.remove("picking");
  $("levellist").replaceChildren();
  app.focusYield = [...lv.目标.keys()][0];
  app.brush = { kind: "区域", id: availableTools()[0] };
  $("levellist").style.display = "none";
  $("play").style.display = "";
  render();
}

function settingsHtml(): string {
  return `<div class="settings-grid">
    <section class="settings-card" ${app.mode === "自由" && !$("app-shell").hidden ? "" : "hidden"}>
      <span class="settings-kicker">工具</span>
      <h3>编辑工具</h3>
      <p>编辑工具只影响当前沙盒布局。</p>
      <div class="settings-actions">
        ${removalButton({ kind: "移除" }, "移除区域")}
        ${removalButton({ kind: "世界奇观", id: "" }, "移除奇观")}
        ${removalButton({ kind: "清除资源" }, "清除加成资源")}
      </div>
    </section>
    <section class="settings-card">
      <span class="settings-kicker">显示</span>
      <h3>信息密度</h3>
      <label class="switch-row"><input id="show-rules" type="checkbox" ${app.showDebug ? "checked" : ""}>
        <span>显示规则编号</span><small>用于核对配置表</small></label>
    </section>
    <section class="settings-card">
      <span class="settings-kicker">资料</span>
      <h3>规则来源</h3>
      <a href="https://github.com/handsomelzq/civ6-district-planning/tree/main/设计" target="_blank" rel="noreferrer">打开拆解文档 ↗</a>
      <a href="https://github.com/handsomelzq/civ6-district-planning/blob/main/README.md" target="_blank" rel="noreferrer">项目说明 ↗</a>
    </section>
  </div>`;
}

function researchLinks(node:ProgressionNode) {
  const districts = PALETTE.map(d=>rules.effective(d,app.board.文明)).filter(id=>{
    const d = rules.districts.get(id)!;
    return d.前置科技.includes(node.id) || d.前置市政.includes(node.id);
  });
  const policies = progression.policies.filter(p=>SUPPORTED_POLICY_IDS.has(p.id) && p.prereqCivic===node.id);
  const labels = districts.map(id=>rules.name(id));
  const info = [labels.length ? "区域前置 · "+labels.join("、") : "",
    policies.length ? "关联政策（可自由装配）· "+policies.map(p=>p.name).join("、") : ""].filter(Boolean).join("　");
  return {districts,info};
}
function progressionNodeButton(kind: TreeKind, node: ProgressionNode): string {
  const unlocked = kind === "科技"
    ? app.board.已解锁科技.has(node.id)
    : app.board.已解锁市政.has(node.id);
  const ready = node.prereqs.every(id=>(kind==="科技" ? app.board.已解锁科技 : app.board.已解锁市政).has(id));
  const links = researchLinks(node);
  const focus = node.focus || !!links.info;
  const icon = links.districts[0] ?? (kind==="科技" ? "DISTRICT_CAMPUS" : "DISTRICT_THEATER");
  return `<button class="progression-node ${focus ? "focus" : ""} ${unlocked ? "unlocked" : ready ? "ready" : ""}"
      data-find="${esc([node.name,links.info,...node.unlocks].join(" "))}"
      data-progression-kind="${kind}" data-progression-id="${esc(node.id)}"
      title="${esc(node.functionText)}${node.unlocks.length ? `｜解锁：${node.unlocks.join("；")}` : ""}">
      <span class="node-top"><i class="node-era">${esc(eraName(node.era))}</i><b>${unlocked ? "已解锁" : ready ? "可研究" : "需前置"}</b></span>
      <span class="node-title"><img class="node-icon" src="${localIconSrc(icon)}" alt=""><strong>${esc(node.name)}</strong></span>
      <span class="node-bottom">${links.districts.length ? "区域前置" : links.info ? "关联政策" : focus ? "规划资料" : "图鉴"}</span>
    </button>`;
}

function progressionTree(kind: TreeKind, nodes: ReadonlyMap<string, ProgressionNode>): string {
  const positions = progressionGraphLayout(nodes);
  const columns = [...nodes.values()].sort((a, b) =>
    (positions.get(a.id)?.column ?? 0) - (positions.get(b.id)?.column ?? 0)
    || (positions.get(a.id)?.row ?? 0) - (positions.get(b.id)?.row ?? 0)
    || a.name.localeCompare(b.name, "zh-CN"));
  const nodeW = 214, nodeH = 34, right = 78;
  const maxColumn = Math.max(...[...positions.values()].map((point) => point.column), 0);
  const maxRow = Math.max(...[...positions.values()].map((point) => point.row), 0);
  const width = Math.max(980, 52 + maxColumn * 288 + nodeW + right);
  const height = Math.max(520, 46 + maxRow * 38 + nodeH + 22);
  const lines: string[] = [];
  for (const node of columns) {
    const to = positions.get(node.id)!;
    for (const parent of node.prereqs) {
      const from = positions.get(parent);
      if (!from) continue;
      const x1 = from.x + nodeW, y1 = from.y + nodeH / 2;
      const x2 = to.x, y2 = to.y + nodeH / 2;
      const bend = (x1 + x2) / 2;
      const parentUnlocked = kind === "科技"
        ? app.board.已解锁科技.has(parent)
        : app.board.已解锁市政.has(parent);
      lines.push(`<path class="tree-branch ${node.focus ? "focus" : ""} ${parentUnlocked ? "unlocked" : ""}" d="M${x1},${y1} C${bend},${y1} ${bend},${y2} ${x2},${y2}"/>`);
    }
  }
  const layers = Array.from({ length: maxColumn + 1 }, (_, column) =>
    `<div class="tree-layer" style="left:${52 + column * 288}px">研究层 ${String(column + 1).padStart(2, "0")}</div>`).join("");
  const cards = columns.map((node) => {
    const p = positions.get(node.id)!;
    return `<div class="tree-node-wrap" style="left:${p.x}px;top:${p.y}px;width:${nodeW}px">${
      progressionNodeButton(kind, node)}</div>`;
  }).join("");
  return `<div class="tree-canvas ${kind === "科技" ? "science-tree" : "civic-tree"}" style="width:${width}px;height:${height}px">${layers}<svg aria-hidden="true" viewBox="0 0 ${width} ${height}">${lines.join("")}</svg>${cards}</div>`;
}

function progressionHoverHtml(kind: TreeKind, node?: ProgressionNode): string {
  if (!node) return `<b>悬停查看节点</b><p>将鼠标移到任一${kind}节点上，查看其功能、前置条件和解锁内容。</p>
    <small>点击节点会自动补全并解锁通往该节点的前置链。</small>`;
  const pool = kind==="科技" ? progression.techs : progression.civics;
  const known = kind==="科技" ? app.board.已解锁科技 : app.board.已解锁市政;
  const missing = prerequisiteClosure(pool,node.id).filter(id=>id!==node.id && !known.has(id));
  const label = known.has(node.id) ? "已解锁" : missing.length ? "自动补全 "+missing.length+" 项前置" : "可直接研究";
  return `<b>${esc(node.name)} · ${label}</b><p>${esc(node.functionText)}　${esc(researchLinks(node).info || "本节点无直接可选区域，图鉴内容仅供参考。")}</p>
    <small>成本 ${esc(node.cost)}　${missing.length ? "同时解锁 "+esc(missing.map(progressionName).join("、")) : "前置 "+esc(node.prereqs.map(progressionName).join("、") || "无")}　${node.unlocks.length ? "解锁 "+esc(node.unlocks.join("、")) : ""}</small>`;
}

function cardPreview(next:BoardState, label:string) {
  const change = compareBoards(rules,app.board,next);
  const cells = new Set(change.changes.map(c=>c.position).filter(Boolean)).size;
  return '<small class="card-preview">'+label+" · "+deltaText(change.delta)+(cells ? "（"+cells+" 格）" : "")+'</small>';
}
let searchText = "", planningOnly = false;
let pinnedNode: ProgressionNode | undefined;
function filterResearch(jump:boolean) {
  const input = document.getElementById("tree-search") as HTMLInputElement | null;
  if (!input) return;
  const checkbox = $("tree-focus") as HTMLInputElement;
  searchText=input.value; planningOnly=checkbox.checked;
  const query = searchText.trim().toLowerCase();
  let first:HTMLElement|undefined, count=0;
  document.querySelectorAll<HTMLElement>(".tree-node-wrap").forEach(wrap=>{
    const node = wrap.querySelector<HTMLElement>(".progression-node")!;
    const show = (!planningOnly || node.classList.contains("focus")) && node.dataset.find!.toLowerCase().includes(query);
    wrap.classList.toggle("filtered",!show);
    if (show) { count++; first ??= node; }
  });
  document.querySelector(".tree-canvas")?.classList.toggle("filtered",!!query || planningOnly);
  $("tree-count").textContent = count ? count+" 项" : "无匹配节点";
  if (jump) {
    pinnedNode = undefined;
    $("progression-hover").innerHTML = progressionHoverHtml(app.progressionTab as TreeKind);
    first?.scrollIntoView({block:"nearest",inline:"center"});
  }
}
function fitResearch() {
  const viewport = document.querySelector<HTMLElement>(".tree-board");
  const canvas = viewport?.querySelector<HTMLElement>(".tree-canvas");
  if (canvas && viewport?.clientHeight) canvas.style.zoom = String(Math.min(1,(viewport.clientHeight-12)/canvas.offsetHeight));
}
window.addEventListener("resize",fitResearch);

let replacement: string | undefined;
function progressionHtml(): string {
  if (app.progressionTab === "政策卡") {
    const active = app.board.已装配政策;
    const slots = Array.from({ length: 3 }, (_, index) => {
      const id = [...active][index];
      const policy = progression.policies.find((p) => p.id === id);
      return `<div class="policy-equipped ${policy ? "filled" : ""}">
        <span>政策槽 ${index + 1}</span><b>${policy ? esc(policy.name) : "空闲"}</b>
        ${policy && replacement ? cardPreview({...app.board,已装配政策:new Set([...active].map(x=>x===policy.id?replacement!:x))},"替换后") : ""}
        ${policy ? `<button data-policy-remove="${esc(policy.id)}" aria-label="${replacement ? "替换" : "卸下"}${esc(policy.name)}">${replacement ? "替换" : "×"}</button>` : ""}
      </div>`;
    }).join("");
    const cards = progression.policies.filter((p) => SUPPORTED_POLICY_IDS.has(p.id)).map((p) => {
      const on = active.has(p.id);
      const icon = p.id === "POLICY_NATURAL_PHILOSOPHY" ? "DISTRICT_CAMPUS"
        : p.id === "POLICY_SCRIPTURE" ? "DISTRICT_HOLY_SITE"
        : p.id === "POLICY_AESTHETICS" ? "DISTRICT_THEATER"
        : p.id === "POLICY_CRAFTSMEN" ? "DISTRICT_INDUSTRIAL_ZONE"
        : "DISTRICT_CITY_CENTER";
      return `<button class="policy-card ${on ? "on" : ""}" data-policy-id="${p.id}">
        <span class="policy-card-head"><img class="policy-icon" src="${localIconSrc(icon)}" alt=""><span class="policy-slot">${esc(p.slot)}</span></span>
        <strong>${esc(p.name)}</strong><small>${esc(p.tag)}</small>
        <p>${esc(p.functionText)}</p>
        <em>前置市政：${esc(progressionName(p.prereqCivic))}</em>
        ${!on && active.size>=3 ? '<small class="card-preview">选择槽位预览替换收益</small>' :
          cardPreview({...app.board,已装配政策:new Set(on ? [...active].filter(id=>id!==p.id) : [...active,p.id])},on?"卸下":"加入")}
        <b class="policy-state">${on ? "已装配" : active.size>=3 ? "选择替换槽" : "加入政策栏"}</b>
      </button>`;
    }).join("");
    return `<div class="policy-slots">${slots}</div>
      <div class="progression-summary"><b>已装配 ${active.size} / 3</b>
      <span>${replacement ? "已满，请选要替换的政策以装入「"+esc(progression.policies.find(p=>p.id===replacement)?.name ?? replacement)+"」" : "自由装配，无需解锁前置市政。"}${replacement ? '<button id="cancel-swap">取消替换</button>' : ""}</span></div>
      <div class="policy-grid">${cards}</div>`;
  }
  if (app.progressionTab === "宗教") {
    const active = app.board.已选宗教信条 ?? new Set<string>();
    const grouped = new Map<string, typeof progression.beliefs>();
    for (const belief of progression.beliefs.filter((b) => SUPPORTED_BELIEF_IDS.has(b.id))) {
      grouped.set(belief.beliefClass, [...(grouped.get(belief.beliefClass) ?? []), belief]);
    }
    return `<div class="progression-summary"><b>已选择 ${active.size} 项信条</b>
      <span>不模拟城市宗教归属；选中后效果直接作用于当前规划局面。</span></div>
      <div class="belief-groups">${[...grouped].map(([beliefClass, beliefs]) =>
        `<section class="belief-group"><h3>${esc(beliefClass)}</h3><div class="belief-grid">${beliefs.map((belief) => {
          const on = active.has(belief.id);
          return `<button class="policy-card belief-card ${on ? "on" : ""}" data-belief-id="${belief.id}">
            <span class="policy-card-head"><img class="policy-icon" src="${localIconSrc("DISTRICT_HOLY_SITE")}" alt=""><span class="policy-slot">${esc(belief.beliefClass)}</span></span><strong>${esc(belief.name)}</strong>
            <p>${esc(belief.functionText)}</p>${cardPreview({...app.board,已选宗教信条:nextBeliefs(belief.id)},on ? "撤下" : beliefs.some(b=>active.has(b.id)) ? "替换同类" : "加入")}<b class="policy-state">${on ? "已采用" : "选择信条"}</b>
          </button>`;
        }).join("")}</div></section>`).join("")}</div>`;
  }
  const nodes = app.progressionTab === "科技" ? progression.techs : progression.civics;
  const unlocked = app.progressionTab === "科技"
    ? app.board.已解锁科技.size : app.board.已解锁市政.size;
  return `<div class="progression-summary"><b>${app.progressionTab} ${unlocked} / ${nodes.size}</b>
    <input type="search" id="tree-search" placeholder="搜索节点、区域或政策" aria-label="搜索研究" value="${esc(searchText)}">
    <label><input id="tree-focus" type="checkbox" ${planningOnly?"checked":""}> 只看规划相关</label>
    <span id="tree-count"></span><span>点击补齐前置 · 拖动画布横移</span></div>
    <div id="progression-hover" class="progression-hover" aria-live="polite">${progressionHoverHtml(app.progressionTab,pinnedNode)}</div>
    <div class="tree-board">${progressionTree(app.progressionTab, nodes)}</div>`;
}

function renderProgression() {
  const scroll = document.querySelector(".tree-board")?.scrollLeft ?? 0;
  $("progression-content").innerHTML = progressionHtml();
  const board = document.querySelector(".tree-board");
  if (board) {
    filterResearch(false);
    requestAnimationFrame(()=>{ fitResearch(); board.scrollLeft = pinnedNode ? scroll : 0; });
  }
}

function openProgression(tab: "政策卡" | "宗教" | TreeKind = app.progressionTab) {
  if (app.mode !== "自由") return;
  replacement = undefined;
  pinnedNode = undefined; searchText=""; planningOnly=false;
  app.progressionTab = tab;
  $("progression-title").textContent = tab === "政策卡" ? "政策" : tab === "宗教" ? "宗教" : `${tab}树`;
  renderProgression();
  $("progression-modal").hidden = false;
  wire();
}

function applyResearch(missing: { techs: string[]; civics: string[] }) {
  if (app.mode !== "自由") return;
  const next = unlockResearch(progression, app.board, missing);
  if (next.已解锁科技.size === app.board.已解锁科技.size &&
      next.已解锁市政.size === app.board.已解锁市政.size) return;
  push();
  app.board = { ...app.board, ...next };
  render();
}

function unlockRequired() {
  const missing = requiredResearch();
  if (!missing) return;
  $("placement-alert").hidden = true;
  applyResearch(missing);
}

function selectProgressionNode(kind: TreeKind, id: string) {
  pinnedNode = (kind==="科技"?progression.techs:progression.civics).get(id);
  applyResearch(kind === "科技" ? { techs: [id], civics: [] } : { techs: [], civics: [id] });
  renderProgression();
  wire();
}

function togglePolicy(id: string, slot = false) {
  if (app.mode !== "自由") return;
  const next = new Set(app.board.已装配政策);
  if (slot && replacement && next.has(id)) {
    const ordered = [...next].map(item => item === id ? replacement! : item);
    next.clear(); for (const item of ordered) next.add(item);
  } else if (next.has(id)) next.delete(id);
  else if (next.size < 3) next.add(id);
  else {
    replacement = id; renderProgression(); wire();
    $("progression-content").querySelector<HTMLButtonElement>("[data-policy-remove]")?.focus();
    return;
  }
  replacement = undefined;
  push();
  app.board = { ...app.board, 已装配政策: next };
  render();
  renderProgression();
  wire();
}

function nextBeliefs(id:string) {
  const selected = new Set(app.board.已选宗教信条 ?? []);
  const belief = progression.beliefs.find((item) => item.id === id);
  if (!belief) return selected;
  if (selected.has(id)) selected.delete(id);
  else {
    // 文明 VI 每种信条类别在一个宗教中至多选择一项；选择同类新项时替换旧项。
    for (const other of progression.beliefs) {
      if (other.beliefClass === belief.beliefClass) selected.delete(other.id);
    }
    selected.add(id);
  }
  return selected;
}
function toggleBelief(id: string) {
  if (app.mode !== "自由") return;
  push();
  app.board = { ...app.board, 已选宗教信条: nextBeliefs(id) };
  render();
  renderProgression();
  wire();
}

function enterMode(mode: "自由" | "挑战") {
  $("home-screen").hidden = true;
  $("app-shell").hidden = false;
  setMode(mode);
}

function openSettings() {
  $("settings-content").innerHTML = settingsHtml();
  $("settings-modal").hidden = false;
  wire();
}

let generatorDraft = app.mapConfigDraft;
function renderMapGeneratorModal(): void {
  $("map-generator-content").innerHTML = renderMapGeneratorContent(
    generatorDraft, app.mapReport, app.mapGenerationError,
  );
}

function openMapGenerator(): void {
  if (app.mode !== "自由") return;
  generatorDraft = app.mapConfigDraft;
  app.mapGenerationError = undefined;
  renderMapGeneratorModal();
  $("map-generator-modal").hidden = false;
  wire();
}

function leaveApp() {
  if (app.mode === "挑战") { recordRun("返回入口"); setMode("自由"); }
  if (location.hash.startsWith("#level=") || location.hash.startsWith("#map=")) history.replaceState(null,"",location.pathname+location.search);
  closePlans();
  $("settings-modal").hidden = true;
  $("map-generator-modal").hidden = true;
  $("progression-modal").hidden = true;
  $("app-shell").hidden = true;
  $("home-screen").hidden = false;
}

// 方案比较与放置预览均复用同一求值器，不复制规则。
const signed = (v: Rat) => `${cmp(v, ZERO) > 0 ? "+" : ""}${fmt(v)}`;
const deltaText = (values: ReadonlyMap<string, Rat>) => [...values].filter(([,v]) => !isZero(v))
  .map(([y,v]) => `${esc(y)} ${signed(v)}`).join(" · ") || "无净变化";
function changesHtml(comparison: ReturnType<typeof compareYields>, target?: string): string {
  const rows = (items:typeof comparison.changes) => items.map(c => `<div class="change-row"><b>${esc(c.source)}${c.position ? ` @ ${esc(c.position)}` : ""}
    </b>
    <span>${esc(c.yield)} ${signed(c.delta)} <small>(${fmt(c.before)} → ${fmt(c.after)})</small></span>
    <small>${esc(c.explanation)}</small>${app.showDebug ? `<code>${esc(c.rule)}</code>` : ""}</div>`).join("");
  if (!target) return rows(comparison.changes);
  const local = comparison.changes.filter(c=>c.position===target);
  const linked = comparison.changes.filter(c=>c.position!==target);
  return (local.length ? "<h5>本格收益</h5>"+rows(local) : "")+
    (linked.length ? "<h5>其他地块联动</h5>"+rows(linked) : "");
}
function impactHtml(): string {
  if (inspectOnly) return "查看模式 · 点击已有区域可移动，点击城市中心可切换城市。";
  const p = app.hovered ?? app.selected;
  const id = p && key(p);
  const placed = id && lastPlacement?.id === id ? lastPlacement.change : undefined;
  const comparison = placed ?? (id ? plan?.explain(id) : undefined);
  if (!comparison || !id) {
    if (p && !app.settled && app.brush.kind !== "区域") {
      const result = applyEdit(rules, app.board, p, app.brush, editContext());
      if (typeof result === "string") return esc(result);
      return result === app.board ? "当前地块无需修改。" : "点击应用当前工具，可撤销。";
    }
    if (app.mode==="自由" && id && app.board.tiles.get(id)?.区域 && !movingFrom)
      return app.board.tiles.get(id)?.区域==="DISTRICT_CITY_CENTER" ? "点击市中心切换当前城市。" : "点击查看本格收益或移动区域。";
    const issues = id && plan?.blocked.get(id);
    if (issues) return `<b>此处不可放置</b>${[...new Set(issues.map(issueText))].map(s => `<p>${esc(s)}</p>`).join("")}`;
    if (app.settled) return "本局已结算，可继续调整或返回选关。";
    if (plan && !plan.options.size) {
      const missing = requiredResearch();
      const example = [...plan.blocked.values()].sort((a,b) => a.length - b.length)[0];
      return missing ? "先解锁所需研究，再比较不同格子的收益。" :
        esc(example?.[0] ? issueText(example[0]) : "没有可用地块");
    }
    return plan ? "悬停可建地块，比较本格与周边区域的收益变化。" : "选择地块应用当前工具。";
  }
  return `<b>${placed ? "已放置" : "预计变化"} · ${deltaText(comparison.delta)}</b>
    ${comparison.cities.filter(c => [...c.delta.values()].some(v => !isZero(v)))
      .map(c => `<p>${esc(c.name)}：${deltaText(c.delta)}</p>`).join("")}
    ${changesHtml(comparison, id)}`;
}
function downloadJson(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
let planMessage = "";
let planFocus: HTMLElement | null = null;
let planPending: (() => void) | undefined;
let planQuestion = "";
function closePlans() { $("plans-modal").hidden = true; planPending = undefined; planFocus?.focus(); }
function applyPlan(state: MapStateSnapshot) {
  mapView.reset();
  push(); Object.assign(app, restoreMapState(app, state));
  app.mapReportBoard = undefined; app.selected = app.hovered = undefined;
  app.settled = undefined; render();
}
function renderPlans() {
  $("plans-content").innerHTML = `<p role="status">${esc(planMessage || workspace.status)}</p>
    <div class="plan-slots">${(["A", "B"] as const).map(id => `<section class="settings-card"><span class="settings-kicker">方案 ${id}</span>
      <h3>${workspace.saved[id] ? "已保存快照" : "空方案"}</h3><button data-save-plan="${id}">${workspace.saved[id] ? "覆盖为当前局面" : "保存当前局面"}</button>
      <button data-load-plan="${id}" ${workspace.saved[id] ? "" : "disabled"}>载入 ${id}</button></section>`).join("")}</div>
    <div class="lvfoot"><button id="export-plan">导出当前 JSON</button>
      <label class="import-plan">导入 JSON <input id="import-plan" type="file" accept=".json,application/json"></label>
      <button id="compare-plans" ${workspace.saved.A && workspace.saved.B ? "" : "disabled"}>比较 A → B</button></div>
    <small>完整保存地图、城市、区域、建筑、研究、政策、宗教和生成模板。撤销历史不导出；A/B 不随自动保存改变。</small>
    ${planPending ? `<div class="plan-confirm" role="alert"><p>${esc(planQuestion)}</p><button id="plan-confirm">确认</button><button id="plan-cancel">取消</button></div>` : ""}
    <details><summary>用当前布局创建挑战</summary>
      <p>保留城市、地形、研究和带建筑的区域，使用原有区域类型和总配额，重建所选产出。自由方案保留。</p>
      <select aria-label="挑战目标" id="custom-goal">${["科技","信仰","生产力","文化","金币","粮食"].map(y=>"<option>"+y+"</option>").join("")}</select>
      <button id="make-challenge">开始自定义挑战</button><p role="status" id="custom-error"></p></details>
    <details><summary>分享地图种子</summary>${app.mapReport?
      '<p>分享随机生成的原始地形与城市。后续编辑、文明和研究请通过 JSON 分享。</p><input readonly aria-label="地图链接" id="share-link"> <button id="copy-seed">复制链接</button>':
      "<p>先用随机地图生成器生成一张地图。</p>"}</details>
    <div id="plan-comparison"></div>`;
  const share=$("copy-seed");
  if (share && app.mapReport) {
    const url=$("share-link") as HTMLInputElement;
    url.value="https://handsomelzq.github.io/civ6-district-planning/"+seedHash(app.mapReport);
    share.onclick=async()=>{
      try { await navigator.clipboard.writeText(url.value); share.textContent="已复制"; }
      catch { url.select(); share.textContent="链接已选中，请手动复制"; }
    };
  }
  const goal=$("custom-goal") as HTMLSelectElement;
  if ([...goal.options].some(o=>o.value===app.focusYield)) goal.value=app.focusYield;
  $("make-challenge").onclick=()=>{
    try {
      const lv=customLevel(rules,app.board,goal.value);
      closePlans(); setMode("挑战"); startLevel(lv.关卡id,lv);
    } catch (error) { $("custom-error").textContent=(error as Error).message; }
  };

  const confirm = (question: string, action: () => void) => { planQuestion = question; planPending = action; renderPlans(); $("plan-cancel").focus(); };
  document.querySelectorAll<HTMLElement>("[data-save-plan]").forEach(b => b.onclick = () => {
    const id = b.dataset.savePlan as "A" | "B";
    const save = () => {
      try { workspace.saveSlot(id, captureMapState(app)); planMessage = `方案 ${id} 已更新。${workspace.status}`; }
      catch (e) { planMessage = `保存失败，原快照未修改：${(e as Error).message}`; }
      renderPlans();
    };
    if (workspace.saved[id]) confirm(`覆盖方案 ${id}？原快照将被替换。`, save); else save();
  });
  document.querySelectorAll<HTMLElement>("[data-load-plan]").forEach(b => b.onclick = () => {
    const state = workspace.restore(b.dataset.loadPlan as "A" | "B");
    if (state) confirm("载入将替换当前局面，可用撤销恢复。", () => { applyPlan(state); planMessage = "已载入，可关闭窗口继续规划。"; renderPlans(); });
  });
  const yes = document.getElementById("plan-confirm");
  if (yes) yes.onclick = () => { const action = planPending; planPending = undefined; action?.(); };
  const no = document.getElementById("plan-cancel");
  if (no) no.onclick = () => { planPending = undefined; renderPlans(); };
  $("export-plan").onclick = () => {
    try { downloadJson("civ6-plan.json", workspace.encode(captureMapState(app))); }
    catch (e) { planMessage = `导出失败：${(e as Error).message}`; renderPlans(); }
  };
  ($("import-plan") as HTMLInputElement).onchange = async event => {
    const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
    try {
      if (file.size > MAX_PLAN_LENGTH) throw new Error("存档超过 2 MB，请选择本工具导出的存档");
      const state = workspace.parse(await file.text());
      if (app.mode !== "自由" || $("plans-modal").hidden) return;
      confirm("文件校验通过。导入将替换当前局面，可撤销。", () => { applyPlan(state); planMessage = "导入成功。"; renderPlans(); });
    } catch (e) { planMessage = `导入失败，当前局面未修改：${(e as Error).message}`; renderPlans(); }
  };
  $("compare-plans").onclick = () => {
    const a = workspace.restore("A"), b = workspace.restore("B"); if (!a || !b) return;
    const c = compareBoards(rules, a.board, b.board);
    $("plan-comparison").innerHTML = `<h3>A → B：${deltaText(c.delta)}</h3>
      <p>${c.sameGeography ? "同一地图结构，可以比较布局与文明体系差异。" : "地图或城市结构不同；差值同时包含环境变化，不是纯布局对照。"}</p>
      ${c.cities.map(city => `<p>${esc(city.name)}：${deltaText(city.delta)}</p>`).join("")}
      <h4>非零贡献变化</h4>${changesHtml(c) || "<p>没有产出贡献变化。</p>"}`;
  };
}
$("plans").onclick = () => {
  if (app.mode !== "自由") return;
  planFocus = document.activeElement as HTMLElement; planMessage = ""; planPending = undefined;
  renderPlans(); $("plans-modal").hidden = false; $("plans-close").focus();
};
$("plans-close").onclick = closePlans;
$("plans-modal").onclick = e => { if (e.target === $("plans-modal")) closePlans(); };
document.addEventListener("keydown", e => {
  if ($("plans-modal").hidden) return;
  if (e.key === "Escape") { e.preventDefault(); closePlans(); }
  if (e.key === "Tab") {
    const items = [...$("plans-modal").querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),[tabindex='0']")];
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  }
});

// ── 事件接线 ──────────────────────────────────────────────────────────
$("heat-toggle").onclick = () => { heatOn = !heatOn; render(); };
$("compare-sites").onclick = () => {
  if (!plan?.options.size) return;
  if (comparing) stopComparing();
  else { comparing = true; $("right").scrollTop = 0; }
  render();
};
$("sites").onclick = event => {
  const b = (event.target as Element).closest("button");
  if (!b || !comparing) return;
  if (b.id === "clear-sites") { candidates = []; render(); }
  const id = b.dataset.siteBuild;
  if (id && candidates.includes(id) && plan?.options.has(id)) onClick(parseKey(id), true);
};

function wire() {
  $("guide-toggle").onclick = () => { guideOpen = !guideOpen; renderTools(heatValues()); };
  $("heat-view").onchange = () => { heatView = ($("heat-view") as HTMLSelectElement).value as HeatView; heatOn=true; render(); };
  const move = document.getElementById("move-district");
  if (move) move.onclick = () => {
    clearIntent();
    movingFrom = key(app.selected!);
    const source = app.board.tiles.get(movingFrom)!;
    app.selectedCity = source.所属城市 ?? app.selectedCity;
    app.brush = {kind:"区域",id:source.区域!};
    app.focusYield = rules.adjacency.get(rules.effective(source.区域!,app.board.文明))?.[0]?.产出类型 ?? app.focusYield;
    lastPlacement = undefined;
    app.hovered = undefined;
    render();
  };
  const cancelMove = document.getElementById("cancel-move");
  if (cancelMove) cancelMove.onclick = () => { stopComparing(); cancelTool(); };
  $("notice-unlock").onclick = unlockRequired;
  const hint = document.getElementById("next-hint");
  if (hint) hint.onclick = () => { hintCount++; render(); };
  const finish = document.getElementById("finish-level");
  if (finish) finish.onclick = () => { app.settled = "达成"; render(); };
  const advance = document.getElementById("next-level");
  if (advance) advance.onclick = () => startLevel(advance.dataset.next!);
  const resume = document.getElementById("continue-level");
  if (resume) resume.onclick = () => { app.settled = undefined; render(); };
  const exportPlay = document.getElementById("export-playtest");
  if (exportPlay) exportPlay.onclick = () => {
    $("record-count").textContent="当前窗口记录 "+playRecords.length+" 条（最多保留最近 100 条）。";
    ($("feedback") as HTMLDialogElement).showModal();
  };
  $("download-feedback").onclick=()=>downloadJson("civ6-playtest.json", JSON.stringify({
    format:"civ6-local-playtest",version:2,build:BUILD_INFO,records:playRecords,
    feedback:{difficulty:($("difficulty") as HTMLSelectElement).value,comment:($("comment") as HTMLTextAreaElement).value}
  },null,2));
  const treeBoard = document.querySelector<HTMLElement>(".tree-board");
  if (treeBoard) {
    $("tree-search").oninput = $("tree-focus").onchange = () => filterResearch(true);
    let dragging = false;
    let startX = 0;
    let startScrollLeft = 0;
    treeBoard.onpointerdown = (event) => {
      // 节点本身保留点击研究功能；从画布空白区按下才启动平移。
      if (event.button !== 0 || (event.target as HTMLElement).closest(".progression-node")) return;
      dragging = true;
      startX = event.clientX;
      startScrollLeft = treeBoard.scrollLeft;
      treeBoard.classList.add("dragging");
      treeBoard.setPointerCapture(event.pointerId);
    };
    treeBoard.onpointermove = (event) => {
      if (!dragging) return;
      treeBoard.scrollLeft = startScrollLeft - (event.clientX - startX);
    };
    const stopDragging = (event: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      treeBoard.classList.remove("dragging");
      if (treeBoard.hasPointerCapture(event.pointerId)) treeBoard.releasePointerCapture(event.pointerId);
    };
    treeBoard.onpointerup = stopDragging;
    treeBoard.onpointercancel = stopDragging;
    treeBoard.onpointerleave = (event) => {
      if (dragging && !treeBoard.hasPointerCapture(event.pointerId)) stopDragging(event);
    };
  }
  document.querySelectorAll<HTMLElement>(".pb, .tool-button").forEach((b) => {
    b.onmouseenter = b.onfocus = () => { app.hoverBrush = JSON.parse(b.dataset.brush!); showBrushInfo(app.hoverBrush!); };
    b.onmouseleave = b.onblur = () => { app.hoverBrush = undefined; showBrushInfo(app.brush); };
    b.onclick = () => {
      if (b.closest("#settings-modal")) $("settings-modal").hidden = true;
      lastPlacement = undefined;
      app.selected = app.hovered = undefined;
      clearIntent();
      app.brush = JSON.parse(b.dataset.brush!);
      app.hoverBrush = undefined;
      if (app.brush.kind === "区域") {
        const did = rules.effective(app.brush.id, app.board.文明);
        const main = rules.adjacency.get(did)?.find((r) => r.目标类别 !== "自身");
        if (main && (!app.level || app.level.目标.has(main.产出类型))) app.focusYield = main.产出类型;
        if (app.level) app.focusYield = goalFocus(app.level, evaluate(rules,app.board).合计, app.focusYield);
      }
      render();
    };
  });
  document.querySelectorAll<HTMLElement>(".tot").forEach((t) => {
    t.onclick = () => { app.focusYield = t.dataset.yield!; heatView="即时收益"; render(); };
  });
  const civ = document.getElementById("civ") as HTMLSelectElement | null;
  if (civ) civ.onchange = () => switchCiv(civ.value);
  const leader = document.getElementById("leader") as HTMLSelectElement | null;
  if (leader) leader.onchange = () => {
    push(); app.board = { ...app.board, 领袖: leader.value }; render();
  };
  const city = document.getElementById("city") as HTMLSelectElement | null;
  if (city) city.onchange = () => chooseCity(city.value);
  document.querySelectorAll<HTMLElement>(".citysum").forEach((el) => {
    el.onclick = () => chooseCity(el.dataset.city!);
  });
  const undo = document.getElementById("undo");
  if (undo) undo.onclick = () => historyStep(true);
  const redo = document.getElementById("redo");
  if (redo) redo.onclick = () => historyStep(false);
  const reset = document.getElementById("reset");
  if (reset) reset.onclick = () => {
    const next = resetGeneratedBoard(app.board, sandboxCurrent());
    const conflict = validateBoard(rules, next)[0];
    if (conflict) return showNotice("重置后布局有冲突", conflict.message);
    push(); app.board = next; render();
  };
  const retry = document.getElementById("retry");
  if (retry) retry.onclick = () => startLevel(app.level!.关卡id,app.level?.关卡id==="CUSTOM"?app.level:undefined);
  const tolist = document.getElementById("tolist");
  if (tolist) tolist.onclick = () => { recordRun("返回关卡表"); setMode("挑战"); };
  $("levellist").onclick = event => {
    const row = (event.target as Element).closest<HTMLElement>("[data-lv]");
    if (row?.dataset.lv) startLevel(row.dataset.lv);
  };
  const settings = document.getElementById("settings");
  if (settings) settings.onclick = openSettings;
  const mapGenerator = document.getElementById("map-generator");
  if (mapGenerator) {
    mapGenerator.hidden = app.mode !== "自由";
    mapGenerator.onclick = openMapGenerator;
  }
  const mapGeneratorClose = document.getElementById("map-generator-close");
  if (mapGeneratorClose) mapGeneratorClose.onclick = () => { $("map-generator-modal").hidden = true; };
  const mapGeneratorModal = document.getElementById("map-generator-modal");
  if (mapGeneratorModal) mapGeneratorModal.onclick = (event) => {
    if (event.target === mapGeneratorModal) mapGeneratorModal.hidden = true;
  };
  document.querySelectorAll<HTMLElement>("[data-map-preset]").forEach((button) => {
    button.onclick = () => {
      const preset = button.dataset.mapPreset as keyof typeof MAP_PRESETS;
      generatorDraft = { ...MAP_PRESETS[preset], seed: generatorDraft.seed };
      app.mapGenerationError = undefined;
      renderMapGeneratorModal(); wire();
    };
  });
  const mapForm = document.getElementById("map-generator-form") as HTMLFormElement | null;
  if (mapForm) {
    const read = (): MapGeneratorConfig => {
      const data = new FormData(mapForm);
      return mapConfigFromForm(Object.fromEntries([
        "preset", "cityCount", "ocean", "relief", "desert", "rivers", "resources", "polar", "seed",
      ].map((name) => [name, String(data.get(name) ?? "")])) as never);
    };
    mapForm.onchange = () => {
      try { generatorDraft = read(); app.mapGenerationError = undefined; renderMapGeneratorModal(); wire(); }
      catch (error) { app.mapGenerationError = (error as Error).message; renderMapGeneratorModal(); wire(); }
    };
    mapForm.onsubmit = (event) => {
      event.preventDefault();
      try {
        generatorDraft = read();
        const result = generateSandboxMap(rules, generatorDraft, { context: app.board });
        push();
        app.mapConfigDraft = generatorDraft;
        mapView.reset();
        app.board = mergeGeneratedBoard(app.board, result.board);
        app.mapReport = result.report;
        app.mapReportBoard = app.board;
        app.mapInitialBoard = app.board;
        app.mapGenerationError = undefined;
        app.randomSeed = app.mapConfigDraft.seed;
        app.selectedCity = app.board.城市?.[0]?.id ?? "A";
        app.selected = undefined;
        $("map-generator-modal").hidden = true;
        render();
      } catch (error) {
        app.mapGenerationError = error instanceof MapGenerationError
          ? error.message : `地图生成失败：${(error as Error).message}`;
        renderMapGeneratorModal(); wire();
      }
    };
  }
  const randomSeed = document.getElementById("map-random-seed");
  if (randomSeed) randomSeed.onclick = () => {
    generatorDraft = { ...generatorDraft, seed: Math.floor(Math.random() * 0x100000000) >>> 0 };
    app.mapGenerationError = undefined;
    renderMapGeneratorModal(); wire();
  };
  const closeSettings = document.getElementById("settings-close");
  if (closeSettings) closeSettings.onclick = () => { $("settings-modal").hidden = true; };
  const modal = document.getElementById("settings-modal");
  if (modal) modal.onclick = (event) => {
    if (event.target === modal) modal.hidden = true;
  };
  const placementClose = document.getElementById("placement-alert-close");
  if (placementClose) placementClose.onclick = () => {
    const placementModal = document.getElementById("placement-alert");
    if (placementModal) placementModal.hidden = true;
  };
  const placementModal = document.getElementById("placement-alert");
  if (placementModal) placementModal.onclick = (event) => {
    if (event.target === placementModal) placementModal.hidden = true;
  };
  const showRules = document.getElementById("show-rules") as HTMLInputElement | null;
  if (showRules) showRules.onchange = () => {
    app.showDebug = showRules.checked;
    render();
  };
  document.querySelectorAll<HTMLElement>(".progression-tab").forEach((tab) => {
    tab.onclick = () => openProgression(tab.dataset.progressionTab as "政策卡" | TreeKind);
  });
  document.querySelectorAll<HTMLElement>(".progression-node").forEach((node) => {
    const kind = node.dataset.progressionKind as TreeKind;
    const detail = () => {
      const current = (kind === "科技" ? progression.techs : progression.civics)
        .get(node.dataset.progressionId!);
      const panel = document.getElementById("progression-hover");
      if (panel) panel.innerHTML = progressionHoverHtml(kind, current);
    };
    const clearDetail = () => {
      const panel = document.getElementById("progression-hover");
      if (panel) panel.innerHTML = progressionHoverHtml(kind,pinnedNode);
    };
    node.onmouseenter = node.onfocus = detail;
    node.onmouseleave = node.onblur = clearDetail;
    node.onclick = () => selectProgressionNode(
      kind, node.dataset.progressionId!);
  });
  document.querySelectorAll<HTMLElement>(".policy-card").forEach((card) => {
    if (card.dataset.policyId) card.onclick = () => togglePolicy(card.dataset.policyId!);
    if (card.dataset.beliefId) card.onclick = () => toggleBelief(card.dataset.beliefId!);
  });
  const cancelSwap = document.getElementById("cancel-swap");
  if (cancelSwap) cancelSwap.onclick = () => { replacement = undefined; renderProgression(); wire(); };
  document.querySelectorAll<HTMLElement>("[data-policy-remove]").forEach((button) => {
    button.onclick = () => togglePolicy(button.dataset.policyRemove!, true);
  });
  const progressionClose = document.getElementById("progression-close");
  if (progressionClose) progressionClose.onclick = () => { $("progression-modal").hidden = true; };
  const progressionModal = document.getElementById("progression-modal");
  if (progressionModal) progressionModal.onclick = (event) => {
    if (event.target === progressionModal) progressionModal.hidden = true;
  };
}

function setMode(m: "自由" | "挑战") {
  if (app.mode === "挑战") recordRun("切换模式");
  if (app.mode === "自由" && m !== "自由") {
    freeState = captureMapState(app); freeUndo = app.undo; workspace.update(freeState);
  }
  const wasFree = app.mode === "自由";
  clearIntent(); heatView = "即时收益";
  app.mode = m;
  stopComparing();
  plan = lastPlacement = undefined;
  app.hoverBrush = undefined;
  mapView.reset();
  $("app-shell").classList.toggle("picking", m === "挑战");
  app.settled = undefined;
  document.body.dataset.mode = m;
  document.querySelectorAll<HTMLElement>(".tab").forEach((t) =>
    t.classList.toggle("on", t.dataset.mode === m));
  if (m === "自由") {
    app.level = undefined;
    $("levellist").replaceChildren();
    Object.assign(app, restoreMapState(app, freeState));
    if (!wasFree) app.undo = freeUndo;
    app.mapGenerationError = undefined; app.mapReportBoard = undefined;
    app.selected = app.hovered = undefined;
    app.brush = { kind: "区域", id: PALETTE[0] }; app.focusYield = "科技";
    $("levellist").style.display = "none";
    $("play").style.display = "";
    render();
  } else {
    app.level = undefined;
    $("plans").hidden = true; $("map-generator").hidden = true;
    for (const id of ["policies", "religion", "tech-tree", "civic-tree"]) $(id).hidden = true;
    for (const id of ["modebar", "palette", "map", "impact", "breakdown", "totals", "citytotals"]) $(id).replaceChildren();
    $("levellist").innerHTML = levelListHtml();
    $("levellist").style.display = "";
    $("play").style.display = "none";
    wire();
  }
}

document.querySelectorAll<HTMLElement>(".tab").forEach((t) => {
  t.onclick = () => { if (t.dataset.mode !== app.mode) setMode(t.dataset.mode as "自由" | "挑战"); };
});
$("map").oncontextmenu = event => { event.preventDefault(); cancelTool(); };
// 首页按钮使用事件委托，避免入口内容被重绘或旧缓存部分加载时丢失绑定。
document.addEventListener("click", (event) => {
  const id=(event.target as Element)?.closest<HTMLElement>("[data-review]")?.dataset.review;
  const lv=id && levels.find(l=>l.关卡id===id);
  if(lv) return openReview(lv,app.level?"last":"best");
  if ((event.target as Element)?.closest("[data-practice]")) return startPractice(rules,$("practice") as HTMLDialogElement);
  const target = (event.target as Element | null)?.closest<HTMLElement>("[data-enter-mode]");
  const mode = target?.dataset.enterMode;
  if (mode === "自由" || mode === "挑战") enterMode(mode);
});
document.addEventListener("keydown", event => {
  if (document.querySelector("dialog[open]")) return;
  const playing = !$("app-shell").hidden && (app.mode==="自由" || !!app.level) && !document.querySelector(".modal:not([hidden])");
  if (playing && (event.ctrlKey || event.metaKey) && !(event.target as Element)?.closest("input,select,textarea,[contenteditable]")) {
    const k = event.key.toLowerCase();
    if (k==="z" || k==="y") { event.preventDefault(); historyStep(k==="z" && !event.shiftKey); return; }
  }
  if (event.key !== "Escape") return;
  if (playing) return cancelTool();
  if (comparing && !document.querySelector(".modal:not([hidden])")) { stopComparing(); render(); return; }
  const modal = document.querySelector<HTMLElement>(".modal:not([hidden])");
  modal?.querySelector<HTMLButtonElement>(".modal-close")?.click();
});
// 用实际六边形渲染器绘制一幅小型地图，首页不访问玩家存档。
function homeMap() {
  const demo = sandboxBoard();
  const tiles = new Map([...demo.tiles].filter(([id]) => {
    const { q, r } = parseKey(id);
    return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 2;
  }));
  for (const id of ["-2,0", "-2,2", "-1,2"]) tiles.set(id, { 地形:"TERRAIN_COAST" });
  for (const id of ["0,-2", "1,-2", "2,-2", "2,-1"]) tiles.set(id, { 地形:"TERRAIN_GRASS_MOUNTAIN" });
  for (const [id,d] of [["1,-1","CAMPUS"],["-1,0","HOLY_SITE"],["0,1","COMMERCIAL_HUB"]])
    tiles.set(id,{ 地形:"TERRAIN_PLAINS", 区域:"DISTRICT_"+d });
  return renderMap(rules, { ...demo, tiles, 城市: undefined, 河道: [] }, { terrainArt: false });
}
$("home-map").innerHTML = homeMap();
const home = document.getElementById("home");
if (home) home.onclick = leaveApp;
const homeSettings = document.getElementById("home-settings");
if (homeSettings) homeSettings.onclick = openSettings;
const homeProgression = document.getElementById("home-progression");
if (homeProgression) homeProgression.onclick = () => openProgression("政策卡");
const policiesButton = document.getElementById("policies");
if (policiesButton) policiesButton.onclick = () => openProgression("政策卡");
const religionButton = document.getElementById("religion");
if (religionButton) religionButton.onclick = () => openProgression("宗教");
const techTreeButton = document.getElementById("tech-tree");
if (techTreeButton) techTreeButton.onclick = () => openProgression("科技");
const civicTreeButton = document.getElementById("civic-tree");
if (civicTreeButton) civicTreeButton.onclick = () => openProgression("文化");
document.getElementById("settings")?.setAttribute("aria-label", "设置");
document.querySelectorAll<HTMLElement>("[data-build-version]").forEach(el => {
  el.textContent = `v${BUILD_INFO.version} · ${BUILD_INFO.revision} · ${BUILD_INFO.terrainArt ? "地形素材版" : "矢量地图版"}`;
});
// 分享仅编码生成器参数。打开时仍须确认，按选中的候选种子生成一次。
function openShare() {
  const hash=location.hash;
  const id=hash.startsWith("#level=") ? hash.slice(7) : "";
  if(id && levels.some(l=>l.关卡id===id && l.可开始)) {
    enterMode("挑战"); startLevel(id); return;
  }
  if (!hash.startsWith("#map=")) return;
  const config=readSeed(hash);
  const dialog=$("seed-dialog") as HTMLDialogElement;
  dialog.onclose=()=>history.replaceState(null,"",location.pathname+location.search);
  dialog.innerHTML='<h2>分享地图</h2><p id="seed-info"></p><form method="dialog"><button>返回首页</button></form>';
  dialog.showModal();
  if (!config) { $("seed-info").textContent="参数无效或地图版本不兼容。"; return; }
  $("seed-info").textContent=config.cityCount+" 城 · 种子 "+config.seed+"。载入将替换自由局面，保留你的文明与研究，可撤销。";
  dialog.insertAdjacentHTML("beforeend",'<button id="seed-load">载入分享地图</button>');
  $("seed-load").onclick=()=>{
    try {
      const result=generateSandboxMap(rules,config,{maxAttempts:1,context:app.board});
      const board=mergeGeneratedBoard(app.board,result.board);
      dialog.close();
      enterMode("自由");
      applyPlan({board,mapInitialBoard:board,mapConfigDraft:config,mapReport:result.report,
        selectedCity:board.城市?.[0]?.id??"A",randomSeed:config.seed});
    } catch { $("seed-info").textContent="无法重现地图，请检查链接或生成器版本。"; }
  };
}
openShare();
