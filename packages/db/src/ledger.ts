import { createHash } from "node:crypto";
import {
  GENESIS_HASH,
  GobdPolicy,
  Money,
  Rate,
  checkParty,
  checkPartyChange,
  nextPersonalNumber,
  personalAccountsNeeded,
  type PersonalAccountRanges,
  parseCompanyConfig,
  postEntry,
  prepareEntry,
  reverseEntry,
  verifyChain,
  type ChainCheck,
  type CompanyConfig,
  type ConfigCatalog,
  type EntryDraft,
  type Hasher,
  type IsoDate,
  checkCategoryValues,
  checkConfigChange,
  configLocks,
  diffConfig,
  fiscalYearOf,
  type ConfigChange,
  type ConfigLock,
  applyBatchChange,
  batchAction,
  categoriesChange,
  draftFromPosted,
  sameRecord,
  checkAccount,
  checkRatePeriods,
  type RatePeriod,
  type AccountRecord,
  type BatchAction,
  type BatchChange,
  type ConfigIssue,
  type DraftLine,
  type JournalLine,
  type LedgerAccount,
  type LedgerChart,
  type LedgerIssue,
  type LedgerResult,
  type Party,
  type PostedEntry,
  type PostingContext,
  type PreparedEntry,
  type TaxCodeDef,
  type TaxCodeFile,
} from "@payday/core";
import type { Chart, TaxCodeSet } from "@payday/data";
import type { Db, TenantContext } from "./db.js";
import { newId, systemEnv, TenantRepo, type Env } from "./repo.js";

/** One booking in a batch preview or result. Lines are the final journal lines (amounts in cents). */
export interface BatchItemResult {
  entryId: string;
  status: "draft" | "posted";
  number?: number;
  fiscalYear?: string;
  action: BatchAction;
  before: { date: IsoDate; text: string; lines: JournalLine[] | DraftLine[] };
  after: { date: IsoDate; text: string; lines: JournalLine[] | DraftLine[] };
  categoriesBefore: Record<string, string>;
  categoriesAfter: Record<string, string>;
  reversal?: { id: string; number: number };
  created?: { id: string; number: number };
  /** Why this booking can't be changed; any issue stops the whole batch. */
  issues: LedgerIssue[];
}

export interface BatchResult {
  ok: boolean;
  batchId?: string;
  items: BatchItemResult[];
}

interface BatchSpec {
  entryId: string;
  target: (before: EntryDraft) => EntryDraft;
  categories: (before: Record<string, string>) => Record<string, string>;
}

/** Thrown inside the transaction to roll a preview back. */
class PreviewRollback extends Error {
  constructor(readonly result: BatchResult) {
    super("preview");
  }
}

export const sha256: Hasher = (s) =>
  createHash("sha256").update(s).digest("hex");

/** Refused by the core rules (issues) or by the GoBD policy (reason). Nothing was written. */
export class LedgerError extends Error {
  constructor(
    message: string,
    readonly issues: LedgerIssue[] = [],
  ) {
    super(message);
  }
}

export interface StoredEntry extends PostedEntry {
  status: "posted" | "deleted";
}

type Row = Record<string, unknown>;
/** Account number → position from the chart's report_map (number ranges); null outside every range. */
const rangePositions = (reportMap: unknown) => {
  const ranges = (json(reportMap) ?? []) as { from: string; to: string; position: string }[];
  return (n: string) => ranges.find((r) => n.length === r.from.length && n >= r.from && n <= r.to)?.position ?? null;
};
const json = (v: unknown): unknown =>
  typeof v === "string" ? JSON.parse(v) : v;
const bool = (v: unknown): boolean =>
  v === true || v === 1 || v === "1" || v === 1n;
const cents = (v: unknown): Money => Money.fromCents(BigInt(String(v)));
const opt = <T>(v: T | null | undefined): T | undefined =>
  v === null ? undefined : v;

/**
 * Stores and reads the ledger of the companies in one tenant context. All bookkeeping
 * decisions are made by the core (prepareEntry, reverseEntry, GobdPolicy); this class only
 * persists them, numbers entries and keeps the hash chain head, inside one transaction.
 */
export type PartyRow = Party & { uses: number };

function partyOf(r: Row): Party {
  const p: Party = { id: String(r.id), name: String(r.name), roles: json(r.roles) as Party["roles"], active: Number(r.active ?? 1) === 1 };
  if (r.iban != null) p.iban = String(r.iban);
  if (r.vat_id != null) p.vatId = String(r.vat_id);
  if (r.email != null) p.email = String(r.email);
  if (r.address != null) p.address = String(r.address);
  if (r.debitor_no != null) p.debitorNo = String(r.debitor_no);
  if (r.kreditor_no != null) p.kreditorNo = String(r.kreditor_no);
  return p;
}

function stripId<T extends { id?: string }>(p: T): Omit<T, "id"> {
  const rest: Partial<T> = { ...p };
  delete rest.id;
  return rest as Omit<T, "id">;
}

export interface TaxCodeRow {
  id: string;
  kind: string;
  label?: Record<string, string>;
  rates: RatePeriod[];
}
export interface TaxCodeFileRow {
  fileId: string;
  codes: TaxCodeRow[];
}

export interface ChartTable {
  chartId: string;
  numberLength: number;
  /** Layout ids by statement (bilanz, guv), for the report positions. */
  layouts: Record<string, string>;
  /** Account groups of the chart (tree view); empty for charts without them. */
  groups: { prefix: string; name: Record<string, string> }[];
  /** `position`: the report position in effect (own, else from the chart's number ranges). */
  accounts: (AccountRecord & { used: boolean; roles: string[]; position: string | null })[];
}

