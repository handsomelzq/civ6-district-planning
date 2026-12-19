import { type Tile } from "../src/board.ts";

// 公开构建的矢量地形。路径以格心为原点，地表纹理由坐标决定。
export function landDetail(t: Tile, x: number, y: number): string {
  const h = Math.abs(Math.round(x * 11 + y * 17)) % 3;
  const shadow = '<ellipse rx="21" ry="6" cy="10" fill="#0a211b" opacity=".27"/>';
  let shapes = "";
  if (t.湖泊 || t.地形 === "TERRAIN_COAST" || t.地形 === "TERRAIN_OCEAN") {
    shapes = `<path d="M-18 -6 q5 -3 10 0t10 0t10 0 M-8 3q5 -3 10 0t10 0t9 0 M-16 12q5 -3 10 0t10 0" stroke="#b1e5ed" stroke-width="1.3" opacity=".38" fill="none" transform="translate(0 ${h*3-3})"/>`;
  } else if (t.地形.endsWith("_MOUNTAIN")) {
    shapes = shadow + '<path fill="#536166" d="M-25 11L-13 -10L-9 -6L-3 -21L5 -7L10 -12L24 12L4 18Z"/><path fill="#aab3ad" d="M-25 11L-13 -10L-15 3L-8 -4L-3 -21L-1 -4L-8 6L-7 1L-15 10ZM2 9L10 -12L12 2L8 -1Z"/><path fill="#34454d" d="M-3 -21L7 -2L4 -4L10 14L-1 7L1 6Z"/><path fill="#fff9dc" d="M-11 -3L-3 -21L5 -6L0 -9L-2 -6L-4 -11ZM5 -4L10 -12L15 -4L10 -7Z"/>';
  } else if (t.地形.endsWith("_HILLS") || t.地形 === "TERRAIN_DESERT") {
    shapes = '<path fill="#263627" opacity=".52" d="M-23 7Q-8 -22 6 -5Q17 -12 23 9Q3 17 -23 7"/><path fill="#efd481" opacity=".6" d="M-23 7Q-7 -23 5 -5Q-4 -10 -7 0ZM-7 10Q12 -19 22 6Q13 -3 9 4Z"/>';
  } else {
    shapes = `<g transform="translate(${h*5-6},${h*4-4})" fill="none" stroke="#efe4a3" opacity=".4" stroke-linecap="round"><path d="M-9 -5l-2 -3m3 3v-5m1 5l2 -3M5 8l-1 -3m3 3l1 -5m1 5l2 -3M-16 5h5M3 -9h7"/></g>`;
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
