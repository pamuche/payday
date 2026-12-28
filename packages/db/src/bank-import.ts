import { createHash } from "node:crypto";
import { BankFileError, checkBalances, fingerprint, inspectCsv, matchTransactions, readBankFile, type BankFile, type BankIssue, type BankTransaction, type CsvInspection, type Match, type StoredTransaction } from "@payday/bank";
import { Money, diffConfig, type BankSetting, type ConfigCatalog, type ConfigChange, type IsoDate } from "@payday/core";
import { bankProfileToRaw, bankProfileToYaml, formatIssue, parseBankProfile, readBankProfile, type BankProfile, type Chart, type CsvPreset } from "@payday/data";
import { BankInboxService, type ImportBookings } from "./bank-inbox.js";
import { cents, clean, str, toRow, type BankTransactionRow } from "./bank-row.js";
import type { Db, TenantContext } from "./db.js";
import { LedgerError, LedgerService } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// Bank file import (PLAN D6, D7, D7a, D7b): stores the raw bank transactions and has the new ones
// booked against "Unzugeordnet" (bank-inbox.ts, E6).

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
  /** What becomes of the new transactions. */
  bookings: ImportBookings;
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
  /** False once a booking of this import was touched or made by hand, or when undone already. */
  canUndo: boolean;
}

type Row = Record<string, unknown>;

const refuse = (code: string, message: string, params?: Record<string, string>): never => {
  throw new BankFileError({ code, message, ...(params ? { params } : {}) });
};

export interface ImportInput {
  fileName: string;
  data: Uint8Array;
  /** Bank account (id in the company configuration); without it the file's IBAN decides. */
  bankId?: string;
  /** Read with this import configuration; without it the layout is recognised by its column names. */
  configId?: string;
}

/** An import configuration of the company: the file content plus how often it was changed. */
export interface ImportConfigRow {
  id: string;
  name: string;
  bankAccount?: string;
  version: number;
  /** The file content as an object (packages/data/banks/*.yaml format). */
  config: Record<string, unknown>;
}

/** What a configuration makes of a sample file. */
export interface ConfigTrial {
  transactions: BankTransaction[];
  count: number;
  pending: number;
  from?: IsoDate;
  to?: IsoDate;
  opening?: Money;
  closing?: Money;
}

/**
 * The format name stored with transactions read by an own configuration. It holds a hash of the
 * configuration: after a change the texts may differ, so the duplicate check treats the old and new
 * versions like two formats and asks instead of importing twice.
 */
function ownPreset(p: BankProfile): CsvPreset {
  const [c] = bankProfileToRaw(p).csv as Record<string, unknown>[];
  const reading = Object.fromEntries(Object.entries(c!).filter(([k]) => !["id", "source", "verified"].includes(k)));
  return { ...p.csv[0]!, id: `own:${p.id}@${createHash("sha256").update(JSON.stringify(reading)).digest("hex").slice(0, 12)}` };
}

