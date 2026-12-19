import { type Rat, cmp, isZero, sub, ZERO, fmt, toNumber } from "../src/rational.ts";
import { type planDistrict } from "../src/planning.ts";

type Plan = ReturnType<typeof planDistrict>;
export const siteColors = { loss: "#e87869", flat: "#566778", low: "#3c9998", high: "#55d6ae", best: "#ffc85b" };
export type Grade = keyof typeof siteColors;

/** 只按当前视图的合法落点归一化。负数不会成为金色，正数并列最高全部标记。 */
export function heatGrades(values: ReadonlyMap<string, Rat>) {
  let best = ZERO;
  for (const v of values.values()) if (cmp(v, best) > 0) best = v;
  const grades = new Map<string, Grade>();
  for (const [id, v] of values) {
    grades.set(id, v.n < 0 ? "loss" : isZero(v) ? "flat" : cmp(v, best) === 0 ? "best" :
      toNumber(v) * 2 >= toNumber(best) ? "high" : "low");
  }
  return grades;
}

export function toggleSite(plan: Plan, ids: readonly string[], id: string): readonly string[] {
  if (!plan.options.has(id)) return ids;
  if (ids.includes(id)) return ids.filter(key => key !== id);
  return [...ids.slice(0, 1), id];
}

/** 同一基准局面下的两个互斥选址。差值方向始终为 B 减 A。 */
export function siteComparison(plan: Plan, ids: readonly string[], focus: string, goals: readonly string[]) {
  const sites = ids.map(id => ({ id, effects: plan.explain(id)! })).filter(s => s.effects);
  const yields = new Set([focus, ...goals]);
  for (const site of sites) for (const [y, v] of site.effects.delta) if (!isZero(v)) yields.add(y);
  const rows = [...yields].map(y => {
    const values = sites.map(site => site.effects.delta.get(y) ?? ZERO);
    return { y, values, diff: values.length === 2 ? sub(values[1], values[0]) : undefined };
  });
  return { sites, rows };
}

const signed = (v?: Rat) => v ? (v.n > 0 ? "+" : "") + fmt(v) : "—";
export function sitePanel(plan: Plan, ids: readonly string[], focus: string, goals: readonly string[],
  details: (change: NonNullable<ReturnType<Plan["explain"]>>, id: string) => string) {
  const { sites, rows } = siteComparison(plan, ids, focus, goals);
  const slots = ["A","B"].map((letter, i) => {
    const site = sites[i];
    return site ? `<button data-site-build="${site.id}">建在 ${letter}<small>(${site.id})</small></button>`
      : `<span>待选 ${letter}</span>`;
  }).join("");
  const table = rows.map(({ y, values, diff }) =>
    `<tr><th>${y}</th><td>${signed(values[0])}</td><td>${signed(values[1])}</td><td class="${!diff || !diff.n ? "" : diff.n > 0 ? "gain" : "loss"}">${signed(diff)}</td></tr>`).join("");
  return `<div class="site-title"><b>候选对比</b><button id="clear-sites" ${sites.length ? "" : "disabled"}>清空</button></div>
    <p>${sites.length === 2 ? "再选一格替换 B，点击标记取消。" : "点击地图选择 " + (sites.length ? "B" : "A、B") + "，标记不消耗配额。"}</p>
    <div class="site-slots">${slots}</div>
    ${sites.length ? `<table><thead><tr><th>净增量</th><th>A</th><th>B</th><th>B−A</th></tr></thead><tbody>${table}</tbody></table>` : ""}
    ${sites.map((s,i) => `<details><summary>${i ? "B" : "A"} · 收益来源</summary>${details(s.effects,s.id) || "无贡献变化"}</details>`).join("")}`;
}
