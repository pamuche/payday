import { randomUUID } from "node:crypto";
import { access, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DocumentStore } from "@payday/db";

const gone = (e: unknown) => (e as { code?: string }).code === "ENOENT";

/** The document archive in a folder: <tenant>/<company>/<first two of the hash>/<sha256>, read-only files. */
export class FileDocumentStore implements DocumentStore {
  constructor(private readonly root: string) {}

  private path(key: string): string {
    if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f]{2}\/[0-9a-f]{64}$/.test(key)) throw new Error("invalid document key");
    return join(this.root, key);
  }

  /** Complete or not at all: written beside, flushed, then renamed. */
  async put(key: string, data: Uint8Array): Promise<void> {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const part = `${path}.${randomUUID()}.part`;
    try {
      const f = await open(part, "wx", 0o400);
      try {
        await f.writeFile(data);
        await f.sync();
      } finally {
        await f.close();
      }
      await rename(part, path);
    } catch (e) {
      await rm(part, { force: true });
      throw e;
    }
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    return readFile(this.path(key)).catch((e: unknown) => {
      if (gone(e)) return undefined;
      throw e;
    });
  }

  async has(key: string): Promise<boolean> {
    return access(this.path(key)).then(() => true, () => false);
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}
