import { readAllData } from "../src/fs.js";
import { loadBundleOrThrow, type DataBundle } from "../src/bundle.js";
import type { ChartFiles } from "../src/chart.js";

export const files = readAllData();
export const bundle: DataBundle = loadBundleOrThrow(files);

/** The files of one bundled chart folder. */
export function chartFiles(dir: string): ChartFiles {
  const out: ChartFiles = {};
  for (const [p, t] of Object.entries(files))
    if (p.startsWith(`charts/${dir}/`))
      out[p.slice(`charts/${dir}/`.length)] = t;
  return out;
}

/** SKR04 is installed locally (kontenrahmen/, git-ignored); tests that need it skip without it. */
export const hasSkr04 = bundle.charts.has("skr04-2027");

export const ctx = { taxSets: bundle.taxSets, layouts: bundle.layouts };
/** Every installed SKR04 year, e.g. skr04-2026 and skr04-2027. */
export const skr04Ids = [...bundle.charts.keys()].filter((id) => id.startsWith("skr04-")).sort();
