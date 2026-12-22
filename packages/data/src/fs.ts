// Node-only helpers to read data folders from disk. Everything else in this package is pure.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DataFiles } from "./bundle.js";

const DATA_EXTENSIONS = /\.(ya?ml|csv)$/;

/** The data folder shipped with PayDay (packages/data). */
export const BUNDLED_DATA_DIR = fileURLToPath(new URL("..", import.meta.url));

/** Locally installed charts (git-ignored, e.g. SKR04 with DATEV names): <repo>/kontenrahmen. */
export const LOCAL_CHARTS_DIR = fileURLToPath(
  new URL("../../../kontenrahmen", import.meta.url),
);

/** Read every .yaml/.csv file below `root` (except code folders) into a path → text map. */
export function readDataDir(
  root: string,
  skip: readonly string[] = ["scripts", "src", "test", "node_modules"],
): DataFiles {
  const out: DataFiles = {};
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      const rel = relative(root, p).split(sep).join("/");
      if (e.isDirectory()) {
        if (!skip.includes(rel)) walk(p);
      } else if (DATA_EXTENSIONS.test(e.name))
        out[rel] = readFileSync(p, "utf8");
    }
  };
  walk(root);
  return out;
}

/** Read chart folders from `dir` as charts/<folder>/<file>. A missing folder gives nothing. */
export function readChartsDir(dir: string): DataFiles {
  if (!existsSync(dir)) return {};
  const out: DataFiles = {};
  for (const [p, text] of Object.entries(readDataDir(dir, [])))
    if (p.includes("/")) out[`charts/${p}`] = text;
  return out;
}

/** The bundled data plus the locally installed charts. A local chart may not replace a bundled one. */
export function readAllData(
  bundledDir = BUNDLED_DATA_DIR,
  chartsDir = LOCAL_CHARTS_DIR,
): DataFiles {
  const bundled = readDataDir(bundledDir);
  const local = readChartsDir(chartsDir);
  for (const p of Object.keys(local))
    if (p in bundled)
      throw new Error(`${p} exists both in ${bundledDir} and in ${chartsDir}`);
  return { ...bundled, ...local };
}
