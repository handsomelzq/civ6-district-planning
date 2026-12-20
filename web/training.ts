import { type Rules } from "../src/rules.ts";
import { type BoardState } from "../src/board.ts";
import { key, disc } from "../src/hex.ts";
import { planDistrict } from "../src/planning.ts";
import { evaluate, total } from "../src/evaluate.ts";
import { fmt, sub } from "../src/rational.ts";
import { renderMap } from "./render.ts";
import { sandboxBoard } from "./presets.ts";
import { heatGrades } from "./sites.ts";

// 练习盘不持有玩家存档引用，预览和放置共用正式选址结果。
export function practiceBoards(rules: Rules) {
  const base = sandboxBoard();
  const start: BoardState = { ...base, 城市:base.城市!.slice(0,1), 文明:"CIVILIZATION_GERMANY",
    tiles:new Map(disc(2).map(p=>[key(p),base.tiles.get(key(p))!])),
    已解锁科技:new Set(["TECH_WRITING","TECH_ASTROLOGY","TECH_POTTERY"]) };
  const ctx = {mode:"自由",selectedCityId:"A"} as const;
  const campus = planDistrict(rules,start,"DISTRICT_CAMPUS",ctx);
  const chosen = campus.options.get("1,0")!.board;
  const holy = planDistrict(rules,chosen,"DISTRICT_HOLY_SITE",ctx);
  const together = holy.options.get("1,-1")!.board;
  const policy = {...together, 已装配政策:new Set(["POLICY_NATURAL_PHILOSOPHY"])};
  return { campus, holy, boards:[start,chosen,together,policy] };
}

export function startPractice(rules: Rules, dialog: HTMLDialogElement) {
  const {campus,holy,boards} = practiceBoards(rules);
  const science = boards.map(b=>total(evaluate(rules,b),"科技"));
  const gain = (i:number) => "+"+fmt(sub(science[i],science[i-1]));
  const sites = ["0,1","1,0"];
  const values = campus.deltas("科技");
  let step = 0;
  const picks = new Set<string>();
  const draw = (note="") => {
    const i = Math.max(0,step-2);
    const choices = step === 1 || step === 2 ? sites : step === 3 ? ["1,-1"] : [];
    const preview = new Map(choices.map(id=>[id,step===3 ? holy.deltas("科技").get(id)! : values.get(id)!]));
    const map = renderMap(rules,boards[i],{ terrainArt:false, preview, grades:heatGrades(preview),sites:[...picks] });
    const instructions = [
      "先选择学院。观察山脉与城市中心的位置。",
      "点亮两块候选地。两格都临近市中心，只有一格紧邻两座山。",
      "比较两格的科技增量，选收益更高的那一格建学院。",
      "学院带来科技 "+gain(1)+"。在高亮格修建圣地，观察学院的变化。",
      "多一个相邻区域，学院科技 "+gain(2)+"。试试让学院的相邻加成翻倍。",
      "自然哲学带来科技 "+gain(3)+"。翻倍的是学院的相邻收益，宫殿科技保持不变。"
    ];
    const actions = ["选择学院","","","建造圣地","装配自然哲学","完成练习"];
    const buttons = choices.map(id=>'<button data-pick="'+id+'">'+
      (step===3 ? "建造圣地" : (step===2 ? "建在 " : "")+
      (picks.has(id) ? "AB"[[...picks].indexOf(id)]+" · " : "")+"科技 +"+fmt(values.get(id)!))+'</button>');
    dialog.innerHTML = '<div class="lesson-map">'+map+'</div><section><small>选址练习　'+(step+1)+' / 6</small>'+
      '<h2>科技 '+fmt(science[i])+'</h2><p>'+instructions[step]+'</p>'+
      '<div class="lesson-actions">'+(buttons.join("") || '<button data-next>'+actions[step]+'</button>')+'</div>'+
      '<p role="status">'+note+'</p><button data-exit>'+(step===5?"再练一次":"跳过练习")+'</button></section>';
    dialog.querySelector<HTMLButtonElement>("button")?.focus();
  };
  dialog.onclick = e => {
    const el = e.target as Element;
    if (el.closest("[data-exit]")) {
      if (step!==5) return dialog.close();
      picks.clear(); step=0; draw(); return;
    }
    const id = el.closest<HTMLElement>("[data-pick]")?.dataset.pick ?? el.closest("g.hex")?.getAttribute("data-xy");
    if (step===1 || step===2) {
      if (!id || !sites.includes(id)) return;
      if (step===1) {
        picks.add(id);
        if (picks.size<2) return draw("已标为 A，再点另一格。");
      } else {
        if (id!=="1,0") return draw("这里仅有市中心加成，看看山脚下那一格。");
        picks.clear();
      }
    } else if (step===3) {
      if (id!=="1,-1") return;
    } else if (!el.closest("[data-next]")) return;
    if (step===5) return dialog.close();
    step++; draw();
  };
  draw();
  dialog.showModal();
}
