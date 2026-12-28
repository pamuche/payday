import { createHash } from "node:crypto";
import { BankFileError } from "@payday/bank";
import { DOCUMENT_MAX_BYTES, sniffDocument, type ConfigCatalog } from "@payday/core";
import type { BankProfile, Chart } from "@payday/data";
import { BankImportService } from "./bank-import.js";
import { clean, str } from "./bank-row.js";
import type { Db, TenantContext } from "./db.js";
import { DocumentError, DocumentService, type DocumentStore, type FileSource, type SourceFile } from "./documents.js";
import { LedgerError, LedgerService } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// Watched folders (PLAN F5, D6): every new file in them becomes a document (linked or copied into the
// archive) or, for bank statements, an import. Each file is handled once. The folders are only read.

export const FOLDER_ACTIONS = ["link", "copy", "bank"] as const;
export type FolderAction = (typeof FOLDER_ACTIONS)[number];

interface FileIssue {
  code: string;
  message: string;
  params?: Record<string, string>;
}
export interface WatchedFolder {
  id: string;
  path: string;
  action: FolderAction;
  active: boolean;
  /** Why the folder itself couldn't be read. */
  problem?: string;
  checkedAt?: string;
  version: number;
  counts: { done: number; waiting: number; failed: number };
  /** Files that couldn't be taken over. */
  failed: { id: string; path: string; issue: FileIssue }[];
}
export interface ScanResult {
  documents: number;
  imports: number;
  failed: number;
}
export interface FolderServices {
  catalog: ConfigCatalog;
  store: DocumentStore;
  source: FileSource | undefined;
  banks: ReadonlyMap<string, BankProfile>;
  charts: ReadonlyMap<string, Chart>;
}

/** A file is taken when it has not been written to for this long, or didn't change between two checks. */
const SETTLED_MS = 10_000;

type Row = Record<string, unknown>;
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
/** One check per company at a time; a second request waits for the running one. */
const running = new Map<string, Promise<ScanResult>>();

/** Companies with something to check, over all tenants. For the server's timer only, never for a request. */
export async function companiesToScan(db: Db): Promise<{ tenantId: string; companyId: string }[]> {
  const rows = await db.all<Row>("SELECT tenant_id, company_id FROM watched_folder WHERE active = 1 UNION SELECT tenant_id, company_id FROM document WHERE source_path IS NOT NULL");
  return rows.map((r) => ({ tenantId: String(r.tenant_id), companyId: String(r.company_id) }));
}

