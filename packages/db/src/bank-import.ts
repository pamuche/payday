import { createHash } from "node:crypto";
import { BankFileError, checkBalances, fingerprint, matchTransactions, readBankFile, type BankIssue, type BankTransaction, type Match, type StoredTransaction } from "@payday/bank";
import { Money, type BankSetting, type ConfigCatalog, type IsoDate } from "@payday/core";
import type { BankProfile } from "@payday/data";
import type { Db, TenantContext } from "./db.js";
import { LedgerError, LedgerService } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// Bank file import (PLAN D6, D7, D7a, D7b): stores raw bank transactions, never bookings.

export type BankTransactionStatus = "imported" | "uncertain" | "duplicate";

export interface BankTransactionRow extends BankTransaction {
  id: string;
  importId: string;
  bankId: string;
  status: BankTransactionStatus;
  duplicateOf?: string;
  entryId?: string;
}

/** The stored transaction an incoming one was matched with. */
export interface MatchedWith {
  id: string;
  bookingDate: IsoDate;
  name?: string;
  purpose: string;
}

export interface ImportItem {
  transaction: BankTransaction;
  status: "new" | "duplicate" | "uncertain";
  by?: Exclude<Match, { kind: "new" }>["by"];
  matched?: MatchedWith;
}

export interface ImportReport {
  importId?: string;
  bankId: string;
  fileName: string;
  format: string;
  from?: IsoDate;
  to?: IsoDate;
  opening?: Money;
  closing?: Money;
  counts: { new: number; duplicate: number; uncertain: number; pending: number };
  warnings: BankIssue[];
  items: ImportItem[];
}

export interface BankImportRow {
  id: string;
  bankId: string;
  fileName: string;
  format: string;
  from?: IsoDate;
  to?: IsoDate;
  opening?: Money;
  closing?: Money;
  counts: ImportReport["counts"];
  warnings: BankIssue[];
  /** Duplicates that were not imported. */
  duplicates: { bookingDate: IsoDate; amount: string; name?: string; purpose: string }[];
  status: "active" | "undone";
  createdAt: string;
  /** False once a transaction is linked to a booking, or when undone already. */
  canUndo: boolean;
}

type Row = Record<string, unknown>;
const str = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));
const cents = (v: unknown): Money | undefined => (v === null || v === undefined ? undefined : Money.fromCents(BigInt(String(v))));
const clean = <T extends object>(o: { [K in keyof T]: T[K] | undefined }): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function toRow(r: Row): BankTransactionRow {
  return clean<BankTransactionRow>({
    id: String(r.id),
    importId: String(r.import_id),
    bankId: String(r.bank_id),
    status: r.status as BankTransactionStatus,
    bookingDate: String(r.booking_date),
    valueDate: String(r.value_date),
    amount: cents(r.amount)!,
    purpose: String(r.purpose),
    name: str(r.name),
    iban: str(r.iban),
    bic: str(r.bic),
    bookingText: str(r.booking_text),
    endToEndId: str(r.end_to_end_id),
    mandateId: str(r.mandate_id),
    creditorId: str(r.creditor_id),
    bankRef: str(r.bank_ref),
    duplicateOf: str(r.duplicate_of),
    entryId: str(r.entry_id),
  });
}

const refuse = (code: string, message: string, params?: Record<string, string>): never => {
  throw new BankFileError({ code, message, ...(params ? { params } : {}) });
};

export interface ImportInput {
  fileName: string;
  data: Uint8Array;
  /** Bank account (id in the company configuration); without it the file's IBAN decides. */
  bankId?: string;
}

