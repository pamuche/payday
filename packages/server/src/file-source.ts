import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import type { FileSource, SourceFile } from "@payday/db";

const MAX_FILES = 50_000;
const MAX_DEPTH = 30;
/** Hidden files, and what programs leave while they are still writing. */
const IGNORED = /^[.~]|\.(part|partial|tmp|crdownload|download)$|^(thumbs\.db|desktop\.ini)$/i;
const GONE = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP", "EIO", "ESTALE", "EHOSTDOWN"]);
const orGone = <T>(p: Promise<T>): Promise<T | undefined> =>
  p.catch((e: unknown) => {
    if (GONE.has(String((e as { code?: string }).code))) return undefined;
    throw e;
  });

/**
 * The folders below one root the server may read (PAYDAY_FILES_DIR). Nothing outside is reachable: no
 * "..", and symbolic links are never followed. Nothing is ever written.
 */
export class FolderSource implements FileSource {
  constructor(private readonly root: string) {}

  /** The real path, or undefined when it isn't there or leads out of the root. */
  private async resolve(path: string): Promise<string | undefined> {
    const parts = path === "" ? [] : path.split("/");
    if (path.includes("\0") || path.includes("\\") || parts.some((p) => p === "" || p === "." || p === "..")) throw new RangeError("invalid path");
    const root = await orGone(realpath(this.root));
    if (root === undefined) return undefined;
    const wanted = parts.length ? join(root, ...parts) : root;
    const real = await orGone(realpath(wanted));
    return real === wanted && (real === root || real.startsWith(root.endsWith(sep) ? root : root + sep)) ? real : undefined;
  }

  private async file(full: string, path: string): Promise<SourceFile | undefined> {
    const s = await orGone(lstat(full));
    return s?.isFile() ? { path, size: s.size, mtime: s.mtime.toISOString() } : undefined;
  }

  async list(path: string): Promise<{ folders: string[]; files: SourceFile[] } | undefined> {
    const dir = await this.resolve(path);
    const entries = dir && (await orGone(readdir(dir, { withFileTypes: true })));
    if (!entries) return undefined;
    const folders: string[] = [];
    const files: SourceFile[] = [];
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }))) {
      if (IGNORED.test(e.name) || e.name.includes("\\")) continue;
      const p = path === "" ? e.name : `${path}/${e.name}`;
      if (e.isDirectory()) folders.push(p);
      else if (e.isFile()) {
        const f = await this.file(join(dir, e.name), p);
        if (f) files.push(f);
      }
    }
    return { folders, files };
  }

  async walk(path: string): Promise<SourceFile[] | undefined> {
    const first = await this.list(path);
    if (!first) return undefined;
    const out: SourceFile[] = [];
    const visit = async (l: { folders: string[]; files: SourceFile[] }, depth: number): Promise<void> => {
      out.push(...l.files);
      if (depth >= MAX_DEPTH) return;
      for (const f of l.folders) {
        if (out.length >= MAX_FILES) return;
        const next = await this.list(f);
        if (next) await visit(next, depth + 1);
      }
    };
    await visit(first, 0);
    return out;
  }

  async stat(path: string): Promise<SourceFile | undefined> {
    const full = await this.resolve(path);
    return full === undefined ? undefined : this.file(full, path);
  }

  async read(path: string): Promise<Uint8Array | undefined> {
    const full = await this.resolve(path);
    return full && (await this.file(full, path)) ? orGone(readFile(full)) : undefined;
  }
}