export class FolderService {
  private readonly repo: TenantRepo;
  private readonly ledger: LedgerService;
  private readonly documents: DocumentService;
  private readonly imports: BankImportService;

  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    private readonly s: FolderServices,
    private readonly env: Env = systemEnv,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
    this.ledger = new LedgerService(db, ctx, s.catalog, env);
    this.documents = new DocumentService(db, ctx, s.catalog, s.store, s.source, env);
    this.imports = new BankImportService(db, ctx, s.catalog, s.banks, s.charts, env);
  }

  private get source(): FileSource {
    if (!this.s.source) throw new DocumentError("folder_none", "no folder is shared with PayDay (PAYDAY_FILES_DIR)");
    return this.s.source;
  }

  private tx<T>(companyId: string, fn: (db: Db) => Promise<T>): Promise<T> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all("SELECT id FROM company WHERE id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      if (own.length !== 1) throw new LedgerError("company not accessible");
      return fn(db);
    }, this.ctx);
  }

  /** One level of the shared folder. `total`: files in it and below, as a watched folder would take them. */
  async browse(companyId: string, path: string): Promise<{ path: string; folders: string[]; files: SourceFile[]; total: number }> {
    await this.tx(companyId, async () => undefined); // access check
    const here = await this.source.list(path);
    if (!here) throw new DocumentError("folder_missing", `the folder ${path} can't be read`, { path });
    return { path, ...here, total: path === "" ? 0 : ((await this.source.walk(path)) ?? []).length };
  }

  list(companyId: string): Promise<WatchedFolder[]> {
    return this.tx(companyId, async (db) => {
      const p = [companyId, this.ctx.tenantId];
      const counts = await db.all<Row>("SELECT folder_id, state, count(*) AS n FROM folder_file WHERE company_id = ? AND tenant_id = ? GROUP BY folder_id, state", p);
      const failed = await db.all<Row>("SELECT id, folder_id, path, issue FROM folder_file WHERE company_id = ? AND tenant_id = ? AND state = 'failed' ORDER BY path", p);
      return (await db.all<Row>("SELECT * FROM watched_folder WHERE company_id = ? AND tenant_id = ? ORDER BY path", p)).map((r) => {
        const n = (state: string) => Number(counts.find((c) => c.folder_id === r.id && c.state === state)?.n ?? 0);
        return clean<WatchedFolder>({
          id: String(r.id), path: String(r.path), action: r.action as FolderAction, active: Number(r.active) === 1, problem: str(r.problem), checkedAt: str(r.checked_at), version: Number(r.version),
          counts: { done: n("done"), waiting: n("waiting"), failed: n("failed") },
          failed: failed.filter((f) => f.folder_id === r.id).map((f) => ({ id: String(f.id), path: String(f.path), issue: JSON.parse(String(f.issue)) as FileIssue })),
        });
      });
    });
  }

  async create(companyId: string, path: string, action: FolderAction): Promise<string> {
    if (path === "" || !(await this.source.list(path))) throw new DocumentError("folder_missing", `the folder ${path} can't be read`, { path });
    return this.tx(companyId, async (db) => {
      const taken = await db.all("SELECT id FROM watched_folder WHERE company_id = ? AND path = ?", [companyId, path]);
      if (taken.length > 0) throw new DocumentError("folder_exists", `the folder ${path} is watched already`, { path });
      const id = newId(this.env);
      const now = this.env.now().toISOString();
      await db.run("INSERT INTO watched_folder (id, tenant_id, company_id, path, action, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, this.ctx.tenantId, companyId, path, action, now, now, this.ctx.deviceId]);
      await this.repo.logChange(db, companyId, "watched_folder", id, 1, "insert");
      await this.repo.appendAuditIn(db, { companyId, action: "add_folder", entity: "watched_folder", entityId: id, data: { path, action } });
      return id;
    });
  }

  /** Pauses or resumes a folder. */
  setActive(companyId: string, id: string, active: boolean): Promise<void> {
    return this.tx(companyId, async (db) => {
      const [r] = await db.all<Row>("UPDATE watched_folder SET active = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? AND company_id = ? AND tenant_id = ? RETURNING version", [
        active ? 1 : 0, this.env.now().toISOString(), this.ctx.deviceId, id, companyId, this.ctx.tenantId,
      ]);
      if (!r) throw new LedgerError("folder not found");
      await this.repo.logChange(db, companyId, "watched_folder", id, Number(r.version), "update");
      await this.repo.appendAuditIn(db, { companyId, action: active ? "resume_folder" : "pause_folder", entity: "watched_folder", entityId: id, data: {} });
    });
  }

  /** Stops watching. Documents, imports and the files themselves stay. */
  delete(companyId: string, id: string): Promise<void> {
    return this.tx(companyId, async (db) => {
      const [r] = await db.all<Row>("SELECT path, version FROM watched_folder WHERE id = ? AND company_id = ? AND tenant_id = ?", [id, companyId, this.ctx.tenantId]);
      if (!r) throw new LedgerError("folder not found");
      await db.run("DELETE FROM folder_file WHERE folder_id = ?", [id]);
      await db.run("DELETE FROM watched_folder WHERE id = ?", [id]);
      await this.repo.logChange(db, companyId, "watched_folder", id, Number(r.version) + 1, "delete");
      await this.repo.appendAuditIn(db, { companyId, action: "delete_folder", entity: "watched_folder", entityId: id, data: { path: String(r.path) } });
    });
  }

  /** Lets the next check try the refused files of a folder again. */
  retry(companyId: string, id: string): Promise<void> {
    return this.tx(companyId, async (db) => {
      await db.run("UPDATE folder_file SET state = 'waiting', issue = NULL, updated_at = ?, version = version + 1 WHERE folder_id = ? AND company_id = ? AND tenant_id = ? AND state = 'failed'", [this.env.now().toISOString(), id, companyId, this.ctx.tenantId]);
    });
  }

  /** Checks linked files and takes over new files. `onError`: unexpected errors; the file is tried again next time. */
  scan(companyId: string, onError: (e: unknown) => void = () => undefined): Promise<ScanResult> {
    const key = `${this.ctx.tenantId}/${companyId}`;
    const now = running.get(key);
    if (now) return now.catch(() => undefined).then(() => this.scan(companyId, onError));
    const p = this.run(companyId, onError).finally(() => running.delete(key));
    running.set(key, p);
    return p;
  }

  private async run(companyId: string, onError: (e: unknown) => void): Promise<ScanResult> {
    const result: ScanResult = { documents: 0, imports: 0, failed: 0 };
    void this.source; // refused without a shared folder
    const folders = (await this.list(companyId)).filter((f) => f.active);
    await this.documents.checkSources(companyId).catch(onError);
    for (const folder of folders) {
      const files = await this.source.walk(folder.path);
      await this.tx(companyId, (db) => db.run("UPDATE watched_folder SET problem = ?, checked_at = ? WHERE id = ? AND company_id = ?", [files ? null : "folder_missing", this.env.now().toISOString(), folder.id, companyId]));
      const rows = await this.tx(companyId, (db) => db.all<Row>("SELECT * FROM folder_file WHERE folder_id = ? AND company_id = ? AND tenant_id = ?", [folder.id, companyId, this.ctx.tenantId]));
      const known = new Map(rows.map((r) => [String(r.path), r]));
      const seen = new Set(rows.filter((r) => r.state === "done").map((r) => String(r.sha256)));
      for (const file of files ?? []) {
        try {
          await this.take(companyId, folder, file, known.get(file.path), seen, result);
        } catch (e) {
          onError(e);
        }
      }
    }
    return result;
  }

  private async take(companyId: string, folder: WatchedFolder, file: SourceFile, k: Row | undefined, seen: Set<string>, result: ScanResult): Promise<void> {
    const same = k !== undefined && Number(k.size) === file.size && k.mtime === file.mtime;
    if (same && k.state !== "waiting") return;
    const note = (state: "waiting" | "done" | "failed", hash?: string, issue?: FileIssue) => this.note(companyId, folder.id, file, k, state, hash, issue);
    if (!same && this.env.now().getTime() - Date.parse(file.mtime) < SETTLED_MS) return note("waiting");
    if (file.size > DOCUMENT_MAX_BYTES) {
      result.failed++;
      return note("failed", undefined, { code: "file_too_large", message: "the file is too large" });
    }
    const data = await this.source.read(file.path);
    if (!data || data.length !== file.size) return note("waiting"); // being written or just gone
    const hash = sha256(data);
    if (seen.has(hash)) {
      if (folder.action === "link") await this.documents.placeFile(companyId, hash, file);
      return note("done", hash);
    }
    const name = file.path.split("/").at(-1)!;
    try {
      if (folder.action === "bank") {
        await this.imports.import(companyId, { fileName: name, data });
        result.imports++;
      } else if (folder.action === "copy") {
        if (!(await this.documents.add(companyId, { name, data, mime: sniffDocument(data) })).existing) result.documents++;
      } else if (k?.state !== "done") {
        if (!(await this.documents.linkFile(companyId, file.path)).existing) result.documents++;
      } // a linked file that was changed: its document says so, and the user decides
    } catch (e) {
      const issue = e instanceof DocumentError || e instanceof BankFileError ? e.issue : e instanceof LedgerError ? (e.issues?.[0] ?? { code: "folder_file_refused", message: e.message }) : undefined;
      if (!issue) throw e;
      result.failed++;
      return note("failed", hash, issue);
    }
    seen.add(hash);
    return note("done", hash);
  }

  private async note(companyId: string, folderId: string, file: SourceFile, k: Row | undefined, state: string, hash?: string, issue?: FileIssue): Promise<void> {
    const now = this.env.now().toISOString();
    const v = [file.size, file.mtime, hash ?? null, state, issue ? JSON.stringify({ code: issue.code, message: issue.message, ...(issue.params ? { params: issue.params } : {}) }) : null];
    await this.tx(companyId, (db) =>
      k
        ? db.run("UPDATE folder_file SET size = ?, mtime = ?, sha256 = ?, state = ?, issue = ?, updated_at = ?, version = version + 1 WHERE id = ? AND company_id = ?", [...v, now, String(k.id), companyId])
        : db.run("INSERT INTO folder_file (id, tenant_id, company_id, folder_id, path, size, mtime, sha256, state, issue, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
            newId(this.env), this.ctx.tenantId, companyId, folderId, file.path, ...v, now, now, this.ctx.deviceId,
          ]),
    );
  }
}