export class BankImportService {
  private readonly repo: TenantRepo;
  private readonly ledger: LedgerService;

  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    catalog: ConfigCatalog,
    private readonly profiles: ReadonlyMap<string, BankProfile>,
    private readonly env: Env = systemEnv,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
    this.ledger = new LedgerService(db, ctx, catalog, env);
  }

  /** `lock`: one import, undo or decision per company at a time (the duplicate check must see the others). */
  private tx<T>(companyId: string, fn: (db: Db) => Promise<T>, lock = false): Promise<T> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all(`SELECT id FROM company WHERE id = ? AND tenant_id = ?${lock && db.dialect === "pg" ? " FOR UPDATE" : ""}`, [companyId, this.ctx.tenantId]);
      if (own.length !== 1) throw new LedgerError("company not accessible");
      return fn(db);
    }, this.ctx);
  }

  /** What an import would do; nothing is written. */
  preview(companyId: string, input: ImportInput): Promise<ImportReport> {
    return this.run(companyId, input, false);
  }

  import(companyId: string, input: ImportInput): Promise<ImportReport> {
    return this.run(companyId, input, true);
  }

  private async run(companyId: string, input: ImportInput, save: boolean): Promise<ImportReport> {
    const { banks } = await this.ledger.config(companyId);
    const file = readBankFile(input.data, this.profiles.values());
    const { bank, statements, warnings } = chooseBank(banks, file.statements, input.bankId);
    const incoming = statements.flatMap((s) => s.transactions);
    return this.tx(companyId, async (db) => {
      const rows = await db.all<Row>("SELECT * FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND bank_id = ? ORDER BY id", [companyId, this.ctx.tenantId, bank.id]);
      const stored = new Map(rows.map((r) => [String(r.id), { row: toRow(r), fingerprint: String(r.fingerprint), format: String(r.format) }]));
      const matches = matchTransactions(
        incoming,
        file.format,
        [...stored.values()].map((s): StoredTransaction => ({ ...s.row, fingerprint: s.fingerprint, format: s.format, duplicate: s.row.status === "duplicate" })),
      );
      const items = incoming.map((transaction, i): ImportItem => {
        const m = matches[i]!;
        if (m.kind === "new") return { transaction, status: "new" };
        const s = stored.get(m.id)!.row;
        return { transaction, status: m.kind, by: m.by, matched: clean<MatchedWith>({ id: s.id, bookingDate: s.bookingDate, name: s.name, purpose: s.purpose }) };
      });
      const isNew = new Set(items.filter((i) => i.status === "new").map((i) => i.transaction));
      const past = await db.all<Row>("SELECT period_from, period_to, opening, closing FROM bank_import WHERE company_id = ? AND tenant_id = ? AND bank_id = ? AND status = 'active'", [
        companyId, this.ctx.tenantId, bank.id,
      ]);
      const balances = checkBalances(
        statements,
        {
          periods: past
            .filter((p) => p.period_from && p.period_to)
            .map((p) => clean<{ from: IsoDate; to: IsoDate; opening?: Money; closing?: Money }>({ from: String(p.period_from), to: String(p.period_to), opening: cents(p.opening), closing: cents(p.closing) })),
          transactions: [...stored.values()].filter((s) => s.row.status === "imported").map((s) => s.row),
        },
        (t) => isNew.has(t),
      );
      const count = (s: ImportItem["status"]) => items.filter((i) => i.status === s).length;
      const report = clean<ImportReport>({
        importId: undefined,
        bankId: bank.id,
        fileName: input.fileName,
        format: file.format,
        from: statements.map((s) => s.from).filter((d) => d !== undefined).sort()[0],
        to: statements.map((s) => s.to).filter((d) => d !== undefined).sort().at(-1),
        opening: statements[0]?.opening,
        closing: statements.at(-1)?.closing,
        counts: { new: count("new"), duplicate: count("duplicate"), uncertain: count("uncertain"), pending: statements.reduce((n, s) => n + s.pending, 0) },
        warnings: [...file.warnings, ...warnings, ...balances],
        items,
      });
      if (save) report.importId = await this.store(db, companyId, report, input.data);
      return report;
    }, save);
  }

  private async store(db: Db, companyId: string, r: ImportReport, data: Uint8Array): Promise<string> {
    const id = newId(this.env);
    const now = this.env.now().toISOString();
    const t = this.ctx.tenantId;
    const sha = createHash("sha256").update(data).digest("hex");
    const duplicates = r.items
      .filter((i) => i.status === "duplicate")
      .map(({ transaction: x }) => clean<BankImportRow["duplicates"][number]>({ bookingDate: x.bookingDate, amount: x.amount.cents.toString(), name: x.name, purpose: x.purpose }));
    await db.run(
      `INSERT INTO bank_import (id, tenant_id, company_id, bank_id, file_name, file_sha256, format, period_from, period_to, opening, closing,
         count_new, count_duplicate, count_uncertain, count_pending, report, created_at, updated_at, origin_device)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, t, companyId, r.bankId, r.fileName, sha, r.format, r.from ?? null, r.to ?? null, r.opening?.cents ?? null, r.closing?.cents ?? null,
        r.counts.new, r.counts.duplicate, r.counts.uncertain, r.counts.pending, JSON.stringify({ warnings: r.warnings, duplicates }), now, now, this.ctx.deviceId,
      ],
    );
    let position = 0;
    for (const { transaction: x, status, matched } of r.items) {
      if (status === "duplicate") continue;
      const txId = newId(this.env);
      await db.run(
        `INSERT INTO bank_transaction (id, tenant_id, company_id, import_id, bank_id, position, booking_date, value_date, amount, name, iban, bic, purpose,
           booking_text, end_to_end_id, mandate_id, creditor_id, bank_ref, fingerprint, format, status, duplicate_of, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          txId, t, companyId, id, r.bankId, ++position, x.bookingDate, x.valueDate, x.amount.cents, x.name ?? null, x.iban ?? null, x.bic ?? null, x.purpose,
          x.bookingText ?? null, x.endToEndId ?? null, x.mandateId ?? null, x.creditorId ?? null, x.bankRef ?? null, fingerprint(x), r.format,
          status === "new" ? "imported" : "uncertain", matched?.id ?? null, now, now, this.ctx.deviceId,
        ],
      );
      await this.repo.logChange(db, companyId, "bank_transaction", txId, 1, "insert");
    }
    await this.repo.logChange(db, companyId, "bank_import", id, 1, "insert");
    await this.repo.appendAuditIn(db, { companyId, action: "bank_import", entity: "bank_import", entityId: id, data: { bank: r.bankId, file: r.fileName, sha256: sha, counts: r.counts } });
    return id;
  }

  /** Import history, newest first (D7b). */
  imports(companyId: string): Promise<BankImportRow[]> {
    return this.tx(companyId, async (db) => {
      const linked = new Set(
        (await db.all<Row>("SELECT DISTINCT import_id FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND entry_id IS NOT NULL", [companyId, this.ctx.tenantId])).map((r) => String(r.import_id)),
      );
      const rows = await db.all<Row>("SELECT * FROM bank_import WHERE company_id = ? AND tenant_id = ? ORDER BY id DESC", [companyId, this.ctx.tenantId]);
      return rows.map((r) => {
        const report = JSON.parse(String(r.report)) as Pick<BankImportRow, "warnings" | "duplicates">;
        return clean<BankImportRow>({
          id: String(r.id),
          bankId: String(r.bank_id),
          fileName: String(r.file_name),
          format: String(r.format),
          from: str(r.period_from),
          to: str(r.period_to),
          opening: cents(r.opening),
          closing: cents(r.closing),
          counts: { new: Number(r.count_new), duplicate: Number(r.count_duplicate), uncertain: Number(r.count_uncertain), pending: Number(r.count_pending) },
          warnings: report.warnings,
          duplicates: report.duplicates,
          status: r.status as BankImportRow["status"],
          createdAt: String(r.created_at),
          canUndo: r.status === "active" && !linked.has(String(r.id)),
        });
      });
    });
  }

  transactions(companyId: string): Promise<BankTransactionRow[]> {
    return this.tx(companyId, async (db) =>
      (await db.all<Row>("SELECT * FROM bank_transaction WHERE company_id = ? AND tenant_id = ? ORDER BY booking_date DESC, id DESC", [companyId, this.ctx.tenantId])).map(toRow),
    );
  }

  /** The user's answer for possible duplicates. All or nothing. A decided duplicate can be taken back. */
  decide(companyId: string, ids: readonly string[], decision: "new" | "duplicate"): Promise<void> {
    return this.tx(companyId, async (db) => {
      for (const id of new Set(ids)) {
        const from = decision === "new" ? "('uncertain', 'duplicate')" : "('uncertain')";
        const [r] = await db.all<Row>(
          `UPDATE bank_transaction SET status = ?, updated_at = ?, version = version + 1, origin_device = ?
           WHERE id = ? AND company_id = ? AND tenant_id = ? AND status IN ${from} RETURNING version`,
          [decision === "new" ? "imported" : "duplicate", this.env.now().toISOString(), this.ctx.deviceId, id, companyId, this.ctx.tenantId],
        );
        if (!r) throw new LedgerError("the transaction was not found or is already decided");
        await this.repo.logChange(db, companyId, "bank_transaction", id, Number(r.version), "update");
        await this.repo.appendAuditIn(db, { companyId, action: "bank_duplicate_decision", entity: "bank_transaction", entityId: id, data: { decision } });
      }
    }, true);
  }

  /** Removes exactly the import's transactions; refused once one of them is linked to a booking. */
  undo(companyId: string, importId: string): Promise<{ removed: number }> {
    return this.tx(companyId, async (db) => {
      const now = this.env.now().toISOString();
      const [imp] = await db.all<Row>("SELECT status, bank_id, file_name FROM bank_import WHERE id = ? AND company_id = ? AND tenant_id = ?", [importId, companyId, this.ctx.tenantId]);
      if (!imp) throw new LedgerError("import not found");
      if (imp.status !== "active") refuse("bank_undone", "the import is already undone");
      const rows = await db.all<Row>("SELECT id, version, entry_id FROM bank_transaction WHERE import_id = ?", [importId]);
      if (rows.some((r) => r.entry_id !== null)) refuse("bank_undo_booked", "a transaction of this import is already booked");
      // Transactions of other imports compared with one of these are the only ones left: they count again.
      const freed = await db.all<Row>(
        `UPDATE bank_transaction SET status = 'imported', duplicate_of = NULL, updated_at = ?, version = version + 1, origin_device = ?
         WHERE company_id = ? AND import_id <> ? AND duplicate_of IN (SELECT id FROM bank_transaction WHERE import_id = ?) RETURNING id, version`,
        [now, this.ctx.deviceId, companyId, importId, importId],
      );
      for (const r of freed) await this.repo.logChange(db, companyId, "bank_transaction", String(r.id), Number(r.version), "update");
      await db.run("DELETE FROM bank_transaction WHERE import_id = ?", [importId]);
      for (const r of rows) await this.repo.logChange(db, companyId, "bank_transaction", String(r.id), Number(r.version) + 1, "delete");
      const [v] = await db.all<Row>("UPDATE bank_import SET status = 'undone', updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? RETURNING version", [now, this.ctx.deviceId, importId]);
      await this.repo.logChange(db, companyId, "bank_import", importId, Number(v!.version), "update");
      await this.repo.appendAuditIn(db, { companyId, action: "undo_bank_import", entity: "bank_import", entityId: importId, data: { bank: imp.bank_id, file: imp.file_name, removed: rows.length } });
      return { removed: rows.length };
    }, true);
  }
}