export class BankImportService {
  private readonly repo: TenantRepo;
  private readonly ledger: LedgerService;
  private readonly inbox: BankInboxService;

  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    catalog: ConfigCatalog,
    private readonly profiles: ReadonlyMap<string, BankProfile>,
    charts: ReadonlyMap<string, Chart>,
    private readonly env: Env = systemEnv,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
    this.ledger = new LedgerService(db, ctx, catalog, env);
    this.inbox = new BankInboxService(db, ctx, catalog, charts, env);
  }

  /**
   * `lock`: one import, undo or decision per company at a time (the duplicate check must see the
   * others). It is the ledger's lock, as they book too; a second lock could deadlock with a posting.
   */
  private tx<T>(companyId: string, fn: (db: Db) => Promise<T>, lock = false): Promise<T> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all("SELECT id FROM company WHERE id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      if (own.length !== 1) throw new LedgerError("company not accessible");
      if (lock) await this.ledger.lockLedger(db, companyId);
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
    const own = (await this.configProfiles(companyId)).map((profile) => ({ profile, preset: ownPreset(profile) }));
    const chosen = input.configId === undefined ? undefined : own.find((o) => o.profile.id === input.configId);
    if (input.configId !== undefined && !chosen) refuse("bank_config_unknown", `import configuration ${input.configId} not found`, { value: input.configId });
    const file = readBankFile(input.data, this.profiles.values(), { own: own.map((o) => o.preset), ...(chosen ? { only: chosen.preset } : {}) });
    const used = own.find((o) => o.preset.id === file.format)?.profile;
    // the configuration's bank account counts when neither the user nor the file names one
    const named = input.bankId ?? (file.statements.some((s) => s.iban) ? undefined : used?.bankAccount);
    const { bank, statements, warnings } = chooseBank(banks, file.statements, named);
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
        bookings: { posted: 0, draft: 0, open: 0 },
        items,
      });
      const fresh = incoming.flatMap((t, i): BankTransactionRow[] => (isNew.has(t) ? [{ ...t, id: `new-${i}`, importId: "", bankId: bank.id, status: "imported" }] : []));
      report.bookings = await this.inbox.planIn(db, companyId, fresh);
      if (fresh.length > 0 && report.bookings.account === undefined) report.warnings.push({ code: "bank_no_unassigned", message: "the chart has no account for unassigned transactions; nothing is booked" });
      if (save) {
        report.importId = await this.store(db, companyId, report, input.data);
        await this.inbox.bookIn(db, companyId, { importId: report.importId });
      }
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

  // ---------------------------------------------------------------- import configurations (D6)

  /** A first look at a CSV file, to set up its configuration. Nothing is stored. */
  async inspect(companyId: string, data: Uint8Array, delimiter?: CsvInspection["delimiter"]): Promise<CsvInspection> {
    await this.tx(companyId, async () => undefined); // access check
    return inspectCsv(data, this.profiles.values(), delimiter);
  }

  /** Reads a sample file with a configuration that need not be saved yet. */
  async tryConfig(companyId: string, data: Uint8Array, config: unknown): Promise<ConfigTrial> {
    await this.tx(companyId, async () => undefined);
    const file: BankFile = readBankFile(data, [], { only: ownPreset(toProfile(config)) });
    const s = file.statements[0]!;
    return clean<ConfigTrial>({ transactions: s.transactions.slice(0, 20), count: s.transactions.length, pending: s.pending, from: s.from, to: s.to, opening: s.opening, closing: s.closing });
  }

  /** Checks a configuration file and returns its content; storing it is a separate step. */
  async readConfigFile(companyId: string, yaml: string): Promise<Record<string, unknown>> {
    await this.tx(companyId, async () => undefined);
    const r = parseBankProfile(yaml, "import configuration");
    if (!r.ok) return invalidConfig(r.issues.map(formatIssue));
    return bankProfileToRaw(toProfile(bankProfileToRaw(r.value)));
  }

  private async configProfiles(companyId: string): Promise<BankProfile[]> {
    return (await this.configs(companyId)).map((c) => toProfile(c.config));
  }

  configs(companyId: string): Promise<ImportConfigRow[]> {
    return this.tx(companyId, async (db) => (await db.all<Row>("SELECT * FROM import_config WHERE company_id = ? AND tenant_id = ? ORDER BY name, id", [companyId, this.ctx.tenantId])).map(configRow));
  }

  /** The configuration as a file. */
  async configFile(companyId: string, configId: string): Promise<string> {
    const c = (await this.configs(companyId)).find((x) => x.id === configId);
    if (!c) throw new LedgerError("import configuration not found");
    return bankProfileToYaml(toProfile(c.config));
  }

  async createConfig(companyId: string, config: unknown): Promise<ImportConfigRow> {
    const p = toProfile(config);
    await this.checkAccount(companyId, p);
    return this.tx(companyId, async (db) => {
      const [taken] = await db.all<Row>("SELECT id FROM import_config WHERE company_id = ? AND tenant_id = ? AND config_id = ?", [companyId, this.ctx.tenantId, p.id]);
      if (taken) refuse("bank_config_exists", `there is already an import configuration ${p.id}`, { value: p.id });
      const id = newId(this.env);
      const now = this.env.now().toISOString();
      const [row] = await db.all<Row>(
        "INSERT INTO import_config (id, tenant_id, company_id, config_id, name, definition, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
        [id, this.ctx.tenantId, companyId, p.id, p.name, JSON.stringify(bankProfileToRaw(p)), now, now, this.ctx.deviceId],
      );
      await this.repo.logChange(db, companyId, "import_config", id, 1, "insert");
      await this.repo.appendAuditIn(db, { companyId, action: "create_import_config", entity: "import_config", entityId: id, data: { config: p.id } });
      return configRow(row!);
    }, true);
  }

  /** `preview` only returns the changes. `expectedVersion` guards against overwriting someone else's change. */
  async updateConfig(companyId: string, configId: string, config: unknown, opts: { expectedVersion: number; preview?: boolean }): Promise<{ changes: ConfigChange[] }> {
    const p = { ...toProfile(config), id: configId };
    p.csv = [{ ...p.csv[0]!, id: configId }];
    await this.checkAccount(companyId, p);
    return this.tx(companyId, async (db) => {
      const [row] = await db.all<Row>("SELECT * FROM import_config WHERE company_id = ? AND tenant_id = ? AND config_id = ?", [companyId, this.ctx.tenantId, configId]);
      if (!row) throw new LedgerError("import configuration not found");
      if (Number(row.version) !== opts.expectedVersion) refuse("bank_config_stale", "the configuration was changed in the meantime; reload and try again");
      const after = bankProfileToRaw(p);
      const changes = diffConfig(JSON.parse(String(row.definition)), after);
      if (opts.preview || changes.length === 0) return { changes };
      await db.run("UPDATE import_config SET name = ?, definition = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?", [
        p.name, JSON.stringify(after), this.env.now().toISOString(), this.ctx.deviceId, String(row.id),
      ]);
      await this.repo.logChange(db, companyId, "import_config", String(row.id), Number(row.version) + 1, "update");
      await this.repo.appendAuditIn(db, { companyId, action: "update_import_config", entity: "import_config", entityId: String(row.id), data: { config: configId, changes } });
      return { changes };
    }, true);
  }

  /** Imported transactions stay; only the way to read further files is gone. */
  deleteConfig(companyId: string, configId: string): Promise<void> {
    return this.tx(companyId, async (db) => {
      const [row] = await db.all<Row>("DELETE FROM import_config WHERE company_id = ? AND tenant_id = ? AND config_id = ? RETURNING id, version, definition", [companyId, this.ctx.tenantId, configId]);
      if (!row) throw new LedgerError("import configuration not found");
      await this.repo.logChange(db, companyId, "import_config", String(row.id), Number(row.version) + 1, "delete");
      await this.repo.appendAuditIn(db, { companyId, action: "delete_import_config", entity: "import_config", entityId: String(row.id), data: { definition: JSON.parse(String(row.definition)) as unknown } });
    }, true);
  }

  private async checkAccount(companyId: string, p: BankProfile): Promise<void> {
    const { banks } = await this.ledger.config(companyId);
    if (p.bankAccount && !banks.some((b) => b.id === p.bankAccount)) refuse("bank_not_configured", `bank account ${p.bankAccount} is not configured`, { bank: p.bankAccount });
  }

  /** Import history, newest first (D7b). */
  imports(companyId: string): Promise<BankImportRow[]> {
    return this.tx(companyId, async (db) => {
      const removable = await this.ledger.untouchedImportsIn(db, companyId, await this.ledger.loadContext(db, companyId));
      const linked = new Set(
        (await db.all<Row>("SELECT import_id, entry_id FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND entry_id IS NOT NULL", [companyId, this.ctx.tenantId]))
          .filter((r) => !removable.has(String(r.entry_id)))
          .map((r) => String(r.import_id)),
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
      (
        await db.all<Row>(
          `SELECT t.*, e.status AS entry_status FROM bank_transaction t LEFT JOIN journal_entry e ON e.id = t.entry_id
            WHERE t.company_id = ? AND t.tenant_id = ? ORDER BY t.booking_date DESC, t.id DESC`,
          [companyId, this.ctx.tenantId],
        )
      ).map(toRow),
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
      if (decision === "new") await this.inbox.bookIn(db, companyId, { ids });
    }, true);
  }

  /** Removes exactly the import's transactions and the bookings it made; refused once one was touched or made by hand. */
  undo(companyId: string, importId: string): Promise<{ removed: number }> {
    return this.tx(companyId, async (db) => {
      const now = this.env.now().toISOString();
      const [imp] = await db.all<Row>("SELECT status, bank_id, file_name FROM bank_import WHERE id = ? AND company_id = ? AND tenant_id = ?", [importId, companyId, this.ctx.tenantId]);
      if (!imp) throw new LedgerError("import not found");
      if (imp.status !== "active") refuse("bank_undone", "the import is already undone");
      const ledgerCtx = await this.ledger.loadContext(db, companyId);
      const removable = await this.ledger.untouchedImportsIn(db, companyId, ledgerCtx);
      const booked = (await db.all<Row>("SELECT entry_id FROM bank_transaction WHERE import_id = ? AND entry_id IS NOT NULL", [importId])).map((r) => String(r.entry_id));
      if (booked.some((e) => !removable.has(e))) refuse("bank_undo_booked", "a transaction of this import is already assigned or booked by hand");
      for (const e of booked)
        if (removable.get(e) === "draft") await this.ledger.deleteDraftIn(db, companyId, e);
        else await this.ledger.deletePostedIn(db, companyId, e, ledgerCtx);
      const rows = await db.all<Row>("SELECT id, version FROM bank_transaction WHERE import_id = ?", [importId]);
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
      await this.repo.appendAuditIn(db, { companyId, action: "undo_bank_import", entity: "bank_import", entityId: importId, data: { bank: imp.bank_id, file: imp.file_name, removed: rows.length, bookings: booked.length } });
      if (freed.length > 0) await this.inbox.bookIn(db, companyId, { ids: freed.map((r) => String(r.id)) });
      return { removed: rows.length };
    }, true);
  }
}

const invalidConfig = (details: string[]): never => refuse("bank_config_invalid", `invalid import configuration: ${details.join("; ")}`, { details: details.join("; ") });

/** A checked configuration with exactly one CSV layout; the layout has the configuration's id. */
function toProfile(config: unknown): BankProfile {
  const r = readBankProfile(config, "import configuration");
  if (!r.ok) return invalidConfig(r.issues.map((i) => i.message));
  if (r.value.csv.length !== 1) return invalidConfig(["csv: exactly one layout expected"]);
  return { ...r.value, csv: [{ ...r.value.csv[0]!, id: r.value.id }] };
}

function configRow(r: Row): ImportConfigRow {
  const config = JSON.parse(String(r.definition)) as Record<string, unknown>;
  return clean<ImportConfigRow>({ id: String(r.config_id), name: String(r.name), bankAccount: str(config.bank_account), version: Number(r.version), config });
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
