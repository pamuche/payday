import { createHash } from "node:crypto";
import {
  DOCUMENT_MAX_BYTES, GobdPolicy, Money, bookingTotal, folderChain, guessFromName, isIsoDate, planExport, proposeBookings, sniffDocument,
  type ConfigCatalog, type ExportBooking, type ExportFilter, type ExportItem, type FolderNode, type IsoDate,
} from "@payday/core";
import { cents, clean, str } from "./bank-row.js";
import type { Db, TenantContext } from "./db.js";
import { LedgerError, LedgerService } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// Documents (Belege, PLAN F1, F2, F2d, F2e): the internal archive. A file is stored once per company
// under its SHA-256 and never changes; links to bookings and the describing fields are kept here.
// Linked files (F2a) stay where they are: PayDay keeps path and hash and only reads them. In GoBD
// strict mode they get a copy in the archive as soon as they belong to a booking (F2c).

/** Where the files lie. Keys are built by DocumentService, never from user input. */
export interface DocumentStore {
  put(key: string, data: Uint8Array): Promise<void>;
  /** undefined when the file is gone. */
  get(key: string): Promise<Uint8Array | undefined>;
  has(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
}

export interface SourceFile {
  /** Relative to the source's root, with "/". */
  path: string;
  size: number;
  /** ISO time of the last change. */
  mtime: string;
}

/** Folders PayDay may read (local disk, network share; later Nextcloud). It never writes there. */
export interface FileSource {
  /** One level; undefined when the folder isn't there. */
  list(path: string): Promise<{ folders: string[]; files: SourceFile[] } | undefined>;
  /** Every file below; undefined when the folder can't be read. */
  walk(path: string): Promise<SourceFile[] | undefined>;
  stat(path: string): Promise<SourceFile | undefined>;
  read(path: string): Promise<Uint8Array | undefined>;
}

export type SourceState = "ok" | "changed" | "missing";

/** A refusal with a code the screens translate. */
export class DocumentError extends Error {
  readonly issue: { code: string; message: string; params?: Record<string, string> };
  constructor(code: string, message: string, params?: Record<string, string>) {
    super(message);
    this.issue = { code, message, ...(params ? { params } : {}) };
  }
}

export interface DocumentFields {
  /** Name to show instead of the file name. */
  title?: string;
  date?: IsoDate;
  /** The document's own number (Rechnungsnummer). */
  number?: string;
  /** Gross amount, positive. */
  amount?: Money;
  /** The main contact (Geschäftspartner): used for proposals and the export. */
  partyId?: string;
  /** Further contacts. */
  partyIds?: string[];
  note?: string;
}

export interface DocumentFolder extends FolderNode {
  version: number;
}

export interface LinkedBooking {
  entryId: string;
  status: "draft" | "posted";
  date: IsoDate;
  text: string;
  number?: number;
  fiscalYear?: string;
}

export interface DocumentRow extends DocumentFields {
  id: string;
  name: string;
  sha256: string;
  size: number;
  mime: string;
  createdAt: string;
  version: number;
  /** Where it lies in the tree; undefined: at the top. */
  folderId?: string;
  partyIds: string[];
  /** A copy lies in the archive; false: only linked. */
  archived: boolean;
  /** Where the linked file lies. */
  sourcePath?: string;
  sourceState?: SourceState;
  bookings: LinkedBooking[];
}

export interface ProposedBooking extends LinkedBooking {
  amount: Money;
}

type Row = Record<string, unknown>;
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

export class DocumentService {
  private readonly repo: TenantRepo;
  private readonly ledger: LedgerService;

  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    catalog: ConfigCatalog,
    private readonly store: DocumentStore,
    private readonly source: FileSource | undefined,
    private readonly env: Env = systemEnv,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
    this.ledger = new LedgerService(db, ctx, catalog, env);
  }

  private key(companyId: string, hash: string): string {
    return `${this.ctx.tenantId}/${companyId}/${hash.slice(0, 2)}/${hash}`;
  }

