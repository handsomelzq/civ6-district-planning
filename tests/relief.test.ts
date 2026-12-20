import {test} from "node:test";
import assert from "node:assert/strict";
import {board,R} from "./helpers.ts";
import {renderMap} from "../web/render.ts";
import {landDetail} from "../web/land.ts";
import {skyline} from "../web/relief.ts";

test("同格纹理可复现，丘陵、沙漠、平原、草原与山峰轮廓各异",()=>{
  const art = ["GRASS","PLAINS","DESERT","GRASS_HILLS","GRASS_MOUNTAIN"].map(k=>landDetail({地形:"TERRAIN_"+k},0,0));
  assert.equal(new Set(art).size,5);
  assert.equal(art[0],landDetail({地形:"TERRAIN_GRASS"},0,0));
});
test("水陆边界两侧分别绘制岸线，水面之间不画沙岸，河岸水线共享节点",()=>{
  const b = board({"0,0":{河流边:true},"1,0":{地形:"TERRAIN_COAST",河流边:true},"2,0":{地形:"TERRAIN_OCEAN"}});
  const svg = renderMap(R,b,{terrainArt:false});
  assert.equal(svg.match(/class="strand"/g)?.length,2);
  const lines = [...svg.matchAll(/polyline points="([^"]+)" class="river-/g)].map(m=>m[1]);
  assert.equal(lines.length,3);
  assert.equal(new Set(lines).size,1);
});
test("建筑和相邻建设改变聚落轮廓，特殊区域保留标识",()=>{
  const center="DISTRICT_CITY_CENTER", campus="DISTRICT_CAMPUS";
  assert.notEqual(skyline(center,center,1,0),skyline(center,center,1,2));
  assert.notEqual(skyline(campus,campus,1,0),skyline(campus,campus,0,0));
  assert.notEqual(skyline(campus,campus,0,0),skyline("DISTRICT_SEOWON",campus,0,0));
});
