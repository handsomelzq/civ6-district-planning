import { parseKey, type Axial } from "../src/hex.ts";

/** 只绑定固定容器。SVG 重绘不重复注册事件，格内图片、文字切换不重复触发预览。 */
export function bindMapView(map: HTMLElement, onPick: (p: Axial) => void,
  onHover: (p?: Axial) => void) {
  const cell = (target: EventTarget | null) => target instanceof Element
    ? target.closest<SVGGElement>("g.hex[data-xy]")?.dataset.xy : undefined;
  map.addEventListener("click", event => {
    const id = cell(event.target);
    if (id) onPick(parseKey(id));
  });
  map.addEventListener("pointerover", event => {
    const id = cell(event.target);
    if (id !== cell(event.relatedTarget)) onHover(id ? parseKey(id) : undefined);
  });
  map.addEventListener("pointerleave", () => onHover());
  const minus = document.getElementById("zoom-out") as HTMLButtonElement;
  const plus = document.getElementById("zoom-in") as HTMLButtonElement;
  const fit = document.getElementById("zoom-fit") as HTMLButtonElement;
  let zoom = 1;
  const set = (value: number) => {
    const x = (map.scrollLeft + map.clientWidth / 2) / zoom;
    const y = (map.scrollTop + map.clientHeight / 2) / zoom;
    zoom = Math.min(3, Math.max(1, value));
    map.style.setProperty("--zoom", zoom * 100 + "%");
    map.scrollLeft = x * zoom - map.clientWidth / 2;
    map.scrollTop = y * zoom - map.clientHeight / 2;
    minus.disabled = zoom === 1;
    plus.disabled = zoom === 3;
    fit.textContent = zoom === 1 ? "全图" : zoom * 100 + "%";
  };
  minus.onclick = () => set(zoom - 0.25);
  plus.onclick = () => set(zoom + 0.25);
  fit.onclick = () => set(1);
  set(1);
  return { reset: () => set(1) };
}
