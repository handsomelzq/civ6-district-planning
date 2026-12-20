import { type Tile } from "../src/board.ts";
import { neighbors, key, type Axial } from "../src/hex.ts";
import { isWaterTile } from "../src/river.ts";

// 所有笔触限制在本格内。同一坐标始终使用同一组色块，缩放和撤销不重新抽样。
export function shoreline(tile:Tile, p:Axial, tiles:ReadonlyMap<string,Tile>) {
  const water = isWaterTile(tile);
  return neighbors(p).map((n,i)=>{
    const next = tiles.get(key(n));
    if (!next || water===isWaterTile(next)) return "";
    return '<g class="strand" transform="rotate('+(-60*i)+')">'+(water ?
      '<path fill="#53beb8" opacity=".48" d="M26 -15V15L21 18Q14 10 19 0T19 -19Z"/><path d="M22 -17Q25 -10 22 0T22 17" stroke="#e2ffdb" opacity=".8" stroke-width="1" fill="none"/>' :
      '<path fill="#efce83" d="M26 -15V15L23 16Q20 12 23 5T22 -17Z"/>')+'</g>';
  }).join("");
}

const block = (x:number,y:number,h:number,w:number,color:string) =>
  `<g transform="translate(${x} ${y})"><path fill="#6d5944" d="M-${w} 0V-${h}H${w}V0L0 3Z"/>
   <path fill="#f7e5bc" d="M-${w} 0V-${h}L0 ${3-h}V3Z"/>
   <path fill="${color}" d="M-${w} -${h}L0 ${-h-4}L${w} -${h}L0 ${3-h}Z"/>
   <path fill="none" stroke="#4b4940" stroke-width="1.2" d="M-2 1v-3M-4 0v-3"/></g>`;

// 城镇轮廓由区种、建筑数和市中心周围的建设密度共同决定。
export function skyline(did:string,base:string,count:number,density:number) {
  const center = base==="DISTRICT_CITY_CENTER";
  const colors: Record<string,string> = { CAMPUS:"#339fc6",HOLY_SITE:"#fcda87",COMMERCIAL_HUB:"#df9933",
    INDUSTRIAL_ZONE:"#cd613e",THEATER:"#a873cc",GOVERNMENT:"#bd536e",HARBOR:"#4ab2a1",ENCAMPMENT:"#c04d40" };
  const roof = colors[base.slice(9)] ?? "#5f82be";
  const factory = base==="DISTRICT_INDUSTRIAL_ZONE", shrine = base==="DISTRICT_HOLY_SITE";
  const extra = Math.min(4,count+(center?density:0));
  const accents = [[-13,2],[10,-3],[0,11],[14,6]].slice(0,extra)
    .map(([x,y])=>block(x,y,5,4,roof)).join("");
  const landmark = factory ?
    '<path fill="#873c29" d="M-8 2l1 -17h4L-2 2ZM0 4l1 -16h4L6 4Z"/><path stroke="#ffdea2" stroke-width="2" d="M-8 -13h6M0 -10h6"/>' :
    shrine || center ? '<path fill="#ffedbd" d="M-5 -3v-9H5v9Z"/><path fill="'+roof+'" d="M-7 -10L0 -21L7 -10Z"/><path stroke="#584536" stroke-width="2" d="M0 -9v4"/>' :
    base==="DISTRICT_CAMPUS" ? '<path fill="#72cae5" d="M-7 -7a7 7 0 0 1 14 0Z"/><path stroke="#ffefcf" stroke-width="2" d="M0 -13l6 -5"/>' :
    base==="DISTRICT_AQUEDUCT" ? '<path stroke="#ffdfaa" fill="none" stroke-width="3" d="M-17 4V-8H15V4M-9 -8V6M0 -8V8M8 -8V6"/>' : "";
  return `<g class="skyline" data-growth="${extra}"><ellipse cy="7" rx="22" ry="9" fill="#18272d" opacity=".55"/>
    <path d="M-21 4L0 -8L21 4L0 15Z" fill="#d1b883" stroke="#695e42" stroke-width="2"/>
    ${block(1,4,11,9,roof)}${landmark}${block(-9,7,6,5,roof)}${block(9,6,7,6,roof)}${accents}
    ${did!==base?'<path fill="#fff3a1" d="M-13 -19l2 4 4 1-4 2-2 4-2-4-4-2 4-1Z"/>':""}</g>`;
}