  /** `lock`: changes are serialised per company with the ledger's lock, as postings move links too. */
  private tx<T>(companyId: string, fn: (db: Db) => Promise<T>, lock = false): Promise<T> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all("SELECT id FROM company WHERE id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      if (own.length !== 1) throw new LedgerError("company not accessible");
      if (lock) await this.ledger.lockLedger(db, companyId);
      return fn(db);
    }, this.ctx);
  }

  private async read(db: Db, companyId: string, id?: string): Promise<DocumentRow[]> {
    const p = [companyId, this.ctx.tenantId, ...(id ? [id] : [])];
    const links = new Map<string, LinkedBooking[]>();
    for (const r of await db.all<Row>(
      `SELECT l.document_id, e.id, e.status, e.entry_date, e.text, e.number, f.label
         FROM document_link l
         JOIN journal_entry e ON e.id = l.entry_id
         LEFT JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
        WHERE l.company_id = ? AND l.tenant_id = ? AND l.removed_at IS NULL${id ? " AND l.document_id = ?" : ""}
        ORDER BY e.entry_date, e.id`,
      p,
    )) {
      const b = clean<LinkedBooking>({
        entryId: String(r.id), status: r.status as LinkedBooking["status"], date: String(r.entry_date), text: String(r.text),
        number: r.number == null ? undefined : Number(r.number), fiscalYear: str(r.label),
      });
      links.set(String(r.document_id), [...(links.get(String(r.document_id)) ?? []), b]);
    }
    const parties = new Map<string, string[]>();
    for (const r of await db.all<Row>(`SELECT document_id, party_id FROM document_party WHERE company_id = ? AND tenant_id = ?${id ? " AND document_id = ?" : ""} ORDER BY id`, p))
      parties.set(String(r.document_id), [...(parties.get(String(r.document_id)) ?? []), String(r.party_id)]);
    const rows = await db.all<Row>(`SELECT * FROM document WHERE company_id = ? AND tenant_id = ?${id ? " AND id = ?" : ""} ORDER BY id DESC`, p);
    return rows.map((r) =>
      clean<DocumentRow>({
        id: String(r.id), name: String(r.name), sha256: String(r.sha256), size: Number(r.size), mime: String(r.mime), createdAt: String(r.created_at), version: Number(r.version),
        date: str(r.document_date), number: str(r.number), amount: cents(r.amount), partyId: str(r.party_id), note: str(r.note),
        title: str(r.title), folderId: str(r.folder_id), partyIds: parties.get(String(r.id)) ?? [],
        archived: Number(r.archived) === 1, sourcePath: str(r.source_path), sourceState: str(r.source_state) as SourceState | undefined, bookings: links.get(String(r.id)) ?? [],
      }),
    );
  }

  private async one(db: Db, companyId: string, id: string): Promise<DocumentRow> {
    const [d] = await this.read(db, companyId, id);
    if (!d) throw new LedgerError("document not found");
    return d;
  }

  /** All documents, newest first. */
  list(companyId: string): Promise<DocumentRow[]> {
    return this.tx(companyId, (db) => this.read(db, companyId));
  }

  /**
   * Stores a file; date and amount are taken from its name where it has them. The same file again
   * gives the document that is there already (`existing`), where it lies. `entryId` links it to a booking.
   */
  add(companyId: string, file: { name: string; data: Uint8Array; mime: string }, entryId?: string, folderId?: string): Promise<{ document: DocumentRow; existing: boolean }> {
    if (file.data.length === 0) throw new DocumentError("doc_empty", "the file is empty");
    const hash = sha256(file.data);
    return this.tx(
      companyId,
      async (db) => {
        const [old] = await db.all<Row>("SELECT id, archived FROM document WHERE company_id = ? AND tenant_id = ? AND sha256 = ?", [companyId, this.ctx.tenantId, hash]);
        let id = old ? String(old.id) : undefined;
        // also for a known file: this repairs one that got lost or damaged
        await this.store.put(this.key(companyId, hash), file.data);
        if (id === undefined) id = await this.insertIn(db, companyId, { name: file.name, hash, size: file.data.length, mime: file.mime, ...(folderId ? { folderId } : {}), ...guessFromName(file.name) });
        else if (Number(old!.archived) === 0) await this.setIn(db, companyId, id, { archived: 1 });
        if (entryId !== undefined) await this.linkIn(db, companyId, id, entryId, true);
        return { document: await this.one(db, companyId, id), existing: old !== undefined };
      },
      true,
    );
  }

  private async insertIn(db: Db, companyId: string, d: DocumentFields & { name: string; hash: string; size: number; mime: string; folderId?: string; source?: SourceFile }): Promise<string> {
    if (d.folderId !== undefined) await this.folderIn(db, companyId, d.folderId);
    const id = newId(this.env);
    const now = this.env.now().toISOString();
    await db.run(
      `INSERT INTO document (id, tenant_id, company_id, name, sha256, size, mime, document_date, number, amount, party_id, note, source_path, source_mtime, source_state, archived,
         title, folder_id, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, this.ctx.tenantId, companyId, d.name, d.hash, d.size, d.mime, d.date ?? null, d.number ?? null, d.amount?.cents ?? null, d.partyId ?? null, d.note ?? null,
        d.source?.path ?? null, d.source?.mtime ?? null, d.source ? "ok" : null, d.source ? 0 : 1, d.title ?? null, d.folderId ?? null, now, now, this.ctx.deviceId,
      ],
    );
    await this.repo.logChange(db, companyId, "document", id, 1, "insert");
    await this.partiesIn(db, companyId, id, d.partyIds ?? []);
    await this.repo.appendAuditIn(db, { companyId, action: d.source ? "link_file" : "add_document", entity: "document", entityId: id, data: { name: d.name, sha256: d.hash, size: d.size, ...(d.source ? { path: d.source.path } : {}) } });
    return id;
  }

  /** Where the file is, in which folder it is shown and whether a copy is archived; the content never changes. */
  private async setIn(db: Db, companyId: string, id: string, v: { source_path?: string | null; source_mtime?: string | null; source_state?: SourceState | null; archived?: 1; folder_id?: string | null }): Promise<void> {
    const keys = Object.keys(v) as (keyof typeof v)[];
    const [r] = await db.all<Row>(`UPDATE document SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? AND company_id = ? RETURNING version`, [
      ...keys.map((k) => v[k] ?? null), this.env.now().toISOString(), this.ctx.deviceId, id, companyId,
    ]);
    await this.repo.logChange(db, companyId, "document", id, Number(r!.version), "update");
  }

  /** The bytes, or what is wrong with them. Archived files come from the archive, linked ones from their folder. */
  private async bytes(companyId: string, d: Pick<DocumentRow, "sha256" | "archived" | "sourcePath">): Promise<Uint8Array | "missing" | "damaged"> {
    const data = d.archived ? await this.store.get(this.key(companyId, d.sha256)) : await this.source?.read(d.sourcePath!);
    return data === undefined ? "missing" : sha256(data) === d.sha256 ? data : "damaged";
  }

  /** The file, checked against its hash. */
  async content(companyId: string, id: string): Promise<{ document: DocumentRow; data: Uint8Array }> {
    const document = await this.tx(companyId, (db) => this.one(db, companyId, id));
    return { document, data: await this.verified(companyId, document) };
  }

  private async verified(companyId: string, d: DocumentRow): Promise<Uint8Array> {
    const data = await this.bytes(companyId, d);
    if (typeof data !== "string") return data;
    const params = { name: d.name, path: d.sourcePath ?? "" };
    if (!d.archived && data === "missing") throw new DocumentError("doc_source_missing", `the linked file ${params.path} is not there`, params);
    if (!d.archived) throw new DocumentError("doc_source_changed", `the linked file ${params.path} was changed`, params);
    if (data === "missing") throw new DocumentError("doc_missing", `the file of ${d.name} is not in the document store`, params);
    throw new DocumentError("doc_damaged", `the file of ${d.name} was changed outside PayDay`, params);
  }

  // ---------------------------------------------------------------- linked files (F2a, F2c)

  private get files(): FileSource {
    if (!this.source) throw new DocumentError("folder_none", "no folder is shared with PayDay (PAYDAY_FILES_DIR)");
    return this.source;
  }

  private async readSource(path: string): Promise<{ file: SourceFile; data: Uint8Array; hash: string }> {
    const file = await this.files.stat(path);
    if (file && file.size > DOCUMENT_MAX_BYTES) throw new DocumentError("file_too_large", "the file is too large");
    const data = file && (await this.files.read(path));
    if (!data) throw new DocumentError("doc_source_missing", `the file ${path} is not there`, { name: path, path });
    if (data.length === 0) throw new DocumentError("doc_empty", "the file is empty");
    return { file, data, hash: sha256(data) };
  }

  /** Makes a file in a shared folder a document without copying it. A known file only gets its place. */
  async linkFile(companyId: string, path: string): Promise<{ document: DocumentRow; existing: boolean }> {
    const { file, data, hash } = await this.readSource(path);
    return this.tx(
      companyId,
      async (db) => {
        const [old] = await db.all<Row>("SELECT id FROM document WHERE company_id = ? AND tenant_id = ? AND sha256 = ?", [companyId, this.ctx.tenantId, hash]);
        if (old) {
          await this.placeIn(db, companyId, await this.one(db, companyId, String(old.id)), file);
          return { document: await this.one(db, companyId, String(old.id)), existing: true };
        }
        const name = path.split("/").at(-1)!;
        const id = await this.insertIn(db, companyId, { name, hash, size: data.length, mime: sniffDocument(data), source: file, ...guessFromName(name) });
        return { document: await this.one(db, companyId, id), existing: false };
      },
      true,
    );
  }

  /** The same content was found at `file`: take it as the document's place unless the old place still has it. */
  private async placeIn(db: Db, companyId: string, d: DocumentRow, file: SourceFile): Promise<void> {
    if (d.sourcePath !== undefined && d.sourcePath !== file.path && d.sourceState === "ok" && (await this.files.stat(d.sourcePath))) return;
    if (d.sourcePath === file.path && d.sourceState === "ok") return;
    await this.setIn(db, companyId, d.id, { source_path: file.path, source_mtime: file.mtime, source_state: "ok" });
  }

  /** A file seen before turned up at another path. */
  async placeFile(companyId: string, hash: string, file: SourceFile): Promise<void> {
    await this.tx(
      companyId,
      async (db) => {
        const [r] = await db.all<Row>("SELECT id FROM document WHERE company_id = ? AND tenant_id = ? AND sha256 = ? AND source_path IS NOT NULL", [companyId, this.ctx.tenantId, hash]);
        if (r) await this.placeIn(db, companyId, await this.one(db, companyId, String(r.id)), file);
      },
      true,
    );
  }

  /**
   * Looks at every linked file: still there, still the same? Unchanged size and time count as the same;
   * reading a document always compares the hash. Files that need an archived copy get it.
   */
  async checkSources(companyId: string): Promise<void> {
    const rows = await this.tx(companyId, (db) => db.all<Row>("SELECT id, size, sha256, source_path, source_mtime, source_state, archived FROM document WHERE company_id = ? AND tenant_id = ? AND source_path IS NOT NULL ORDER BY id", [companyId, this.ctx.tenantId]));
    // a share that isn't mounted says nothing about its files
    if (rows.length === 0 || !(await this.files.list(""))) return;
    for (const r of rows) {
      const file = await this.files.stat(String(r.source_path));
      let state: SourceState = "missing";
      if (file && file.size !== Number(r.size)) state = "changed";
      else if (file && file.mtime === r.source_mtime && r.source_state === "ok") state = "ok";
      else if (file) {
        const data = await this.files.read(file.path);
        state = !data ? "missing" : sha256(data) === r.sha256 ? "ok" : "changed";
      }
      if (state === r.source_state && (state !== "ok" || file!.mtime === r.source_mtime)) continue;
      // the user may have moved or replaced it in the meantime: only when the row is still the one looked at
      await this.tx(
        companyId,
        async (db) => {
          const now = await db.all("SELECT id FROM document WHERE id = ? AND source_path = ?", [String(r.id), String(r.source_path)]);
          if (now.length === 1) await this.setIn(db, companyId, String(r.id), { source_state: state, ...(state === "ok" ? { source_mtime: file!.mtime } : {}) });
        },
        true,
      );
    }
    // e.g. after the company switched to strict mode
    const waiting = await this.tx(companyId, (db) => db.all<Row>(
      `SELECT DISTINCT d.id AS id FROM document d JOIN document_link l ON l.document_id = d.id AND l.removed_at IS NULL
        WHERE d.company_id = ? AND d.tenant_id = ? AND d.archived = 0 AND d.source_state = 'ok'`, [companyId, this.ctx.tenantId]));
    for (const { id } of waiting) await this.tx(companyId, async (db) => this.archiveIn(db, companyId, String(id)), true);
  }

  /** Copies a linked file into the archive when one of its bookings needs that (GobdPolicy). */
  private async archiveIn(db: Db, companyId: string, id: string): Promise<void> {
    const d = await this.one(db, companyId, id);
    if (d.archived || d.bookings.length === 0) return;
    const { config } = await this.ledger.loadContext(db, companyId);
    const entries = await db.all<Row>("SELECT e.hash FROM document_link l JOIN journal_entry e ON e.id = l.entry_id WHERE l.document_id = ? AND l.removed_at IS NULL", [id]);
    if (!entries.some((e) => GobdPolicy.archivesLinkedFiles(config.gobdMode, e.hash == null ? {} : { hash: String(e.hash) }))) return;
    await this.store.put(this.key(companyId, d.sha256), await this.verified(companyId, d));
    await this.setIn(db, companyId, id, { archived: 1 });
    await this.repo.appendAuditIn(db, { companyId, action: "archive_document", entity: "document", entityId: id, data: { path: d.sourcePath ?? null, sha256: d.sha256 } });
  }

  /** Looks for a linked file that is no longer where it was, by its content. */
  async findMoved(companyId: string, id: string): Promise<DocumentRow> {
    const d = await this.tx(companyId, (db) => this.one(db, companyId, id));
    for (const file of (await this.files.walk("")) ?? []) {
      if (file.size !== d.size) continue;
      const data = await this.files.read(file.path);
      if (!data || sha256(data) !== d.sha256) continue;
      return this.tx(
        companyId,
        async (db) => {
          await this.setIn(db, companyId, id, { source_path: file.path, source_mtime: file.mtime, source_state: "ok" });
          await this.repo.appendAuditIn(db, { companyId, action: "move_file", entity: "document", entityId: id, data: { from: d.sourcePath ?? null, to: file.path } });
          return this.one(db, companyId, id);
        },
        true,
      );
    }
    throw new DocumentError("doc_not_found", "no file with this content was found", { name: d.name });
  }

  /**
   * The linked file was changed on purpose: its new content becomes the document. When the old content
   * is archived it stays as it is, with its bookings, and the new one is a document of its own;
   * otherwise the old content is gone and the new one takes over details and bookings.
   */
  async takeChanged(companyId: string, id: string): Promise<DocumentRow> {
    const before = await this.tx(companyId, (db) => this.one(db, companyId, id));
    if (before.sourcePath === undefined) throw new DocumentError("doc_not_linked", "the document is not linked to a file");
    const { file, data, hash } = await this.readSource(before.sourcePath);
    return this.tx(
      companyId,
      async (db) => {
        const d = await this.one(db, companyId, id);
        if (d.version !== before.version) throw new DocumentError("doc_stale", "the document was changed in the meantime; reload and try again");
        if (hash === d.sha256) {
          await this.setIn(db, companyId, id, { source_mtime: file.mtime, source_state: "ok" });
          return this.one(db, companyId, id);
        }
        const known = await db.all("SELECT id FROM document WHERE company_id = ? AND sha256 = ?", [companyId, hash]);
        if (known.length > 0) throw new DocumentError("doc_known", "the new content is a document of its own already", { name: d.name });
        if (d.archived) {
          await this.setIn(db, companyId, id, { source_path: null, source_mtime: null, source_state: null });
          const created = await this.insertIn(db, companyId, { name: d.name, hash, size: data.length, mime: sniffDocument(data), source: file, ...guessFromName(d.name) });
          return this.one(db, companyId, created);
        }
        const { title, date, number, amount, partyId, partyIds, note, folderId } = d;
        const created = await this.insertIn(db, companyId, {
          name: d.name, hash, size: data.length, mime: sniffDocument(data), source: file,
          ...clean<DocumentFields & { folderId?: string }>({ title, date, number, amount, partyId, partyIds, note, folderId }),
        });
        for (const b of d.bookings) await this.linkIn(db, companyId, created, b.entryId, false);
        await this.removeIn(db, companyId, d);
        return this.one(db, companyId, created);
      },
      true,
    );
  }

  /** The describing fields, all at once. `expectedVersion` guards against overwriting someone else's change. */
  update(companyId: string, id: string, f: DocumentFields, expectedVersion: number): Promise<DocumentRow> {
    if (f.date !== undefined && !isIsoDate(f.date)) throw new RangeError("invalid date");
    if (f.amount?.isNegative()) throw new RangeError("the amount must not be negative");
    return this.tx(
      companyId,
      async (db) => {
        const old = await this.one(db, companyId, id);
        if (old.version !== expectedVersion) throw new DocumentError("doc_stale", "the document was changed in the meantime; reload and try again");
        // the main contact isn't also a further one
        const partyIds = [...new Set(f.partyIds ?? [])].filter((p) => p !== f.partyId);
        for (const party of [...(f.partyId === undefined ? [] : [f.partyId]), ...partyIds]) {
          const found = await db.all("SELECT id FROM party WHERE id = ? AND company_id = ? AND tenant_id = ?", [party, companyId, this.ctx.tenantId]);
          if (found.length !== 1) throw new LedgerError("contact not found");
        }
        const plain = (d: DocumentFields) => ({ title: d.title ?? null, parties: [...(d.partyIds ?? [])].sort(), date: d.date ?? null, number: d.number ?? null, amount: d.amount?.cents.toString() ?? null, party: d.partyId ?? null, note: d.note ?? null });
        const [before, after] = [plain(old), plain({ ...f, partyIds })];
        if (JSON.stringify(before) === JSON.stringify(after)) return old;
        await db.run("UPDATE document SET title = ?, document_date = ?, number = ?, amount = ?, party_id = ?, note = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?", [
          after.title, after.date, after.number, f.amount?.cents ?? null, after.party, after.note, this.env.now().toISOString(), this.ctx.deviceId, id,
        ]);
        await this.repo.logChange(db, companyId, "document", id, old.version + 1, "update");
        await this.partiesIn(db, companyId, id, partyIds);
        await this.repo.appendAuditIn(db, { companyId, action: "update_document", entity: "document", entityId: id, data: { before, after } });
        return this.one(db, companyId, id);
      },
      true,
    );
  }

  /** Makes the further contacts exactly these. */
  private async partiesIn(db: Db, companyId: string, id: string, partyIds: readonly string[]): Promise<void> {
    const old = await db.all<Row>("SELECT id, party_id, version FROM document_party WHERE document_id = ? AND company_id = ?", [id, companyId]);
    for (const r of old.filter((o) => !partyIds.includes(String(o.party_id)))) {
      await db.run("DELETE FROM document_party WHERE id = ?", [String(r.id)]);
      await this.repo.logChange(db, companyId, "document_party", String(r.id), Number(r.version) + 1, "delete");
    }
    const now = this.env.now().toISOString();
    for (const party of partyIds.filter((p) => !old.some((o) => String(o.party_id) === p))) {
      const rowId = newId(this.env);
      await db.run("INSERT INTO document_party (id, tenant_id, company_id, document_id, party_id, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
        rowId, this.ctx.tenantId, companyId, id, party, now, now, this.ctx.deviceId,
      ]);
      await this.repo.logChange(db, companyId, "document_party", rowId, 1, "insert");
    }
  }

  // ---------------------------------------------------------------- the tree (F2g)

  private async foldersIn(db: Db, companyId: string): Promise<DocumentFolder[]> {
    const rows = await db.all<Row>("SELECT id, name, parent_id, version FROM document_folder WHERE company_id = ? AND tenant_id = ? ORDER BY id", [companyId, this.ctx.tenantId]);
    return rows.map((r) => clean<DocumentFolder>({ id: String(r.id), name: String(r.name), parentId: str(r.parent_id), version: Number(r.version) }));
  }

  private async folderIn(db: Db, companyId: string, id: string): Promise<DocumentFolder> {
    const f = (await this.foldersIn(db, companyId)).find((x) => x.id === id);
    if (!f) throw new LedgerError("document folder not found");
    return f;
  }

  folders(companyId: string): Promise<DocumentFolder[]> {
    return this.tx(companyId, (db) => this.foldersIn(db, companyId));
  }

  /** Creates a folder, or (with `id`) renames and moves one. */
  saveFolder(companyId: string, f: { name: string; parentId?: string }, id?: string): Promise<DocumentFolder> {
    return this.tx(
      companyId,
      async (db) => {
        const all = await this.foldersIn(db, companyId);
        const old = id === undefined ? undefined : await this.folderIn(db, companyId, id);
        if (f.parentId !== undefined) {
          await this.folderIn(db, companyId, f.parentId);
          if (id !== undefined && folderChain(new Map(all.map((x) => [x.id, x])), f.parentId).some((x) => x.id === id))
            throw new DocumentError("doc_folder_loop", "a folder can't lie in itself", { name: f.name });
        }
        if (all.some((x) => x.id !== id && x.parentId === f.parentId && x.name.toLowerCase() === f.name.toLowerCase()))
          throw new DocumentError("doc_folder_exists", "there is a folder with this name already", { name: f.name });
        const folderId = id ?? newId(this.env);
        const now = this.env.now().toISOString();
        if (old)
          await db.run("UPDATE document_folder SET name = ?, parent_id = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?", [f.name, f.parentId ?? null, now, this.ctx.deviceId, folderId]);
        else
          await db.run("INSERT INTO document_folder (id, tenant_id, company_id, parent_id, name, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
            folderId, this.ctx.tenantId, companyId, f.parentId ?? null, f.name, now, now, this.ctx.deviceId,
          ]);
        await this.repo.logChange(db, companyId, "document_folder", folderId, (old?.version ?? 0) + 1, old ? "update" : "insert");
        await this.repo.appendAuditIn(db, { companyId, action: old ? "update_document_folder" : "add_document_folder", entity: "document_folder", entityId: folderId, data: { name: f.name, parent: f.parentId ?? null } });
        return this.folderIn(db, companyId, folderId);
      },
      true,
    );
  }

  /** Removes the folder only: what lies in it moves one level up. */
  async removeFolder(companyId: string, id: string): Promise<void> {
    await this.tx(
      companyId,
      async (db) => {
        const f = await this.folderIn(db, companyId, id);
        const all = await this.foldersIn(db, companyId);
        const names = new Set(all.filter((x) => x.parentId === f.parentId && x.id !== id).map((x) => x.name.toLowerCase()));
        const clash = all.find((x) => x.parentId === id && names.has(x.name.toLowerCase()));
        if (clash) throw new DocumentError("doc_folder_exists", "there is a folder with this name already", { name: clash.name });
        const docs = await db.all<Row>("SELECT id FROM document WHERE folder_id = ? AND company_id = ?", [id, companyId]);
        for (const d of docs) await this.setIn(db, companyId, String(d.id), { folder_id: f.parentId ?? null });
        for (const x of all.filter((y) => y.parentId === id)) {
          await db.run("UPDATE document_folder SET parent_id = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?", [f.parentId ?? null, this.env.now().toISOString(), this.ctx.deviceId, x.id]);
          await this.repo.logChange(db, companyId, "document_folder", x.id, x.version + 1, "update");
        }
        await db.run("DELETE FROM document_folder WHERE id = ?", [id]);
        await this.repo.logChange(db, companyId, "document_folder", id, f.version + 1, "delete");
        await this.repo.appendAuditIn(db, { companyId, action: "delete_document_folder", entity: "document_folder", entityId: id, data: { name: f.name } });
      },
      true,
    );
  }

  /** Puts a document into a folder (undefined: to the top of the tree). */
  move(companyId: string, id: string, folderId: string | undefined): Promise<DocumentRow> {
    return this.tx(
      companyId,
      async (db) => {
        const d = await this.one(db, companyId, id);
        if (d.folderId === folderId) return d;
        if (folderId !== undefined) await this.folderIn(db, companyId, folderId);
        await this.setIn(db, companyId, id, { folder_id: folderId ?? null });
        await this.repo.appendAuditIn(db, { companyId, action: "move_document", entity: "document", entityId: id, data: { from: d.folderId ?? null, to: folderId ?? null } });
        return this.one(db, companyId, id);
      },
      true,
    );
  }

  link(companyId: string, id: string, entryId: string): Promise<DocumentRow> {
    return this.tx(
      companyId,
      async (db) => {
        await this.one(db, companyId, id);
        await this.linkIn(db, companyId, id, entryId, false);
        return this.one(db, companyId, id);
      },
      true,
    );
  }

  private async linkIn(db: Db, companyId: string, id: string, entryId: string, again: boolean): Promise<void> {
    const [e] = await db.all<Row>("SELECT status FROM journal_entry WHERE id = ? AND company_id = ? AND tenant_id = ? AND status <> 'deleted'", [entryId, companyId, this.ctx.tenantId]);
    if (!e) throw new LedgerError("entry not found");
    const there = await db.all("SELECT id FROM document_link WHERE document_id = ? AND entry_id = ? AND removed_at IS NULL", [id, entryId]);
    if (there.length > 0) {
      if (again) return;
      throw new DocumentError("doc_linked", "the document is linked to this booking already");
    }
    const linkId = newId(this.env);
    const now = this.env.now().toISOString();
    await db.run("INSERT INTO document_link (id, tenant_id, company_id, document_id, entry_id, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
      linkId, this.ctx.tenantId, companyId, id, entryId, now, now, this.ctx.deviceId,
    ]);
    await this.repo.logChange(db, companyId, "document_link", linkId, 1, "insert");
    await this.repo.appendAuditIn(db, { companyId, action: "link_document", entity: "document", entityId: id, data: { entry: entryId } });
    await this.archiveIn(db, companyId, id);
  }

  /** Takes a link back. The record of it stays, so the archive shows what once belonged together. */
  unlink(companyId: string, id: string, entryId: string): Promise<DocumentRow> {
    return this.tx(
      companyId,
      async (db) => {
        const now = this.env.now().toISOString();
        const [r] = await db.all<Row>(
          `UPDATE document_link SET removed_at = ?, updated_at = ?, version = version + 1, origin_device = ?
            WHERE document_id = ? AND entry_id = ? AND company_id = ? AND tenant_id = ? AND removed_at IS NULL RETURNING id, version`,
          [now, now, this.ctx.deviceId, id, entryId, companyId, this.ctx.tenantId],
        );
        if (!r) throw new LedgerError("document link not found");
        await this.repo.logChange(db, companyId, "document_link", String(r.id), Number(r.version), "update");
        await this.repo.appendAuditIn(db, { companyId, action: "unlink_document", entity: "document", entityId: id, data: { entry: entryId } });
        return this.one(db, companyId, id);
      },
      true,
    );
  }

  /** Removes a document that belongs to no booking (GobdPolicy decides about former ones), then its archived file; a linked file stays where it is. */
  async delete(companyId: string, id: string): Promise<void> {
    const hash = await this.tx(
      companyId,
      async (db) => {
        const d = await this.one(db, companyId, id);
        if (d.bookings.length > 0) throw new DocumentError("doc_in_use", "the document is linked to a booking; remove the link first");
        const ever = await db.all<Row>("SELECT e.hash FROM document_link l JOIN journal_entry e ON e.id = l.entry_id WHERE l.document_id = ?", [id]);
        if (!GobdPolicy.canDeleteDocument(ever.map((r) => (r.hash == null ? {} : { hash: String(r.hash) }))).allowed)
          throw new DocumentError("doc_protected", "the document belonged to a booking posted in GoBD strict mode and must be kept");
        await this.removeIn(db, companyId, d);
        return d.sha256;
      },
      true,
    );
    // only after the commit, and not when the same file was added again in between
    await this.tx(
      companyId,
      async (db) => {
        const again = await db.all("SELECT id FROM document WHERE company_id = ? AND sha256 = ?", [companyId, hash]);
        if (again.length === 0) await this.store.remove(this.key(companyId, hash));
      },
      true,
    );
  }

  private async removeIn(db: Db, companyId: string, d: DocumentRow): Promise<void> {
    for (const r of await db.all<Row>("DELETE FROM document_link WHERE document_id = ? RETURNING id, version", [d.id])) await this.repo.logChange(db, companyId, "document_link", String(r.id), Number(r.version) + 1, "delete");
    await this.partiesIn(db, companyId, d.id, []);
    await db.run("DELETE FROM document WHERE id = ?", [d.id]);
    await this.repo.logChange(db, companyId, "document", d.id, d.version + 1, "delete");
    await this.repo.appendAuditIn(db, { companyId, action: "delete_document", entity: "document", entityId: d.id, data: { name: d.name, sha256: d.sha256, path: d.sourcePath ?? null } });
  }

  /** Bookings without a document that this one probably belongs to. */
  async proposals(companyId: string, id: string): Promise<ProposedBooking[]> {
    const { document, taken } = await this.tx(companyId, async (db) => ({
      document: await this.one(db, companyId, id),
      taken: new Set((await db.all<Row>("SELECT entry_id FROM document_link WHERE company_id = ? AND tenant_id = ? AND removed_at IS NULL", [companyId, this.ctx.tenantId])).map((r) => String(r.entry_id))),
    }));
    if (!document.amount) return [];
    const all = (await this.ledger.listEntries(companyId)).filter((e) => e.status === "posted");
    const reversed = new Set(all.flatMap((e) => (e.reverses ? [e.id, e.reverses] : [])));
    const posted = all.filter((e) => !reversed.has(e.id)).map((e) => ({ id: e.id, date: e.date, text: e.text, lines: e.lines, status: "posted" as const, number: e.number, fiscalYear: e.fiscalYear.label }));
    const drafts = (await this.ledger.listDrafts(companyId)).map((d) => ({ id: d.id, date: d.date, text: d.text, lines: d.lines, status: "draft" as const }));
    return proposeBookings(document, [...posted, ...drafts].filter((e) => !taken.has(e.id))).map(({ id: entryId, lines, ...e }) => ({ entryId, ...e, amount: bookingTotal({ lines }) }));
  }

  /** The files of an export and which of them are missing in the store. */
  async planExport(companyId: string, f: ExportFilter): Promise<{ items: ExportItem[]; missing: string[] }> {
    const documents = await this.list(companyId);
    const entries = new Map((await this.ledger.listEntries(companyId)).map((e) => [e.id, e]));
    const party = new Map((await this.ledger.parties(companyId)).map((p) => [p.id, p.name]));
    const items = planExport(
      documents.map((d) => {
        const { partyId, bookings, ...rest } = d;
        const name = partyId ? party.get(partyId) : undefined;
        return {
          ...rest,
          ...(name ? { party: name } : {}),
          bookings: bookings.flatMap((b): ExportBooking[] => {
            const e = entries.get(b.entryId);
            if (e?.status !== "posted") return [];
            const who = e.lines.map((l) => (l.partyId ? party.get(l.partyId) : undefined)).find(Boolean);
            return [{ date: e.date, postedOn: e.postedAt.slice(0, 10), number: e.number, fiscalYear: e.fiscalYear.label, text: e.text, accounts: [...new Set(e.lines.map((l) => l.account))], total: bookingTotal(e), ...(who ? { party: who } : {}) }];
          }),
        };
      }),
      f,
    );
    const missing: string[] = [];
    const row = new Map(documents.map((d) => [d.id, d]));
    for (const i of items) {
      const d = row.get(i.document.id)!;
      if (!(d.archived ? await this.store.has(this.key(companyId, d.sha256)) : await this.source?.stat(d.sourcePath!))) missing.push(d.id);
    }
    return { items, missing };
  }

  /** The file of an export item, or what is wrong with it. */
  async exportFile(companyId: string, item: ExportItem): Promise<Uint8Array | "missing" | "damaged"> {
    return this.bytes(companyId, await this.tx(companyId, (db) => this.one(db, companyId, item.document.id)));
  }

  async logExport(companyId: string, f: ExportFilter, files: number): Promise<void> {
    await this.tx(companyId, (db) => this.repo.appendAuditIn(db, { companyId, action: "export_documents", entity: "company", entityId: companyId, data: { ...f, files } }));
  }
}