export class LedgerService {
  private readonly repo: TenantRepo;

  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    private readonly catalog: ConfigCatalog,
    private readonly env: Env = systemEnv,
    private readonly hasher: Hasher = sha256,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
  }

  /**
   * Every call checks that the company belongs to the tenant and is allowed for the user.
   * On Postgres row-level security enforces this as well; SQLite relies on this check.
   */
  private async tx<T>(
    companyId: string,
    fn: (db: Db) => Promise<T>,
  ): Promise<T> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all(
        "SELECT id FROM company WHERE id = ? AND tenant_id = ?",
        [companyId, this.ctx.tenantId],
      );
      if (own.length !== 1) throw new LedgerError("company not accessible");
      return fn(db);
    }, this.ctx);
  }

  private now(): string {
    return this.env.now().toISOString();
  }

  private meta(): [string, string, string] {
    const now = this.now();
    return [now, now, this.ctx.deviceId];
  }

  // ---------------------------------------------------------------- setup

  /** Copy a chart and a tax code file into the company (PLAN 3.1, 3.6). Only once per company. */
  installChart(
    companyId: string,
    chart: Chart,
    taxSets: readonly TaxCodeSet[],
  ): Promise<void> {
    return this.tx(companyId, async (db) => {
      const t = this.ctx.tenantId;
      await db.run(
        `INSERT INTO company_chart (id, tenant_id, company_id, chart_id, manifest, roles, report_map, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(this.env),
          t,
          companyId,
          chart.manifest.id,
          JSON.stringify(chart.manifest),
          JSON.stringify(chart.roles),
          JSON.stringify(chart.reportMap),
          ...this.meta(),
        ],
      );
      for (const a of chart.accounts) await this.insertChartAccount(db, companyId, a);
      for (const set of taxSets) {
        const codes = [...set.codes.values()].map((c) => ({
          ...c,
          rates: c.rates.map((r) => ({ from: r.from, rate: r.text })),
        }));
        await db.run(
          `INSERT INTO company_tax_codes (id, tenant_id, company_id, file_id, codes, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId(this.env),
            t,
            companyId,
            set.id,
            JSON.stringify(codes),
            ...this.meta(),
          ],
        );
      }
      await db.run(
        "INSERT INTO ledger_state (company_id, tenant_id, locked_until, chain_head, chain_seq) VALUES (?, ?, NULL, ?, 0)",
        [companyId, t, GENESIS_HASH],
      );
      await this.repo.logChange(
        db,
        companyId,
        "company_chart",
        companyId,
        1,
        "insert",
      );
      await this.repo.appendAuditIn(db, {
        companyId,
        action: "install_chart",
        entity: "company_chart",
        entityId: companyId,
        data: { chart: chart.manifest.id, taxCodes: taxSets.map((s) => s.id) },
      });
    });
  }

  private async insertChartAccount(db: Db, companyId: string, a: Chart["accounts"][number]): Promise<string> {
    const id = newId(this.env);
    await db.run(
      `INSERT INTO account (id, tenant_id, company_id, number, name, type, tax_code, auto, report_position, active, created_at, updated_at, origin_device)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, this.ctx.tenantId, companyId, a.number, a.name, a.type, a.taxCode ?? null, a.auto ? 1 : 0, a.reportPosition ?? null, a.active ? 1 : 0, ...this.meta()],
    );
    return id;
  }

  /**
   * `ctx` with an account for a role that came into the chart files after the company was set up
   * (its chart is a copy). With `save` the role, and its account if missing, are added to the
   * company's chart. Unchanged when the chart file doesn't know the role either.
   */
  async withRole(db: Db, companyId: string, ctx: PostingContext, role: string, charts: ReadonlyMap<string, Chart>, save: boolean): Promise<PostingContext> {
    if (ctx.chart.roles[role]) return ctx;
    const [row] = await db.all<Row>("SELECT chart_id FROM company_chart WHERE company_id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
    const file = charts.get(String(row?.chart_id));
    const account = file?.accounts.find((a) => a.number === file.roles[role]);
    if (!account) return ctx;
    const roles = { ...ctx.chart.roles, [role]: account.number };
    const accounts = new Map(ctx.chart.accounts);
    const missing = !accounts.has(account.number);
    if (missing)
      accounts.set(account.number, {
        number: account.number, name: account.name, type: account.type, auto: account.auto, active: account.active, ...(account.taxCode ? { taxCode: account.taxCode } : {}),
      });
    if (save) {
      if (missing) await this.repo.logChange(db, companyId, "account", await this.insertChartAccount(db, companyId, account), 1, "insert");
      const [r] = await db.all<Row>("UPDATE company_chart SET roles = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE company_id = ? AND tenant_id = ? RETURNING version", [
        JSON.stringify(roles), this.now(), this.ctx.deviceId, companyId, this.ctx.tenantId,
      ]);
      await this.repo.logChange(db, companyId, "company_chart", companyId, Number(r!.version), "update");
      await this.repo.appendAuditIn(db, { companyId, action: "add_chart_role", entity: "company_chart", entityId: companyId, data: { role, account: account.number, accountAdded: missing } });
    }
    return { ...ctx, chart: { accounts, roles } };
  }

  // ---------------------------------------------------------------- contacts (C18)

  /** Contacts with their number of bookings (posted and drafts), not lines. */
  parties(companyId: string): Promise<PartyRow[]> {
    return this.tx(companyId, async (db) => {
      const uses = new Map(
        (
          await db.all<Row>("SELECT party_id, count(DISTINCT entry_id) AS n FROM journal_line WHERE company_id = ? AND party_id IS NOT NULL GROUP BY party_id", [
            companyId,
          ])
        ).map((r) => [String(r.party_id), Number(r.n)]),
      );
      const rows = await db.all<Row>("SELECT * FROM party WHERE company_id = ? AND tenant_id = ? ORDER BY name", [companyId, this.ctx.tenantId]);
      return rows.map((r) => ({ ...partyOf(r), uses: uses.get(String(r.id)) ?? 0 }));
    });
  }

  /**
   * A new contact: only a master-data record. Its Personenkonto numbers are assigned when it is
   * first posted on a collective account (see assignPersonalAccounts); numbers sent are ignored.
   */
  async createParty(companyId: string, party: Omit<Party, "id">): Promise<string> {
    const id = newId(this.env);
    const problems = checkParty({ ...party, id });
    if (problems.length) throw new LedgerError(`invalid contact: ${problems.join(", ")}`);
    return this.tx(companyId, async (db) => {
      const nums: { debitorNo?: string; kreditorNo?: string } = {};
      await db.run(
        `INSERT INTO party (id, tenant_id, company_id, name, roles, iban, vat_id, email, address, debitor_no, kreditor_no, active, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          this.ctx.tenantId,
          companyId,
          party.name.trim(),
          JSON.stringify(party.roles),
          party.iban ?? null,
          party.vatId ?? null,
          party.email ?? null,
          party.address ?? null,
          nums.debitorNo ?? null,
          nums.kreditorNo ?? null,
          party.active === false ? 0 : 1,
          ...this.meta(),
        ],
      );
      await this.repo.logChange(db, companyId, "party", id, 1, "insert");
      await this.repo.appendAuditIn(db, { companyId, action: "create_party", entity: "party", entityId: id, data: { name: party.name, ...nums } });
      return id;
    });
  }

  /**
   * Change a contact's master data. Names, address, IBAN and roles can change at any time (the
   * bookings show the new name: they store only the contact's id); the Personenkonto numbers are
   * fixed once the contact has bookings. Preview writes nothing.
   */
  updateParty(
    companyId: string,
    id: string,
    next: Omit<Party, "id">,
    opts: { preview?: boolean } = {},
  ): Promise<{ ok: boolean; issues: string[]; changes: ConfigChange[] }> {
    return this.tx(companyId, async (db) => {
      const [row] = await db.all<Row>("SELECT * FROM party WHERE id = ? AND company_id = ? AND tenant_id = ?", [id, companyId, this.ctx.tenantId]);
      if (!row) throw new LedgerError("contact not found");
      const before = partyOf(row);
      const [u] = await db.all<Row>("SELECT count(*) AS n FROM journal_line WHERE party_id = ?", [id]);
      const inUse = Number(u?.n ?? 0) > 0;
      // The Personenkonto numbers are the system's (assigned at posting); input can't change them.
      const wanted: Party = { ...next, id, name: next.name.trim() };
      delete wanted.debitorNo;
      delete wanted.kreditorNo;
      if (before.debitorNo) wanted.debitorNo = before.debitorNo;
      if (before.kreditorNo) wanted.kreditorNo = before.kreditorNo;
      const issues = checkPartyChange(before, wanted, inUse);
      const changes = diffConfig(stripId(before), stripId(wanted));
      if (issues.length || opts.preview || changes.length === 0) return { ok: issues.length === 0, issues, changes };
      const r = await db.all<Row>(
        `UPDATE party SET name = ?, roles = ?, iban = ?, vat_id = ?, email = ?, address = ?, debitor_no = ?, kreditor_no = ?, active = ?,
           updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? RETURNING version`,
        [
          wanted.name,
          JSON.stringify(wanted.roles),
          wanted.iban ?? null,
          wanted.vatId ?? null,
          wanted.email ?? null,
          wanted.address ?? null,
          wanted.debitorNo ?? null,
          wanted.kreditorNo ?? null,
          wanted.active === false ? 0 : 1,
          this.now(),
          this.ctx.deviceId,
          id,
        ],
      );
      await this.repo.logChange(db, companyId, "party", id, Number(r[0]!.version), "update");
      await this.repo.appendAuditIn(db, { companyId, action: "update_party", entity: "party", entityId: id, data: { changes } });
      return { ok: true, issues: [], changes };
    });
  }

  /** Delete a contact that has no booking lines; otherwise deactivate it instead. */
  deleteParty(companyId: string, id: string): Promise<void> {
    return this.tx(companyId, async (db) => {
      const [row] = await db.all<Row>("SELECT name FROM party WHERE id = ? AND company_id = ? AND tenant_id = ?", [id, companyId, this.ctx.tenantId]);
      if (!row) throw new LedgerError("contact not found");
      const [u] = await db.all<Row>("SELECT count(*) AS n FROM journal_line WHERE party_id = ?", [id]);
      if (Number(u?.n ?? 0) > 0) throw new LedgerError("the contact has bookings and can't be deleted; deactivate it instead");
      const [d] = await db.all<Row>("SELECT (SELECT count(*) FROM document WHERE party_id = ?) + (SELECT count(*) FROM document_party WHERE party_id = ?) AS n", [id, id]);
      if (Number(d?.n ?? 0) > 0) throw new LedgerError("the contact has documents and can't be deleted; deactivate it instead");
      await db.run("DELETE FROM party WHERE id = ?", [id]);
      await this.repo.logChange(db, companyId, "party", id, 2, "delete");
      await this.repo.appendAuditIn(db, { companyId, action: "delete_party", entity: "party", entityId: id, data: { name: row.name } });
    });
  }

  private async usedPersonalNumbers(db: Db, companyId: string, except?: string): Promise<{ debitor: string[]; kreditor: string[] }> {
    const rows = await db.all<Row>("SELECT id, debitor_no, kreditor_no FROM party WHERE company_id = ?", [companyId]);
    const others = rows.filter((r) => String(r.id) !== except);
    return {
      debitor: others.map((r) => r.debitor_no).filter((x) => x != null).map(String),
      kreditor: others.map((r) => r.kreditor_no).filter((x) => x != null).map(String),
    };
  }

  /** Period lock: no postings or changes on or before `date`. */
  lockPeriod(companyId: string, date: IsoDate): Promise<void> {
    return this.tx(companyId, async (db) => {
      await db.run(
        "UPDATE ledger_state SET locked_until = ? WHERE company_id = ? AND tenant_id = ?",
        [date, companyId, this.ctx.tenantId],
      );
      await this.repo.appendAuditIn(db, {
        companyId,
        action: "lock_period",
        entity: "ledger_state",
        entityId: companyId,
        data: { lockedUntil: date },
      });
    });
  }

  /** Mark a fiscal year closed (the closing run itself comes in M5). Irreversible. */
  closeFiscalYear(companyId: string, start: IsoDate): Promise<void> {
    return this.tx(companyId, async (db) => {
      const rows = await db.all(
        "UPDATE fiscal_year SET status = 'closed', updated_at = ?, version = version + 1 WHERE company_id = ? AND start_date = ? AND status = 'open' RETURNING id",
        [this.now(), companyId, start],
      );
      if (rows.length !== 1)
        throw new LedgerError(`no open fiscal year starting ${start}`);
      await this.repo.appendAuditIn(db, {
        companyId,
        action: "close_fiscal_year",
        entity: "fiscal_year",
        entityId: String(rows[0]!.id),
        data: { start },
      });
    });
  }

  // ---------------------------------------------------------------- context

  async loadContext(
    db: Db,
    companyId: string,
  ): Promise<PostingContext & { lockedUntil?: IsoDate }> {
    const [company] = await db.all<Row>(
      "SELECT config FROM company WHERE id = ? AND tenant_id = ?",
      [companyId, this.ctx.tenantId],
    );
    if (!company) throw new LedgerError("company not found");
    const parsed = parseCompanyConfig(json(company.config), this.catalog);
    if (!parsed.ok)
      throw new LedgerError(
        `company configuration is invalid: ${parsed.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
      );
    const [chartRow] = await db.all<Row>(
      "SELECT roles FROM company_chart WHERE company_id = ?",
      [companyId],
    );
    if (!chartRow) throw new LedgerError("no chart installed for this company");
    const accounts = new Map<string, LedgerAccount>();
    for (const a of await db.all<Row>(
      "SELECT number, name, type, tax_code, auto, active FROM account WHERE company_id = ?",
      [companyId],
    )) {
      const acc: LedgerAccount = {
        number: String(a.number),
        name: String(a.name),
        type: a.type as LedgerAccount["type"],
        auto: bool(a.auto),
        active: bool(a.active),
      };
      if (a.tax_code) acc.taxCode = String(a.tax_code);
      accounts.set(acc.number, acc);
    }
    const chart: LedgerChart = {
      accounts,
      roles: json(chartRow.roles) as Record<string, string>,
    };
    const taxFiles = new Map<string, TaxCodeFile>();
    for (const t of await db.all<Row>(
      "SELECT file_id, codes FROM company_tax_codes WHERE company_id = ?",
      [companyId],
    )) {
      const codes = (
        json(t.codes) as {
          id: string;
          kind: string;
          inputRole?: string;
          outputRole?: string;
          rates: { from: string; rate: string }[];
        }[]
      ).map((c) => [
        c.id,
        {
          ...c,
          kind: c.kind as never,
          rates: c.rates.map((r) => ({
            from: r.from,
            rate: Rate.percent(r.rate),
          })),
        },
      ]);
      taxFiles.set(String(t.file_id), {
        id: String(t.file_id),
        codes: new Map(codes as never),
      });
    }
    const closed = await db.all<Row>(
      "SELECT start_date FROM fiscal_year WHERE company_id = ? AND status = 'closed'",
      [companyId],
    );
    const [state] = await db.all<Row>(
      "SELECT locked_until FROM ledger_state WHERE company_id = ?",
      [companyId],
    );
    const out: PostingContext = {
      config: parsed.value,
      chart,
      taxFiles,
      closedYears: new Set(closed.map((r) => String(r.start_date))),
    };
    if (state?.locked_until) out.lockedUntil = String(state.locked_until);
    return out;
  }

  /** The parsed configuration of a company. */
  async config(companyId: string): Promise<CompanyConfig> {
    return this.tx(
      companyId,
      async (db) => (await this.loadContext(db, companyId)).config,
    );
  }

  // ---------------------------------------------------------------- drafts and posting

  /** Save a draft (inbox). Drafts have no number and may be incomplete. */
  saveDraft(companyId: string, draft: EntryDraft): Promise<void> {
    return this.tx(companyId, async (db) => {
      await this.upsertDraftRow(db, companyId, draft);
      await this.repo.logChange(
        db,
        companyId,
        "journal_entry",
        draft.id,
        1,
        "insert",
      );
    });
  }

  /** Every contact on the lines must belong to this company (C18). */
  private async checkPartiesIn(db: Db, companyId: string, d: EntryDraft): Promise<void> {
    const ids = [...new Set(d.lines.map((l) => l.partyId).filter((x): x is string => !!x))];
    if (!ids.length) return;
    const found = await db.all<Row>(
      `SELECT id FROM party WHERE company_id = ? AND tenant_id = ? AND id IN (${ids.map(() => "?").join(", ")})`,
      [companyId, this.ctx.tenantId, ...ids],
    );
    if (found.length !== ids.length) throw new LedgerError("unknown contact on a booking line", [{ code: "party", message: "unknown contact" }]);
  }

  private async upsertDraftRow(
    db: Db,
    companyId: string,
    d: EntryDraft,
  ): Promise<void> {
    await this.checkPartiesIn(db, companyId, d);
    const [existing] = await db.all<Row>(
      "SELECT status FROM journal_entry WHERE id = ? AND company_id = ?",
      [d.id, companyId],
    );
    const draftJson = JSON.stringify({
      ...d,
      lines: d.lines.map((l) => ({ ...l, amount: l.amount.cents.toString() })),
    });
    if (existing) {
      if (existing.status !== "draft")
        throw new LedgerError("entry is already posted");
      await db.run(
        "UPDATE journal_entry SET entry_date = ?, text = ?, draft = ?, updated_at = ?, version = version + 1 WHERE id = ?",
        [d.date, d.text, draftJson, this.now(), d.id],
      );
      return;
    }
    await db.run(
      `INSERT INTO journal_entry (id, tenant_id, company_id, status, entry_date, text, source_module, document_ids, draft, created_at, updated_at, origin_device)
       VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.id,
        this.ctx.tenantId,
        companyId,
        d.date,
        d.text,
        d.source?.module ?? null,
        JSON.stringify(d.documentIds ?? []),
        draftJson,
        ...this.meta(),
      ],
    );
  }

  /** Check a draft with the core and post it: next number, hash chain, change log, audit. */
  post(companyId: string, draft: EntryDraft): Promise<StoredEntry> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const ctx = await this.loadContext(db, companyId);
      return this.postIn(db, companyId, draft, ctx);
    });
  }

  /** Saves or posts a new entry inside a transaction that holds the ledger lock. */
  async createIn(db: Db, companyId: string, draft: EntryDraft, as: "draft" | "posted", ctx: PostingContext): Promise<void> {
    if (as === "posted") return void (await this.postIn(db, companyId, draft, ctx));
    await this.upsertDraftRow(db, companyId, draft);
    await this.repo.logChange(db, companyId, "journal_entry", draft.id, 1, "insert");
  }

  /** Posts saved drafts, oldest first; all or none. A refusal names the draft. */
  postDrafts(companyId: string, ids: readonly string[]): Promise<StoredEntry[]> {
    return this.locked(companyId, async (db, ctx) => {
      const wanted = [...new Set(ids)];
      if (wanted.length === 0) throw new RangeError("no drafts selected");
      const rows = await db.all<Row>(
        `SELECT draft FROM journal_entry WHERE company_id = ? AND tenant_id = ? AND status = 'draft' AND id IN (${wanted.map(() => "?").join(", ")}) ORDER BY entry_date, id`,
        [companyId, this.ctx.tenantId, ...wanted],
      );
      if (rows.length !== wanted.length) throw new LedgerError("draft not found");
      const out: StoredEntry[] = [];
      for (const r of rows) {
        const d = draftFromJson(json(r.draft));
        const prepared = prepareEntry(d, ctx);
        if (!prepared.ok)
          throw new LedgerError(`draft ${d.date} ${d.text} refused`, [
            { code: "draft_refused", message: `nothing was posted; the draft of ${d.date} (${d.text}) is refused`, params: { date: d.date, text: d.text } },
            ...prepared.issues,
          ]);
        out.push(await this.postIn(db, companyId, d, ctx));
      }
      return out;
    });
  }

  /**
   * Bookings the bank import made by itself that no one has touched since and that may still go
   * (GobdPolicy): still a draft as created, or posted and changeable. By version, so any edit counts.
   */
  async untouchedImportsIn(db: Db, companyId: string, ctx: PostingContext): Promise<Map<string, "draft" | "posted">> {
    const rows = await db.all<Row>(
      `SELECT e.id, e.status, e.hash, e.entry_date, e.number, f.start_date, f.end_date, f.label
         FROM bank_transaction t
         JOIN journal_entry e ON e.id = t.entry_id
         LEFT JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
        WHERE t.company_id = ? AND t.tenant_id = ? AND t.auto_entry = t.entry_id
          AND ((e.status = 'draft' AND e.version = 1) OR (e.status = 'posted' AND e.version = 2))
          AND NOT EXISTS (SELECT 1 FROM entry_category c WHERE c.entry_id = e.id)
          AND NOT EXISTS (SELECT 1 FROM document_link d WHERE d.entry_id = e.id AND d.removed_at IS NULL)`,
      [companyId, this.ctx.tenantId],
    );
    const out = new Map<string, "draft" | "posted">();
    for (const r of rows) {
      if (r.status === "draft") out.set(String(r.id), "draft");
      else if (
        GobdPolicy.canChange(
          {
            date: String(r.entry_date), number: Number(r.number), fiscalYear: { start: String(r.start_date), end: String(r.end_date), label: String(r.label) },
            ...(r.hash == null ? {} : { hash: String(r.hash) }),
          },
          policyOf(ctx),
        ).allowed
      )
        out.set(String(r.id), "posted");
    }
    return out;
  }

  /** Runs `fn` while no one else can post for this company. */
  locked<T>(companyId: string, fn: (db: Db, ctx: PostingContext) => Promise<T>): Promise<T> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      return fn(db, await this.loadContext(db, companyId));
    });
  }

  /** Bank transactions of a booking that is reversed, deleted (`to` null: open again) or replaced. */
  private async moveBankLink(db: Db, companyId: string, from: string, to: string | null): Promise<void> {
    const rows = await db.all<Row>(
      "UPDATE bank_transaction SET entry_id = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE entry_id = ? AND company_id = ? AND tenant_id = ? RETURNING id, version",
      [to, this.now(), this.ctx.deviceId, from, companyId, this.ctx.tenantId],
    );
    for (const r of rows) await this.repo.logChange(db, companyId, "bank_transaction", String(r.id), Number(r.version), "update");
  }

  /**
   * Documents follow their booking: a deleted one loses them (`to` null, the record stays), a
   * corrected one (Storno + new) hands them on and keeps them.
   */
  private async moveDocuments(db: Db, companyId: string, from: string, to: string | null): Promise<void> {
    const p = [from, companyId, this.ctx.tenantId];
    if (to === null) {
      const gone = await db.all<Row>("UPDATE document_link SET removed_at = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE entry_id = ? AND company_id = ? AND tenant_id = ? AND removed_at IS NULL RETURNING id, version", [this.now(), this.now(), this.ctx.deviceId, ...p]);
      for (const r of gone) await this.repo.logChange(db, companyId, "document_link", String(r.id), Number(r.version), "update");
      return;
    }
    for (const r of await db.all<Row>("SELECT document_id FROM document_link WHERE entry_id = ? AND company_id = ? AND tenant_id = ? AND removed_at IS NULL ORDER BY id", p)) {
      const id = newId(this.env);
      await db.run("INSERT INTO document_link (id, tenant_id, company_id, document_id, entry_id, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
        id, this.ctx.tenantId, companyId, String(r.document_id), to, ...this.meta(),
      ]);
      await this.repo.logChange(db, companyId, "document_link", id, 1, "insert");
    }
    await this.requireArchived(db, companyId, to);
  }

  /** A booking in the hash chain keeps its documents in the archive, never only as a link to a file outside (F2c). */
  private async requireArchived(db: Db, companyId: string, entryId: string): Promise<void> {
    const [d] = await db.all<Row>(
      `SELECT d.name FROM document_link l JOIN document d ON d.id = l.document_id JOIN journal_entry e ON e.id = l.entry_id
        WHERE l.entry_id = ? AND l.company_id = ? AND l.removed_at IS NULL AND d.archived = 0 AND e.hash IS NOT NULL LIMIT 1`,
      [entryId, companyId],
    );
    if (!d) return;
    const message = `the document ${String(d.name)} is only linked and has no copy in the archive yet`;
    throw new LedgerError(message, [{ code: "doc_not_archived", message, params: { name: String(d.name) } }]);
  }

  private async postIn(db: Db, companyId: string, draft: EntryDraft, ctx: PostingContext): Promise<StoredEntry> {
    const r = prepareEntry(draft, ctx);
    if (!r.ok)
      throw new LedgerError(
        `entry refused: ${r.issues.map((i) => i.message).join("; ")}`,
        r.issues,
      );
    await this.upsertDraftRow(db, companyId, draft);
    return this.writePosted(db, companyId, r.value, ctx);
  }

  /** Storno of a posted entry, posted as a new entry that links to the original. */
  reverse(
    companyId: string,
    entryId: string,
    opts: { id?: string; date: IsoDate; text?: string },
  ): Promise<StoredEntry> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const ctx = await this.loadContext(db, companyId);
      const reversal = await this.reverseIn(db, companyId, entryId, opts, ctx);
      await this.moveBankLink(db, companyId, entryId, null);
      return reversal;
    });
  }

  private async reverseIn(
    db: Db,
    companyId: string,
    entryId: string,
    opts: { id?: string; date: IsoDate; text?: string },
    ctx: PostingContext,
  ): Promise<StoredEntry> {
    const original = await this.readEntry(db, companyId, entryId);
    if (!original || original.status !== "posted")
      throw new LedgerError("only posted entries can be reversed");
    const [done] = await db.all<Row>(
      "SELECT id FROM journal_entry WHERE reverses = ? AND status = 'posted'",
      [entryId],
    );
    const r = reverseEntry(
      original,
      {
        id: opts.id ?? newId(this.env),
        date: opts.date,
        alreadyReversed: !!done,
        ...(opts.text ? { text: opts.text } : {}),
      },
      ctx,
    );
    if (!r.ok)
      throw new LedgerError(
        `Storno refused: ${r.issues.map((i) => i.message).join("; ")}`,
        r.issues,
      );
    await db.run(
      `INSERT INTO journal_entry (id, tenant_id, company_id, status, entry_date, text, reverses, document_ids, created_at, updated_at, origin_device)
       VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.value.id,
        this.ctx.tenantId,
        companyId,
        r.value.date,
        r.value.text,
        entryId,
        JSON.stringify(r.value.documentIds),
        ...this.meta(),
      ],
    );
    return this.writePosted(db, companyId, r.value, ctx);
  }

  /** Serialises postings per company (Postgres row lock; SQLite has one writer anyway). */
  async lockLedger(
    db: Db,
    companyId: string,
  ): Promise<{ head: string; seq: number }> {
    const lock = db.dialect === "pg" ? " FOR UPDATE" : "";
    const [state] = await db.all<Row>(
      `SELECT chain_head, chain_seq FROM ledger_state WHERE company_id = ?${lock}`,
      [companyId],
    );
    if (!state) throw new LedgerError("no chart installed for this company");
    return { head: String(state.chain_head), seq: Number(state.chain_seq) };
  }

  private async writePosted(
    db: Db,
    companyId: string,
    p: PreparedEntry,
    ctx: PostingContext,
  ): Promise<StoredEntry> {
    const fy = p.fiscalYear;
    await db.run(
      `INSERT INTO fiscal_year (id, tenant_id, company_id, start_date, end_date, label, created_at, updated_at, origin_device)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (company_id, start_date) DO NOTHING`,
      [
        newId(this.env),
        this.ctx.tenantId,
        companyId,
        fy.start,
        fy.end,
        fy.label,
        ...this.meta(),
      ],
    );
    const [counter] = await db.all<Row>(
      `INSERT INTO sequence_counter (company_id, tenant_id, fiscal_year_start, last_number) VALUES (?, ?, ?, 1)
       ON CONFLICT (company_id, fiscal_year_start) DO UPDATE SET last_number = sequence_counter.last_number + 1
       RETURNING last_number`,
      [companyId, this.ctx.tenantId, fy.start],
    );
    const number = Number(counter!.last_number);
    const { head, seq } = await this.lockLedger(db, companyId);
    const mode = ctx.config.gobdMode;
    const posted = postEntry(
      p,
      {
        number,
        postedAt: this.now(),
        mode,
        prevHash: head,
        ...(this.ctx.userId ? { postedBy: this.ctx.userId } : {}),
      },
      this.hasher,
    );

    await this.insertLines(db, companyId, p.id, p.lines);
    const chained = posted.hash !== undefined;
    await db.run(
      `UPDATE journal_entry SET status = 'posted', fiscal_year_start = ?, number = ?, entry_date = ?, text = ?, draft = NULL,
         posted_at = ?, posted_by = ?, chain_seq = ?, prev_hash = ?, hash = ?, updated_at = ?, version = version + 1
       WHERE id = ? AND company_id = ?`,
      [
        fy.start,
        number,
        p.date,
        p.text,
        posted.postedAt,
        posted.postedBy ?? null,
        chained ? seq + 1 : null,
        posted.prevHash ?? null,
        posted.hash ?? null,
        this.now(),
        p.id,
        companyId,
      ],
    );
    if (chained)
      await db.run(
        "UPDATE ledger_state SET chain_head = ?, chain_seq = ? WHERE company_id = ?",
        [posted.hash!, seq + 1, companyId],
      );
    await this.repo.logChange(
      db,
      companyId,
      "journal_entry",
      p.id,
      2,
      "update",
    );
    await this.repo.appendAuditIn(db, {
      companyId,
      action: p.reverses ? "reverse" : "post",
      entity: "journal_entry",
      entityId: p.id,
      data: { number, fiscalYear: fy.label, reverses: p.reverses ?? null },
    });
    await this.assignPersonalAccounts(db, companyId, p.lines, ctx.chart.roles);
    await this.requireArchived(db, companyId, p.id);
    return { ...posted, status: "posted" };
  }

  /**
   * Lazy Personenkonten (C18): a contact gets its Debitor or Kreditor number the first time it is
   * posted on a collective account (Forderungen / Verbindlichkeiten, by role). The next free number
   * of the chart's range; fixed from then on. Contacts on other lines (paid at once) get none.
   */
  private async assignPersonalAccounts(
    db: Db,
    companyId: string,
    lines: readonly { account: string; partyId?: string | undefined }[],
    roles: Readonly<Record<string, string>>,
  ): Promise<void> {
    const need = personalAccountsNeeded(lines, roles);
    if (need.size === 0) return;
    const [c] = await db.all<Row>("SELECT manifest FROM company_chart WHERE company_id = ?", [companyId]);
    const ranges = (json(c?.manifest) as { personalAccounts?: PersonalAccountRanges } | null)?.personalAccounts;
    if (!ranges) return;
    const used = await this.usedPersonalNumbers(db, companyId);
    for (const [partyId, kinds] of need) {
      const [row] = await db.all<Row>("SELECT debitor_no, kreditor_no FROM party WHERE id = ? AND company_id = ?", [partyId, companyId]);
      if (!row) continue;
      const set: Partial<Record<"debitor_no" | "kreditor_no", string>> = {};
      for (const kind of kinds) {
        const col = kind === "debitor" ? "debitor_no" : "kreditor_no";
        if (row[col] != null) continue;
        const n = nextPersonalNumber(ranges[kind], used[kind]);
        if (!n) throw new LedgerError(`no free ${kind} number left in ${ranges[kind].from}–${ranges[kind].to}`);
        used[kind].push(n);
        set[col] = n;
      }
      const cols = Object.keys(set) as ("debitor_no" | "kreditor_no")[];
      if (cols.length === 0) continue;
      const r = await db.all<Row>(
        `UPDATE party SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? RETURNING version`,
        [...cols.map((k) => set[k]!), this.now(), this.ctx.deviceId, partyId],
      );
      await this.repo.logChange(db, companyId, "party", partyId, Number(r[0]!.version), "update");
      await this.repo.appendAuditIn(db, { companyId, action: "assign_personal_account", entity: "party", entityId: partyId, data: set });
    }
  }

  private async insertLines(
    db: Db,
    companyId: string,
    entryId: string,
    lines: readonly JournalLine[],
  ): Promise<void> {
    let n = 0;
    for (const l of lines)
      await db.run(
        `INSERT INTO journal_line (id, tenant_id, company_id, entry_id, line_no, account, side, amount, kind, tax_code, tax_rate, tax_base,
           text, party_id, contract_ref, object_id, cost_category, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(this.env),
          this.ctx.tenantId,
          companyId,
          entryId,
          ++n,
          l.account,
          l.side,
          l.amount.cents.toString(),
          l.kind,
          l.taxCode ?? null,
          l.taxRate ?? null,
          l.taxBase?.cents.toString() ?? null,
          l.text ?? null,
          l.partyId ?? null,
          l.contractRef ?? null,
          l.objectId ?? null,
          l.costCategory ?? null,
          ...this.meta(),
        ],
      );
  }

  // ---------------------------------------------------------------- relaxed mode changes

  /** Ids of entries that have been reversed (a posted Storno points to them). */
  private async reversedIn(db: Db, companyId: string): Promise<Set<string>> {
    const rows = await db.all<Row>("SELECT reverses FROM journal_entry WHERE company_id = ? AND status = 'posted' AND reverses IS NOT NULL", [companyId]);
    return new Set(rows.map((r) => String(r.reverses)));
  }

  /** The posted Storno of an entry, if it has one. */
  reversalOf(companyId: string, id: string): Promise<{ id: string; number: number; fiscalYear: string } | undefined> {
    return this.tx(companyId, async (db) => {
      const [r] = await db.all<Row>(
        `SELECT e.id, e.number, f.label FROM journal_entry e JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
         WHERE e.company_id = ? AND e.reverses = ? AND e.status = 'posted'`,
        [companyId, id],
      );
      return r ? { id: String(r.id), number: Number(r.number), fiscalYear: String(r.label) } : undefined;
    });
  }

  /**
   * Which of these posted entries may be changed in place now. GobdPolicy decides (strict mode,
   * closed years, locked periods); reversed entries and Stornos are never changed. The screens
   * only show what this returns: they never check the mode themselves.
   */
  editableIds(companyId: string, entries: readonly StoredEntry[]): Promise<Set<string>> {
    return this.tx(companyId, async (db) => {
      const ctx = await this.loadContext(db, companyId);
      const policy = policyOf(ctx);
      const reversed = await this.reversedIn(db, companyId);
      return new Set(
        entries.filter((e) => e.status === "posted" && !e.reverses && !reversed.has(e.id) && GobdPolicy.canChange(e, policy).allowed).map((e) => e.id),
      );
    });
  }

  /** GoBD relaxed: change a posted entry. The number stays; double entry is checked again. */
  updatePosted(companyId: string, draft: EntryDraft): Promise<StoredEntry> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const ctx = await this.loadContext(db, companyId);
      return this.updateIn(db, companyId, draft, ctx);
    });
  }

  private async updateIn(db: Db, companyId: string, draft: EntryDraft, ctx: PostingContext): Promise<StoredEntry> {
    {
      const old = await this.readEntry(db, companyId, draft.id);
      if (!old || old.status !== "posted")
        throw new LedgerError("entry not found");
      this.allowChange(old, ctx);
      await this.checkPartiesIn(db, companyId, draft);
      const r = prepareEntry(draft, ctx);
      if (!r.ok)
        throw new LedgerError(
          `entry refused: ${r.issues.map((i) => i.message).join("; ")}`,
          r.issues,
        );
      if (r.value.fiscalYear.start !== old.fiscalYear.start)
        throw new LedgerError(
          "an entry can't move to another fiscal year; reverse it and post a new one",
        );
      if (old.reverses || (await this.reversedIn(db, companyId)).has(old.id))
        throw new LedgerError(`booking ${old.fiscalYear.label}/${old.number} is reversed or a Storno and can't be changed`, [
          { code: "already_reversed", message: `booking ${old.fiscalYear.label}/${old.number} is reversed or a Storno and can't be changed` },
        ]);
      await db.run("DELETE FROM journal_line WHERE entry_id = ?", [old.id]);
      await this.insertLines(db, companyId, old.id, r.value.lines);
      await this.assignPersonalAccounts(db, companyId, r.value.lines, ctx.chart.roles);
      await db.run(
        "UPDATE journal_entry SET entry_date = ?, text = ?, updated_at = ?, version = version + 1 WHERE id = ?",
        [r.value.date, r.value.text, this.now(), old.id],
      );
      await this.repo.logChange(
        db,
        companyId,
        "journal_entry",
        old.id,
        3,
        "update",
      );
      await this.repo.appendAuditIn(db, {
        companyId,
        action: "edit_posted",
        entity: "journal_entry",
        entityId: old.id,
        data: {
          number: old.number,
          fiscalYear: old.fiscalYear.label,
          before: summary(old),
          after: summary(r.value),
        },
      });
      return {
        ...old,
        date: r.value.date,
        text: r.value.text,
        lines: r.value.lines,
      };
    }
  }

  /** GoBD relaxed: delete a posted entry. Its number is never reused (a visible gap). */
  deletePosted(companyId: string, entryId: string): Promise<void> {
    return this.locked(companyId, (db, ctx) => this.deletePostedIn(db, companyId, entryId, ctx));
  }

  async deletePostedIn(db: Db, companyId: string, entryId: string, ctx: PostingContext): Promise<void> {
    const old = await this.readEntry(db, companyId, entryId);
    if (!old || old.status !== "posted")
      throw new LedgerError("entry not found");
    this.allowChange(old, ctx);
    await db.run(
      "UPDATE journal_entry SET status = 'deleted', updated_at = ?, version = version + 1 WHERE id = ?",
      [this.now(), entryId],
    );
    await db.run("DELETE FROM journal_line WHERE entry_id = ?", [entryId]);
    await this.moveBankLink(db, companyId, entryId, null);
    await this.moveDocuments(db, companyId, entryId, null);
    await this.repo.logChange(
      db,
      companyId,
      "journal_entry",
      entryId,
      3,
      "delete",
    );
    await this.repo.appendAuditIn(db, {
      companyId,
      action: "delete_posted",
      entity: "journal_entry",
      entityId: entryId,
      data: {
        number: old.number,
        fiscalYear: old.fiscalYear.label,
        entry: summary(old),
      },
    });
  }

  private allowChange(entry: PostedEntry, ctx: PostingContext): void {
    const d = GobdPolicy.canChange(entry, policyOf(ctx));
    if (!d.allowed) throw new LedgerError(d.reason);
  }

  // ---------------------------------------------------------------- reading

  /** The company's accounts (its chart copy) in number order, plus its role map. */
  chart(companyId: string): Promise<{ accounts: LedgerAccount[]; roles: Record<string, string> }> {
    return this.tx(companyId, async (db) => {
      const c = (await this.loadContext(db, companyId)).chart;
      return {
        accounts: [...c.accounts.values()].sort((a, b) =>
          a.number.length - b.number.length || (a.number < b.number ? -1 : a.number > b.number ? 1 : 0),
        ),
        roles: { ...c.roles },
      };
    });
  }

  // ---------------------------------------------------------------- chart of accounts (B2, A11)

  /** The company's chart for the chart screen: every account with whether it is in use and its roles. */
  chartTable(companyId: string): Promise<ChartTable> {
    return this.tx(companyId, (db) => this.chartTableIn(db, companyId));
  }

  private async chartTableIn(db: Db, companyId: string): Promise<ChartTable> {
    const [c] = await db.all<Row>("SELECT chart_id, manifest, roles, report_map FROM company_chart WHERE company_id = ? AND tenant_id = ?", [
      companyId,
      this.ctx.tenantId,
    ]);
    if (!c) throw new LedgerError("company has no chart");
    const manifest = json(c.manifest) as { number_length?: number; numberLength?: number; layouts?: Record<string, string>; groups?: { prefix: string; name: Record<string, string> }[] };
    const roles = json(c.roles) as Record<string, string>;
    const rangeOf = rangePositions(c.report_map);
    const used = new Set(
      (
        await db.all<Row>(
          `SELECT DISTINCT l.account FROM journal_line l JOIN journal_entry e ON e.id = l.entry_id
           WHERE l.company_id = ? AND e.status = 'posted'`,
          [companyId],
        )
      ).map((r) => String(r.account)),
    );
    const rows = await db.all<Row>(
      "SELECT number, name, type, tax_code, auto, report_position, active, color FROM account WHERE company_id = ? AND tenant_id = ?",
      [companyId, this.ctx.tenantId],
    );
    const accounts = rows
      .map((a) => ({
        number: String(a.number),
        name: String(a.name),
        type: a.type as AccountRecord["type"],
        taxCode: a.tax_code == null ? null : String(a.tax_code),
        auto: Number(a.auto) === 1,
        reportPosition: a.report_position == null ? null : String(a.report_position),
        active: Number(a.active) === 1,
        color: a.color == null ? null : String(a.color),
        used: used.has(String(a.number)),
        position: a.report_position == null ? rangeOf(String(a.number)) : String(a.report_position),
        roles: Object.entries(roles)
          .filter(([, n]) => n === String(a.number))
          .map(([r]) => r)
          .sort(),
      }))
      .sort((a, b) => a.number.length - b.number.length || (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
    return {
      chartId: String(c.chart_id),
      numberLength: Number(manifest.number_length ?? manifest.numberLength ?? 0),
      layouts: manifest.layouts ?? {},
      groups: manifest.groups ?? [],
      accounts,
    };
  }

  /**
   * Add an account or change one (`create` decides), after the core checks. `positions` are the
   * report positions of the chart's layouts (from packages/data). Preview writes nothing.
   */
  saveAccount(
    companyId: string,
    input: AccountRecord,
    opts: { create: boolean; positions: ReadonlySet<string>; preview?: boolean },
  ): Promise<{ ok: boolean; issues: ConfigIssue[]; changes: ConfigChange[] }> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const table = await this.chartTableIn(db, companyId);
      const stored = table.accounts.find((a) => a.number === input.number);
      if (!opts.create && !stored) throw new LedgerError(`unknown account ${input.number}`);
      const ctx = await this.loadContext(db, companyId);
      const [chart] = await db.all<Row>("SELECT report_map FROM company_chart WHERE company_id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      const taxCodes = new Set<string>();
      for (const f of ctx.taxFiles.values()) for (const code of f.codes.keys()) taxCodes.add(code);
      const existing: AccountRecord | undefined =
        opts.create || !stored
          ? undefined
          : {
              number: stored.number,
              name: stored.name,
              type: stored.type,
              taxCode: stored.taxCode,
              auto: stored.auto,
              reportPosition: stored.reportPosition,
              active: stored.active,
              color: stored.color ?? null,
            };
      const issues = checkAccount(input, {
        ...(existing ? { existing } : {}),
        numbers: new Set(table.accounts.map((a) => a.number)),
        numberLength: table.numberLength,
        used: stored?.used ?? false,
        roles: stored?.roles ?? [],
        taxCodes,
        positions: opts.positions,
        rangePosition: rangePositions(chart!.report_map)(input.number),
      });
      const changes = diffConfig(existing ?? {}, { ...input, color: input.color ?? null });
      if (issues.length || opts.preview || changes.length === 0) return { ok: issues.length === 0, issues, changes };
      const vals = [input.name, input.type, input.taxCode, input.auto ? 1 : 0, input.reportPosition, input.active ? 1 : 0, input.color ?? null];
      let id: string;
      let version: number;
      if (opts.create) {
        id = newId(this.env);
        version = 1;
        await db.run(
          `INSERT INTO account (id, tenant_id, company_id, number, name, type, tax_code, auto, report_position, active, color, created_at, updated_at, origin_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, this.ctx.tenantId, companyId, input.number, ...vals, ...this.meta()],
        );
      } else {
        const r = await db.all<Row>(
          `UPDATE account SET name = ?, type = ?, tax_code = ?, auto = ?, report_position = ?, active = ?, color = ?, updated_at = ?,
             version = version + 1, origin_device = ? WHERE company_id = ? AND tenant_id = ? AND number = ? RETURNING id, version`,
          [...vals, this.now(), this.ctx.deviceId, companyId, this.ctx.tenantId, input.number],
        );
        id = String(r[0]!.id);
        version = Number(r[0]!.version);
      }
      await this.repo.logChange(db, companyId, "account", id, version, opts.create ? "insert" : "update");
      await this.repo.appendAuditIn(db, {
        companyId,
        action: opts.create ? "add_account" : "update_account",
        entity: "account",
        entityId: id,
        data: { number: input.number, changes },
      });
      return { ok: true, issues: [], changes };
    });
  }

  /** Earliest and latest booking date (posted and drafts) and the closed years, for the fiscal year list. */
  entryDateRange(companyId: string): Promise<{ first: IsoDate | null; last: IsoDate | null; closed: IsoDate[] }> {
    return this.tx(companyId, async (db) => {
      const closed = (await this.loadContext(db, companyId)).closedYears;
      const [r] = await db.all<Row>("SELECT min(entry_date) AS a, max(entry_date) AS b FROM journal_entry WHERE company_id = ? AND tenant_id = ?", [
        companyId,
        this.ctx.tenantId,
      ]);
      return {
        first: r?.a == null ? null : (String(r.a) as IsoDate),
        last: r?.b == null ? null : (String(r.b) as IsoDate),
        closed: [...(closed ?? [])],
      };
    });
  }

  // ---------------------------------------------------------------- tax codes (PLAN 3.6, A11)

  /** The company's tax code files with every code's rate periods, and the last posting date (locks). */
  taxCodeTable(companyId: string): Promise<{ files: TaxCodeFileRow[]; postedUntil: string | null }> {
    return this.tx(companyId, async (db) => {
      const files = (
        await db.all<Row>("SELECT file_id, codes FROM company_tax_codes WHERE company_id = ? AND tenant_id = ? ORDER BY file_id", [
          companyId,
          this.ctx.tenantId,
        ])
      ).map((r) => ({ fileId: String(r.file_id), codes: json(r.codes) as TaxCodeRow[] }));
      const [m] = await db.all<Row>("SELECT max(entry_date) AS d FROM journal_entry WHERE company_id = ? AND status = 'posted'", [companyId]);
      return { files, postedUntil: m?.d == null ? null : String(m.d) };
    });
  }

  /** Replace a code's rate periods ("neuer Satz ab …") after the core checks; preview writes nothing. */
  setTaxRates(
    companyId: string,
    fileId: string,
    code: string,
    rates: RatePeriod[],
    opts: { preview?: boolean } = {},
  ): Promise<{ ok: boolean; issues: ConfigIssue[]; changes: ConfigChange[] }> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const [row] = await db.all<Row>("SELECT id, codes FROM company_tax_codes WHERE company_id = ? AND tenant_id = ? AND file_id = ?", [
        companyId,
        this.ctx.tenantId,
        fileId,
      ]);
      const codes = row ? (json(row.codes) as TaxCodeRow[]) : [];
      const c = codes.find((x) => x.id === code);
      if (!row || !c) throw new LedgerError(`unknown tax code ${fileId}/${code}`);
      const [m] = await db.all<Row>("SELECT max(entry_date) AS d FROM journal_entry WHERE company_id = ? AND status = 'posted'", [companyId]);
      const until = m?.d == null ? null : String(m.d);
      const clean = rates.map((r) => ({ from: r.from, rate: r.rate }));
      const issues = checkRatePeriods(c.rates, clean, until);
      const changes = diffConfig({ rates: c.rates }, { rates: clean });
      if (issues.length || opts.preview || changes.length === 0) return { ok: issues.length === 0, issues, changes };
      c.rates = clean;
      const r = await db.all<Row>(
        "UPDATE company_tax_codes SET codes = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? RETURNING version",
        [JSON.stringify(codes), this.now(), this.ctx.deviceId, String(row.id)],
      );
      await this.repo.logChange(db, companyId, "company_tax_codes", String(row.id), Number(r[0]!.version), "update");
      await this.repo.appendAuditIn(db, {
        companyId,
        action: "update_tax_rates",
        entity: "company_tax_codes",
        entityId: String(row.id),
        data: { file: fileId, code, changes },
      });
      return { ok: true, issues: [], changes };
    });
  }

  /** The tax codes of the company's tax code files. */
  taxCodes(companyId: string): Promise<TaxCodeDef[]> {
    return this.tx(companyId, async (db) => {
      const out: TaxCodeDef[] = [];
      for (const f of (await this.loadContext(db, companyId)).taxFiles.values())
        out.push(...f.codes.values());
      return out;
    });
  }

  /** Run the core checks on a draft without writing anything (booking dialog preview). */
  preview(companyId: string, draft: EntryDraft): Promise<LedgerResult<PreparedEntry>> {
    return this.tx(companyId, async (db) =>
      prepareEntry(draft, await this.loadContext(db, companyId)),
    );
  }

  /** Saved drafts (not posted), newest date first. */
  listDrafts(companyId: string): Promise<EntryDraft[]> {
    return this.tx(companyId, async (db) => {
      const rows = await db.all<Row>(
        "SELECT draft FROM journal_entry WHERE company_id = ? AND status = 'draft' ORDER BY entry_date DESC, id DESC",
        [companyId],
      );
      return rows.map((r) => draftFromJson(json(r.draft)));
    });
  }

  /** Discard a draft; its bank transaction is open again. Posted entries are never touched here. */
  deleteDraft(companyId: string, id: string): Promise<void> {
    return this.locked(companyId, (db) => this.deleteDraftIn(db, companyId, id));
  }

  async deleteDraftIn(db: Db, companyId: string, id: string): Promise<void> {
    const own = await db.all("SELECT id FROM journal_entry WHERE id = ? AND company_id = ? AND status = 'draft'", [id, companyId]);
    if (own.length === 1) {
      await db.run("DELETE FROM entry_category WHERE entry_id = ? AND company_id = ?", [id, companyId]);
      await this.moveBankLink(db, companyId, id, null);
      // the draft row goes away, so its links do too; the documents stay
      for (const r of await db.all<Row>("DELETE FROM document_link WHERE entry_id = ? AND company_id = ? RETURNING id, version", [id, companyId]))
        await this.repo.logChange(db, companyId, "document_link", String(r.id), Number(r.version) + 1, "delete");
    }
    const rows = await db.all(
      "DELETE FROM journal_entry WHERE id = ? AND company_id = ? AND status = 'draft' RETURNING id",
      [id, companyId],
    );
    if (rows.length !== 1) throw new LedgerError("draft not found");
    await this.repo.logChange(db, companyId, "journal_entry", id, 2, "delete");
  }

  // ---------------------------------------------------------------- company settings (A11, PLAN 3.13)

  /** The company's configuration as stored (company.yaml shape), its version and the locked settings. */
  rawConfig(
    companyId: string,
  ): Promise<{ config: Record<string, unknown>; version: number; locks: ConfigLock[]; postedUntil: IsoDate | null }> {
    return this.tx(companyId, async (db) => {
      const [c] = await db.all<Row>("SELECT config, version FROM company WHERE id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      const ctx = await this.loadContext(db, companyId);
      const facts = await this.lockFacts(db, companyId, ctx);
      return {
        config: json(c!.config) as Record<string, unknown>,
        version: Number(c!.version),
        locks: configLocks(ctx.config, facts),
        postedUntil: facts.postedUntil ?? null,
      };
    });
  }

  private async lockFacts(db: Db, companyId: string, ctx: PostingContext & { closedYears?: ReadonlySet<IsoDate> }) {
    const [m] = await db.all<Row>("SELECT max(entry_date) AS d FROM journal_entry WHERE company_id = ? AND status = 'posted'", [companyId]);
    const today = this.now().slice(0, 10) as IsoDate;
    const fy = fiscalYearOf(ctx.config.fiscalYear, today);
    const banks = await db.all<Row>("SELECT DISTINCT bank_id FROM bank_transaction WHERE company_id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
    return {
      usedBanks: banks.map((b) => String(b.bank_id)),
      ...(m?.d ? { postedUntil: String(m.d) as IsoDate } : {}),
      currentYearClosed: ctx.closedYears?.has(fy.start) ?? false,
    };
  }

  /**
   * Replaces the configuration after the same checks as the file import, plus the locks the
   * books impose. With `preview` nothing is saved. A save without changes writes nothing (no
   * audit entry). `expectedVersion` guards against overwriting someone else's change.
   */
  updateConfig(
    companyId: string,
    raw: unknown,
    opts: { expectedVersion: number; preview?: boolean },
  ): Promise<{ ok: boolean; changes: ConfigChange[]; issues: ConfigIssue[]; version: number }> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const [c] = await db.all<Row>("SELECT config, version FROM company WHERE id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      const version = Number(c!.version);
      if (version !== opts.expectedVersion)
        throw new LedgerError("the settings were changed in the meantime; reload and try again");
      const beforeRaw = json(c!.config) as Record<string, unknown>;
      const changes = diffConfig(beforeRaw, raw);
      const parsed = parseCompanyConfig(raw, this.catalog);
      if (!parsed.ok) return { ok: false, changes, issues: parsed.issues, version };
      const ctx = await this.loadContext(db, companyId);
      const issues = checkConfigChange(ctx.config, parsed.value, await this.lockFacts(db, companyId, ctx));
      if (issues.length || opts.preview || changes.length === 0) return { ok: issues.length === 0, changes, issues, version };
      const rows = await db.all<{ version: number }>(
        "UPDATE company SET config = ?, name = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? AND tenant_id = ? RETURNING version",
        [JSON.stringify(raw), parsed.value.name, this.now(), this.ctx.deviceId, companyId, this.ctx.tenantId],
      );
      const next = Number(rows[0]!.version);
      await this.repo.logChange(db, companyId, "company", companyId, next, "update");
      await this.repo.appendAuditIn(db, { companyId, action: "update_config", entity: "company", entityId: companyId, data: { changes } });
      return { ok: true, changes, issues: [], version: next };
    });
  }

  // ---------------------------------------------------------------- batch editing (C15)

  /**
   * What a batch would do, computed by running it and rolling the transaction back: the
   * preview shows exactly what applying shows (actions, numbers, lines, problems).
   */
  async previewBatch(companyId: string, entryIds: readonly string[], change: BatchChange): Promise<BatchResult> {
    try {
      await this.tx(companyId, async (db) => {
        const result = await this.runBatch(db, companyId, this.specsFor(entryIds, change), { collect: true, change });
        throw new PreviewRollback(result);
      });
    } catch (e) {
      if (e instanceof PreviewRollback) return { ok: e.result.ok, items: e.result.items };
      throw e;
    }
    throw new Error("unreachable");
  }

  /** Applies a batch: all bookings or none (one transaction). */
  applyBatch(companyId: string, entryIds: readonly string[], change: BatchChange): Promise<BatchResult> {
    return this.tx(companyId, (db) => this.runBatch(db, companyId, this.specsFor(entryIds, change), { collect: false, change }));
  }

  /**
   * Undoes a batch by the same rules: every booking goes back to how it was before the batch
   * (a posted strict entry that was corrected by Storno + new entry is corrected again).
   */
  undoBatch(companyId: string, batchId: string, opts: { preview?: boolean } = {}): Promise<BatchResult> {
    const run = async (db: Db) => {
      const [b] = await db.all<Row>("SELECT id, undoes, undone_by FROM batch WHERE id = ? AND company_id = ?", [batchId, companyId]);
      if (!b) throw new LedgerError("batch not found");
      if (b.undone_by) throw new LedgerError("this batch was already undone");
      if (b.undoes) throw new LedgerError("an undo can't be undone; apply a new batch instead");
      const items = await db.all<Row>(
        "SELECT entry_id, new_entry_id, action, before FROM batch_item WHERE batch_id = ? ORDER BY position DESC",
        [batchId],
      );
      const specs: BatchSpec[] = items
        .filter((i) => i.action !== "unchanged")
        .map((i) => {
          const before = json(i.before) as { draft: unknown; categories: Record<string, string> };
          const original = draftFromJson(before.draft);
          return {
            entryId: String(i.new_entry_id ?? i.entry_id),
            target: (cur: EntryDraft) => ({ ...original, id: cur.id }),
            categories: (cur: Record<string, string>) => {
              const out: Record<string, string> = {};
              for (const k of new Set([...Object.keys(cur), ...Object.keys(before.categories)])) out[k] = before.categories[k] ?? "";
              return out;
            },
          };
        });
      const result = await this.runBatch(db, companyId, specs, { collect: !!opts.preview, change: { undo: batchId }, undoes: batchId });
      if (opts.preview) throw new PreviewRollback(result);
      if (result.batchId) await db.run("UPDATE batch SET undone_by = ?, updated_at = ?, version = version + 1 WHERE id = ?", [result.batchId, this.now(), batchId]);
      return result;
    };
    if (!opts.preview) return this.tx(companyId, run);
    return this.tx(companyId, run).catch((e: unknown) => {
      if (e instanceof PreviewRollback) return { ok: e.result.ok, items: e.result.items };
      throw e;
    });
  }

  /** Batches of a company, newest first, with their item count. */
  listBatches(companyId: string): Promise<{ id: string; createdAt: string; change: unknown; undoes?: string; undoneBy?: string; items: number }[]> {
    return this.tx(companyId, async (db) => {
      const rows = await db.all<Row>(
        `SELECT b.id, b.created_at, b.change, b.undoes, b.undone_by, (SELECT count(*) FROM batch_item i WHERE i.batch_id = b.id) AS n
         FROM batch b WHERE b.company_id = ? ORDER BY b.created_at DESC, b.id DESC`,
        [companyId],
      );
      return rows.map((r) => ({
        id: String(r.id),
        createdAt: String(r.created_at),
        change: json(r.change),
        ...(r.undoes ? { undoes: String(r.undoes) } : {}),
        ...(r.undone_by ? { undoneBy: String(r.undone_by) } : {}),
        items: Number(r.n),
      }));
    });
  }

  private specsFor(entryIds: readonly string[], change: BatchChange): BatchSpec[] {
    return [...new Set(entryIds)].map((entryId) => ({
      entryId,
      target: (before) => applyBatchChange(before, change),
      categories: (before) => categoriesChange(before, change),
    }));
  }

  private async runBatch(
    db: Db,
    companyId: string,
    specs: BatchSpec[],
    opts: { collect: boolean; change: unknown; undoes?: string },
  ): Promise<BatchResult> {
    if (specs.length === 0) throw new LedgerError("no bookings selected");
    await this.lockLedger(db, companyId);
    const ctx = await this.loadContext(db, companyId);
    const policy = policyOf(ctx);
    const batchId = newId(this.env);
    await db.run(
      `INSERT INTO batch (id, tenant_id, company_id, change, undoes, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [batchId, this.ctx.tenantId, companyId, JSON.stringify(opts.change), opts.undoes ?? null, ...this.meta()],
    );
    const items: BatchItemResult[] = [];
    for (const [position, spec] of specs.entries()) {
      const item = await this.runBatchItem(db, companyId, spec, ctx, policy).catch((e: unknown) => {
        if (!(e instanceof LedgerError) || !opts.collect) throw e;
        return { failed: e };
      });
      if ("failed" in item) {
        items.push({
          entryId: spec.entryId,
          status: "posted",
          action: "unchanged",
          before: { date: "" as IsoDate, text: "", lines: [] },
          after: { date: "" as IsoDate, text: "", lines: [] },
          categoriesBefore: {},
          categoriesAfter: {},
          issues: item.failed.issues.length ? item.failed.issues : [{ code: "batch", message: item.failed.message }],
        });
        continue;
      }
      items.push(item.result);
      await db.run(
        `INSERT INTO batch_item (id, tenant_id, company_id, batch_id, position, entry_id, action, reversal_id, new_entry_id, before, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(this.env),
          this.ctx.tenantId,
          companyId,
          batchId,
          position,
          spec.entryId,
          item.result.action,
          item.result.reversal?.id ?? null,
          item.result.created?.id ?? null,
          JSON.stringify({ draft: draftToJson(item.before), categories: item.result.categoriesBefore }),
          ...this.meta(),
        ],
      );
    }
    const ok = items.every((i) => i.issues.length === 0);
    if (!ok && !opts.collect) throw new LedgerError("batch refused", items.flatMap((i) => i.issues));
    await this.repo.logChange(db, companyId, "batch", batchId, 1, "insert");
    await this.repo.appendAuditIn(db, {
      companyId,
      action: opts.undoes ? "undo_batch" : "batch",
      entity: "batch",
      entityId: batchId,
      data: {
        change: opts.change,
        items: items.map((i) => ({ entry: i.entryId, number: i.number ?? null, action: i.action, reversal: i.reversal?.number ?? null, created: i.created?.number ?? null })),
      },
    });
    return { ok, batchId, items };
  }

  private async runBatchItem(
    db: Db,
    companyId: string,
    spec: BatchSpec,
    ctx: PostingContext,
    policy: { mode: CompanyConfig["gobdMode"]; closedYears?: ReadonlySet<IsoDate>; lockedUntil?: IsoDate },
  ): Promise<{ result: BatchItemResult; before: EntryDraft }> {
    const [row] = await db.all<Row>("SELECT status, draft, reverses FROM journal_entry WHERE id = ? AND company_id = ?", [spec.entryId, companyId]);
    if (!row || (row.status !== "draft" && row.status !== "posted")) throw new LedgerError(`booking ${spec.entryId} not found`);
    const catsBefore = Object.fromEntries(
      (
        await db.all<{ category: string; value: string }>("SELECT category, value FROM entry_category WHERE entry_id = ? AND company_id = ?", [spec.entryId, companyId])
      ).map((r) => [String(r.category), String(r.value)]),
    );
    const posted = row.status === "posted" ? await this.readEntry(db, companyId, spec.entryId) : undefined;
    const before = posted ? draftFromPosted(posted) : draftFromJson(json(row.draft));
    const target = spec.target(before);
    const catChange = spec.categories(catsBefore);
    const catsChanged = Object.keys(catChange).length > 0;
    const recordChanged = !sameRecord(before, target);
    const action = batchAction(posted ? { status: "posted", posted } : { status: "draft" }, recordChanged, catsChanged, policy);
    const label = posted ? `${posted.fiscalYear.label}/${posted.number}` : "";
    const result: BatchItemResult = {
      entryId: spec.entryId,
      status: posted ? "posted" : "draft",
      ...(posted ? { number: posted.number, fiscalYear: posted.fiscalYear.label } : {}),
      action,
      before: { date: before.date, text: before.text, lines: posted ? posted.lines : before.lines },
      after: { date: before.date, text: before.text, lines: posted ? posted.lines : before.lines },
      categoriesBefore: catsBefore,
      categoriesAfter: catsBefore,
      issues: [],
    };
    if (posted && recordChanged) {
      const [rev] = await db.all<Row>("SELECT id FROM journal_entry WHERE reverses = ? AND status = 'posted'", [posted.id]);
      if (posted.reverses || rev)
        throw new LedgerError(`booking ${label} is reversed or a Storno and can't be changed`, [
          { code: "batch", message: `booking ${label} is reversed or a Storno and can't be changed` },
        ]);
    }
    let categoriesTarget = spec.entryId;
    if (action === "in_place") {
      if (posted) {
        const updated = await this.updateIn(db, companyId, { ...target, id: posted.id }, ctx);
        result.after = { date: updated.date, text: updated.text, lines: updated.lines };
      } else {
        await this.upsertDraftRow(db, companyId, target);
        await this.repo.logChange(db, companyId, "journal_entry", target.id, 2, "update");
        const prepared = prepareEntry(target, ctx);
        result.after = { date: target.date, text: target.text, lines: prepared.ok ? prepared.value.lines : target.lines };
      }
    } else if (action === "storno_and_new") {
      const p = posted!;
      const reversal = await this.reverseIn(db, companyId, p.id, { date: p.date, text: `Storno zu Nr. ${label} (Stapeländerung): ${p.text}` }, ctx);
      const created = await this.postIn(db, companyId, { ...target, id: newId(this.env) }, ctx);
      await this.moveBankLink(db, companyId, p.id, created.id);
      await this.moveDocuments(db, companyId, p.id, created.id);
      result.reversal = { id: reversal.id, number: reversal.number };
      result.created = { id: created.id, number: created.number };
      result.after = { date: created.date, text: created.text, lines: created.lines };
      categoriesTarget = created.id;
    }
    // categories: on the new entry after Storno + new (all of them, carried over), else on the booking itself
    const carry = categoriesTarget !== spec.entryId;
    const values = carry ? Object.fromEntries(Object.entries({ ...catsBefore, ...catChange }).filter(([, v]) => v)) : catChange;
    if (Object.keys(values).length) result.categoriesAfter = await this.setCategoriesIn(db, companyId, categoriesTarget, values, ctx.config);
    else if (carry) result.categoriesAfter = {};
    return { result, before };
  }

  // ---------------------------------------------------------------- booking categories (C14)

  /**
   * Replaces the category definitions in the company config. Only `categories` changes; the
   * whole config is checked again. Values already stored stay, also for a removed category
   * or value (they are hidden, and come back if the definition returns).
   */
  setCategoryDefinitions(companyId: string, categories: unknown): Promise<{ ok: true } | { ok: false; issues: ConfigIssue[] }> {
    return this.patchConfig(companyId, "set_category_definitions", () => ({ categories }), (c) => ({ categories: c.categories }));
  }

  /** How the app looks for this company: `locale` and the `appearance` group. Nothing else changes; the same values write nothing. */
  setAppearance(companyId: string, values: Record<string, unknown>): Promise<{ ok: true } | { ok: false; issues: ConfigIssue[] }> {
    const { locale, ...appearance } = values;
    const patch = { appearance, ...(locale === undefined ? {} : { locale }) };
    return this.patchConfig(
      companyId,
      "set_appearance",
      (old) => {
        const before = (old.appearance ?? {}) as Record<string, unknown>;
        const keys = new Set([...Object.keys(before), ...Object.keys(appearance)]);
        const same = [...keys].every((k) => before[k] === appearance[k]) && (locale === undefined || locale === old.locale);
        return same ? undefined : patch;
      },
      (c) => ({ appearance: c.appearance, locale: c.locale }),
    );
  }

  /** Replaces some top-level settings, checked together with the whole config. */
  private patchConfig(
    companyId: string,
    action: string,
    patch: (old: Record<string, unknown>) => Record<string, unknown> | undefined,
    audit: (c: CompanyConfig) => Record<string, unknown>,
  ): Promise<{ ok: true } | { ok: false; issues: ConfigIssue[] }> {
    return this.tx(companyId, async (db) => {
      const [c] = await db.all<{ config: unknown; version: number }>(
        "SELECT config, version FROM company WHERE id = ? AND tenant_id = ?",
        [companyId, this.ctx.tenantId],
      );
      const old = json(c!.config) as Record<string, unknown>;
      const change = patch(old);
      if (!change) return { ok: true as const };
      const raw = { ...old, ...change };
      const parsed = parseCompanyConfig(raw, this.catalog);
      if (!parsed.ok) return { ok: false as const, issues: parsed.issues };
      const rows = await db.all<{ version: number }>(
        "UPDATE company SET config = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? AND tenant_id = ? RETURNING version",
        [JSON.stringify(raw), this.now(), this.ctx.deviceId, companyId, this.ctx.tenantId],
      );
      await this.repo.logChange(db, companyId, "company", companyId, Number(rows[0]!.version), "update");
      await this.repo.appendAuditIn(db, { companyId, action, entity: "company", entityId: companyId, data: audit(parsed.value) });
      return { ok: true as const };
    });
  }

  /**
   * Category values per entry (entry id → category → value). Categories are stored outside
   * the journal entry and its hash: reading or changing them never touches the posted record.
   */
  categories(companyId: string, entryIds?: readonly string[]): Promise<Map<string, Record<string, string>>> {
    return this.tx(companyId, async (db) => {
      const rows = await db.all<{ entry_id: string; category: string; value: string }>(
        "SELECT entry_id, category, value FROM entry_category WHERE company_id = ? ORDER BY entry_id, category",
        [companyId],
      );
      const wanted = entryIds ? new Set(entryIds) : undefined;
      const out = new Map<string, Record<string, string>>();
      for (const r of rows) {
        const id = String(r.entry_id);
        if (wanted && !wanted.has(id)) continue;
        const m = out.get(id) ?? {};
        m[String(r.category)] = String(r.value);
        out.set(id, m);
      }
      return out;
    });
  }

  /**
   * Sets category values of one booking (draft or posted, in every GoBD mode): a value per
   * category, an empty value removes it, categories not named stay as they are. Values are
   * checked against the company config on the booking's date. Each change goes to the
   * change log and, with old → new, to the audit log. Returns all values after the change.
   */
  setCategories(companyId: string, entryId: string, values: Readonly<Record<string, string>>): Promise<Record<string, string>> {
    return this.tx(companyId, async (db) => this.setCategoriesIn(db, companyId, entryId, values, (await this.loadContext(db, companyId)).config));
  }

  private async setCategoriesIn(
    db: Db,
    companyId: string,
    entryId: string,
    values: Readonly<Record<string, string>>,
    config: CompanyConfig,
  ): Promise<Record<string, string>> {
    {
      const [e] = await db.all<{ entry_date: string }>(
        "SELECT entry_date FROM journal_entry WHERE id = ? AND company_id = ? AND status <> 'deleted'",
        [entryId, companyId],
      );
      if (!e) throw new LedgerError("entry not found");
      const issues = checkCategoryValues(config.categories, String(e.entry_date) as IsoDate, values);
      if (issues.length)
        throw new LedgerError(
          "invalid category values",
          issues.map((i) => ({ code: "category", message: i.message })),
        );
      const existing = new Map(
        (
          await db.all<{ id: string; category: string; value: string; version: number }>(
            "SELECT id, category, value, version FROM entry_category WHERE entry_id = ? AND company_id = ?",
            [entryId, companyId],
          )
        ).map((r) => [String(r.category), r]),
      );
      const changes: { category: string; old: string | null; new: string | null }[] = [];
      const now = this.now();
      for (const [category, raw] of Object.entries(values)) {
        const v = raw.trim();
        const old = existing.get(category);
        if (!v) {
          if (!old) continue;
          await db.run("DELETE FROM entry_category WHERE id = ?", [old.id]);
          await this.repo.logChange(db, companyId, "entry_category", String(old.id), Number(old.version) + 1, "delete");
          changes.push({ category, old: String(old.value), new: null });
        } else if (!old) {
          const id = newId(this.env);
          await db.run(
            `INSERT INTO entry_category (id, tenant_id, company_id, entry_id, category, value, created_at, updated_at, origin_device)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, this.ctx.tenantId, companyId, entryId, category, v, now, now, this.ctx.deviceId],
          );
          await this.repo.logChange(db, companyId, "entry_category", id, 1, "insert");
          changes.push({ category, old: null, new: v });
        } else if (String(old.value) !== v) {
          await db.run(
            "UPDATE entry_category SET value = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?",
            [v, now, this.ctx.deviceId, old.id],
          );
          await this.repo.logChange(db, companyId, "entry_category", String(old.id), Number(old.version) + 1, "update");
          changes.push({ category, old: String(old.value), new: v });
        }
      }
      if (changes.length)
        await this.repo.appendAuditIn(db, {
          companyId,
          action: "set_categories",
          entity: "journal_entry",
          entityId: entryId,
          data: { changes },
        });
      const after = await db.all<{ category: string; value: string }>(
        "SELECT category, value FROM entry_category WHERE entry_id = ? AND company_id = ? ORDER BY category",
        [entryId, companyId],
      );
      return Object.fromEntries(after.map((r) => [String(r.category), String(r.value)]));
    }
  }

  private async readEntry(
    db: Db,
    companyId: string,
    id: string,
  ): Promise<StoredEntry | undefined> {
    const [e] = await db.all<Row>(
      `SELECT e.*, f.end_date, f.label FROM journal_entry e LEFT JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
       WHERE e.id = ? AND e.company_id = ? AND e.status <> 'draft'`,
      [id, companyId],
    );
    if (!e) return undefined;
    const lines = await db.all<Row>(
      "SELECT * FROM journal_line WHERE entry_id = ? ORDER BY line_no",
      [id],
    );
    return toStored(e, lines);
  }

  getEntry(companyId: string, id: string): Promise<StoredEntry | undefined> {
    return this.tx(companyId, (db) => this.readEntry(db, companyId, id));
  }

  /** Posted (and deleted) entries in number order; optionally one fiscal year. */
  listEntries(
    companyId: string,
    fiscalYearStart?: IsoDate,
  ): Promise<StoredEntry[]> {
    return this.tx(companyId, async (db) => {
      const filter = fiscalYearStart ? " AND e.fiscal_year_start = ?" : "";
      const rows = await db.all<Row>(
        `SELECT e.*, f.end_date, f.label FROM journal_entry e JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
         WHERE e.company_id = ? AND e.status <> 'draft'${filter} ORDER BY e.fiscal_year_start, e.number`,
        fiscalYearStart ? [companyId, fiscalYearStart] : [companyId],
      );
      const out: StoredEntry[] = [];
      for (const e of rows)
        out.push(
          toStored(
            e,
            await db.all<Row>(
              "SELECT * FROM journal_line WHERE entry_id = ? ORDER BY line_no",
              [String(e.id)],
            ),
          ),
        );
      return out;
    });
  }

  /** Check the hash chain of all strict entries in chain order. */
  verifyChain(companyId: string): Promise<ChainCheck> {
    return this.tx(companyId, async (db) => {
      const rows = await db.all<Row>(
        `SELECT e.*, f.end_date, f.label FROM journal_entry e JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
         WHERE e.company_id = ? AND e.hash IS NOT NULL ORDER BY e.chain_seq`,
        [companyId],
      );
      const entries: StoredEntry[] = [];
      for (const e of rows)
        entries.push(
          toStored(
            e,
            await db.all<Row>(
              "SELECT * FROM journal_line WHERE entry_id = ? ORDER BY line_no",
              [String(e.id)],
            ),
          ),
        );
      return verifyChain(entries, this.hasher);
    });
  }
}

/** A draft as stored (amounts as cent strings) back to an EntryDraft. */
const policyOf = (ctx: PostingContext) => ({
  mode: ctx.config.gobdMode,
  ...(ctx.closedYears ? { closedYears: ctx.closedYears } : {}),
  ...(ctx.lockedUntil ? { lockedUntil: ctx.lockedUntil } : {}),
});

function draftToJson(d: EntryDraft): unknown {
  return { ...d, lines: d.lines.map((l) => ({ ...l, amount: l.amount.cents.toString() })) };
}

function draftFromJson(v: unknown): EntryDraft {
  const d = v as Omit<EntryDraft, "lines"> & { lines: (Omit<DraftLine, "amount"> & { amount: string })[] };
  return { ...d, lines: d.lines.map((l) => ({ ...l, amount: cents(l.amount) })) };
}

function toStored(e: Row, lines: Row[]): StoredEntry {
  const out: StoredEntry = {
    id: String(e.id),
    status: e.status as StoredEntry["status"],
    date: String(e.entry_date),
    text: String(e.text),
    fiscalYear: {
      start: String(e.fiscal_year_start),
      end: String(e.end_date),
      label: String(e.label),
    },
    documentIds: json(e.document_ids) as string[],
    number: Number(e.number),
    postedAt: String(e.posted_at),
    lines: lines.map((l) => {
      const jl: JournalLine = {
        account: String(l.account),
        side: l.side as JournalLine["side"],
        amount: cents(l.amount),
        kind: l.kind as JournalLine["kind"],
      };
      for (const [k, col] of [
        ["taxCode", "tax_code"],
        ["taxRate", "tax_rate"],
        ["text", "text"],
        ["partyId", "party_id"],
        ["contractRef", "contract_ref"],
        ["objectId", "object_id"],
        ["costCategory", "cost_category"],
      ] as const) {
        const v = opt(l[col]);
        if (v !== undefined) jl[k] = String(v);
      }
      if (l.tax_base !== null && l.tax_base !== undefined)
        jl.taxBase = cents(l.tax_base);
      return jl;
    }),
  };
  if (e.reverses) out.reverses = String(e.reverses);
  if (e.source_module) out.source = { module: String(e.source_module) };
  if (e.posted_by) out.postedBy = String(e.posted_by);
  if (e.hash) out.hash = String(e.hash);
  if (e.prev_hash) out.prevHash = String(e.prev_hash);
  return out;
}

function summary(e: Pick<PreparedEntry, "date" | "text" | "lines">): unknown {
  return {
    date: e.date,
    text: e.text,
    lines: e.lines.map((l) => `${l.side} ${l.account} ${l.amount.cents}`),
  };
}
