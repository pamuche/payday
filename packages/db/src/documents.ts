import { createHash } from "node:crypto";
import {
  GobdPolicy, Money, bookingTotal, guessFromName, isIsoDate, planExport, proposeBookings,
  type ConfigCatalog, type ExportBooking, type ExportFilter, type ExportItem, type IsoDate,
} from "@payday/core";
import { cents, clean, str } from "./bank-row.js";
import type { Db, TenantContext } from "./db.js";
import { LedgerError, LedgerService } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// Documents (Belege, PLAN F1, F2, F2d, F2e): the internal archive. A file is stored once per company
// under its SHA-256 and never changes; links to bookings and the describing fields are kept here.

/** Where the files lie. Keys are built by DocumentService, never from user input. */
export interface DocumentStore {
  put(key: string, data: Uint8Array): Promise<void>;
  /** undefined when the file is gone. */
  get(key: string): Promise<Uint8Array | undefined>;
  has(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
}

/** A refusal with a code the screens translate. */
export class DocumentError extends Error {
  readonly issue: { code: string; message: string; params?: Record<string, string> };
  constructor(code: string, message: string, params?: Record<string, string>) {
    super(message);
    this.issue = { code, message, ...(params ? { params } : {}) };
  }
}

export interface DocumentFields {
  date?: IsoDate;
  /** The document's own number (Rechnungsnummer). */
  number?: string;
  /** Gross amount, positive. */
  amount?: Money;
  partyId?: string;
  note?: string;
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
    const rows = await db.all<Row>(`SELECT * FROM document WHERE company_id = ? AND tenant_id = ?${id ? " AND id = ?" : ""} ORDER BY id DESC`, p);
    return rows.map((r) =>
      clean<DocumentRow>({
        id: String(r.id), name: String(r.name), sha256: String(r.sha256), size: Number(r.size), mime: String(r.mime), createdAt: String(r.created_at), version: Number(r.version),
        date: str(r.document_date), number: str(r.number), amount: cents(r.amount), partyId: str(r.party_id), note: str(r.note), bookings: links.get(String(r.id)) ?? [],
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
   * gives the document that is there already (`existing`). `entryId` links it to a booking.
   */
  add(companyId: string, file: { name: string; data: Uint8Array; mime: string }, entryId?: string): Promise<{ document: DocumentRow; existing: boolean }> {
    if (file.data.length === 0) throw new DocumentError("doc_empty", "the file is empty");
    const hash = sha256(file.data);
    return this.tx(
      companyId,
      async (db) => {
        const [old] = await db.all<Row>("SELECT id FROM document WHERE company_id = ? AND tenant_id = ? AND sha256 = ?", [companyId, this.ctx.tenantId, hash]);
        let id = old ? String(old.id) : undefined;
        // also for a known file: this repairs one that got lost or damaged
        await this.store.put(this.key(companyId, hash), file.data);
        if (id === undefined) {
          id = newId(this.env);
          const now = this.env.now().toISOString();
          const guess = guessFromName(file.name);
          await db.run(
            `INSERT INTO document (id, tenant_id, company_id, name, sha256, size, mime, document_date, amount, created_at, updated_at, origin_device)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, this.ctx.tenantId, companyId, file.name, hash, file.data.length, file.mime, guess.date ?? null, guess.amount?.cents ?? null, now, now, this.ctx.deviceId],
          );
          await this.repo.logChange(db, companyId, "document", id, 1, "insert");
          await this.repo.appendAuditIn(db, { companyId, action: "add_document", entity: "document", entityId: id, data: { name: file.name, sha256: hash, size: file.data.length } });
        }
        if (entryId !== undefined) await this.linkIn(db, companyId, id, entryId, true);
        return { document: await this.one(db, companyId, id), existing: old !== undefined };
      },
      true,
    );
  }

  /** The file, checked against its hash. */
  async content(companyId: string, id: string): Promise<{ document: DocumentRow; data: Uint8Array }> {
    const document = await this.tx(companyId, (db) => this.one(db, companyId, id));
    const data = await this.store.get(this.key(companyId, document.sha256));
    if (!data) throw new DocumentError("doc_missing", `the file of ${document.name} is not in the document store`, { name: document.name });
    if (sha256(data) !== document.sha256) throw new DocumentError("doc_damaged", `the file of ${document.name} was changed outside PayDay`, { name: document.name });
    return { document, data };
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
        if (f.partyId !== undefined) {
          const found = await db.all("SELECT id FROM party WHERE id = ? AND company_id = ? AND tenant_id = ?", [f.partyId, companyId, this.ctx.tenantId]);
          if (found.length !== 1) throw new LedgerError("contact not found");
        }
        const plain = (d: DocumentFields) => ({ date: d.date ?? null, number: d.number ?? null, amount: d.amount?.cents.toString() ?? null, party: d.partyId ?? null, note: d.note ?? null });
        const [before, after] = [plain(old), plain(f)];
        if (JSON.stringify(before) === JSON.stringify(after)) return old;
        await db.run("UPDATE document SET document_date = ?, number = ?, amount = ?, party_id = ?, note = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?", [
          after.date, after.number, f.amount?.cents ?? null, after.party, after.note, this.env.now().toISOString(), this.ctx.deviceId, id,
        ]);
        await this.repo.logChange(db, companyId, "document", id, old.version + 1, "update");
        await this.repo.appendAuditIn(db, { companyId, action: "update_document", entity: "document", entityId: id, data: { before, after } });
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

  /** Removes a document that belongs to no booking (GobdPolicy decides about former ones), then its file. */
  async delete(companyId: string, id: string): Promise<void> {
    const hash = await this.tx(
      companyId,
      async (db) => {
        const d = await this.one(db, companyId, id);
        if (d.bookings.length > 0) throw new DocumentError("doc_in_use", "the document is linked to a booking; remove the link first");
        const ever = await db.all<Row>("SELECT e.hash FROM document_link l JOIN journal_entry e ON e.id = l.entry_id WHERE l.document_id = ?", [id]);
        if (!GobdPolicy.canDeleteDocument(ever.map((r) => (r.hash == null ? {} : { hash: String(r.hash) }))).allowed)
          throw new DocumentError("doc_protected", "the document belonged to a booking posted in GoBD strict mode and must be kept");
        for (const r of await db.all<Row>("DELETE FROM document_link WHERE document_id = ? RETURNING id, version", [id])) await this.repo.logChange(db, companyId, "document_link", String(r.id), Number(r.version) + 1, "delete");
        await db.run("DELETE FROM document WHERE id = ?", [id]);
        await this.repo.logChange(db, companyId, "document", id, d.version + 1, "delete");
        await this.repo.appendAuditIn(db, { companyId, action: "delete_document", entity: "document", entityId: id, data: { name: d.name, sha256: d.sha256 } });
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
    for (const i of items) if (!(await this.store.has(this.key(companyId, i.document.sha256)))) missing.push(i.document.id);
    return { items, missing };
  }

  /** The file of an export item, or what is wrong with it. */
  async exportFile(companyId: string, item: ExportItem): Promise<Uint8Array | "missing" | "damaged"> {
    const data = await this.store.get(this.key(companyId, item.document.sha256));
    return data === undefined ? "missing" : sha256(data) === item.document.sha256 ? data : "damaged";
  }

  async logExport(companyId: string, f: ExportFilter, files: number): Promise<void> {
    await this.tx(companyId, (db) => this.repo.appendAuditIn(db, { companyId, action: "export_documents", entity: "company", entityId: companyId, data: { ...f, files } }));
  }
}
