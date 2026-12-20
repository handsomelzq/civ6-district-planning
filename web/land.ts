import { type Tile } from "../src/board.ts";

// 公开构建的矢量地形。路径以格心为原点，地表纹理由坐标决定。
export function landDetail(t: Tile, x: number, y: number): string {
  const seed = Math.abs(Math.round(x * 11 + y * 17));
  const h = seed % 3;
  const shadow = '<ellipse rx="21" ry="6" cy="10" fill="#0a211b" opacity=".27"/>';
  let shapes = "";
  if (t.湖泊 || t.地形 === "TERRAIN_COAST" || t.地形 === "TERRAIN_OCEAN") {
    shapes = `<g transform="translate(0 ${h*3-3})" fill="none" stroke-linecap="round">
      <path stroke="#66c7c8" stroke-width="4" opacity=".13" d="M-18 -5Q-10 -12 0 -7T19 -8M-19 10Q-6 3 6 9T19 8"/>
      <path stroke="#aee9e2" stroke-width="1.1" opacity=".7" d="M-16 -7q5 -3 9 0l5 1m8 9q5 2 10 -1M-11 9q5 -2 10 0M-6 1h3"/></g>`;
  } else if (t.地形.endsWith("_MOUNTAIN")) {
    shapes = shadow + '<path fill="#536166" d="M-25 11L-13 -10L-9 -6L-3 -21L5 -7L10 -12L24 12L4 18Z"/><path fill="#aab3ad" d="M-25 11L-13 -10L-15 3L-8 -4L-3 -21L-1 -4L-8 6L-7 1L-15 10ZM2 9L10 -12L12 2L8 -1Z"/><path fill="#34454d" d="M-3 -21L7 -2L4 -4L10 14L-1 7L1 6Z"/><path fill="#fff9dc" d="M-11 -3L-3 -21L5 -6L0 -9L-2 -6L-4 -11ZM5 -4L10 -12L15 -4L10 -7Z"/>';
    shapes += '<path fill="none" stroke="#ebd5a6" stroke-width=".9" d="M-19 7l5 -6M-9 10l4 -7M4 12l3 -7M10 12l3 -5"/>';
  } else if (t.地形.endsWith("_HILLS")) {
    shapes = shadow + '<path fill="#354737" opacity=".85" d="M-24 6Q-10 -26 6 -6Q18 -12 24 9L4 15Z"/><path fill="#e3d387" d="M-24 6Q-8 -23 6 -6Q-5 -12 -12 3ZM-9 12Q11 -20 22 6Q10 -7 6 5Z"/><path d="M-18 9Q-5 2 0 3M0 14Q10 5 17 9" stroke="#e4ddb1" fill="none" opacity=".7"/>';
  } else if (t.地形 === "TERRAIN_DESERT") {
    shapes = '<path fill="#9c6238" d="M-21 2Q-10 -12 7 -8L-6 0ZM-8 13Q9 -5 23 3L8 7Z"/><path stroke="#ffdd92" stroke-width="2" d="M-21 2Q-10 -12 7 -8M-8 13Q9 -5 23 3" fill="none"/>';
  } else {
    const plains = t.地形==="TERRAIN_PLAINS";
    const grass = t.地形==="TERRAIN_GRASS";
    const tufts = Array.from({length:plains?8:5},(_,i)=>{
      const xx = ((seed*7+i*13)%33)-16, yy = ((seed*3+i*19)%29)-14;
      return "M"+xx+" "+yy+(grass?"l-2 -3m3 3l1 -4m0 4l2 -2":plains?"l-1 -5m3 4v-5m2 5l2 -4":"l5 -1");
    }).join("");
    shapes = `<g class="brush-grain" transform="rotate(${h*60})"><path fill="#ffe4a1" opacity=".19" d="M-24 -10L-9 -21L10 -16L22 -4L9 -9L-12 -4Z"/>
      <path fill="#1e452e" opacity=".16" d="M-23 10Q1 -3 25 6L7 19L-7 11Z"/></g>
      <path opacity=".75" fill="none" stroke="${plains?"#ffda77":grass?"#c6df82":"#f5f4e2"}" stroke-width="1.2" stroke-linecap="round" d="${tufts}"/>`;
  }
  if (t.地貌 === "FEATURE_FOREST" || t.地貌 === "FEATURE_JUNGLE") {
    const pine = t.地貌 === "FEATURE_FOREST";
    shapes += shadow + [[-10,-3],[4,-6],[12,3],[-3,5]].map(([a,b]) =>
      `<g transform="translate(${a} ${b})"><path stroke="#3f3721" stroke-width="2.7" d="M0 3V11"/>${pine
        ? '<path fill="#174232" d="M0 -15L-7 -3H-4L-9 6H9L4 -3H7Z"/><path fill="#589461" d="M0 -14L-7 -3H-4L-9 6H0Z"/>'
        : '<circle r="8.5" cy="-3" fill="#155238"/><circle r="6.5" cy="-6" cx="-2" fill="#7bb842"/><circle r="3" cy="-9" cx="-3" fill="#b4ce52"/>'}</g>`).join("");
  }
  return `<g class="land-art" transform="translate(${x.toFixed(1)} ${y})">${shapes}</g>`;
}