/** The bank account a file belongs to: chosen by the user or found by IBAN; a different IBAN is refused. */
function chooseBank<S extends { iban?: string }>(banks: readonly BankSetting[], statements: readonly S[], bankId: string | undefined): { bank: BankSetting; statements: S[]; warnings: BankIssue[] } {
  const ibans = [...new Set(statements.map((s) => s.iban).filter((i) => i !== undefined))];
  const bank = bankId !== undefined ? banks.find((b) => b.id === bankId) : banks.find((b) => b.iban && ibans.includes(b.iban));
  if (!bank) {
    if (bankId !== undefined) return refuse("bank_not_configured", `bank account ${bankId} is not configured`, { bank: bankId });
    if (ibans.length === 0) return refuse("bank_choose", "the file names no account: choose the bank account");
    return refuse("bank_iban_unknown", `no bank account with IBAN ${ibans.join(", ")} is configured`, { iban: ibans.join(", ") });
  }
  const mine = statements.filter((s) => s.iban === undefined || !bank.iban || s.iban === bank.iban);
  if (mine.length === 0) return refuse("bank_iban_mismatch", `the file belongs to ${ibans.join(", ")}, not to ${bank.iban}`, { iban: ibans.join(", "), own: bank.iban ?? "" });
  if (!bank.iban && ibans.length > 1) return refuse("bank_iban_missing", "the file holds several accounts: enter the IBAN of the bank account in the company settings");
  const others = ibans.filter((i) => bank.iban && i !== bank.iban);
  return {
    bank,
    statements: mine,
    warnings: others.length ? [{ code: "bank_other_accounts", message: `not imported: statements of ${others.join(", ")}`, params: { iban: others.join(", ") } }] : [],
  };
}
