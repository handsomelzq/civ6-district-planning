import { MAP_GENERATOR_VERSION, normalizeMapConfig, type MapGeneratorConfig } from "../src/map_config.ts";
import { type MapGenerationReport } from "../src/map_report.ts";

export function seedHash(report: MapGenerationReport) {
  const c=report.config;
  return "#map="+[report.version,c.cityCount,c.ocean,c.relief,c.desert,c.rivers,c.resources,c.polar,
    report.metadata.candidateSeed].join(".");
}

export function readSeed(hash:string) {
  if (!hash.startsWith("#map=") || hash.length>120) return;
  const parts=hash.slice(5).split(".");
  const [version,n,ocean,relief,desert,rivers,resources,polar,s]=parts;
  if (parts.length!==9 || version!==MAP_GENERATOR_VERSION || !/^[234]$/.test(n)
      || !/^\d{1,10}$/.test(s) || Number(s)>0xffffffff) return;
  try {
    return normalizeMapConfig({preset:"custom",cityCount:Number(n),ocean,relief,desert,rivers,
      resources,polar,seed:Number(s)} as MapGeneratorConfig);
  } catch {return;}
}
