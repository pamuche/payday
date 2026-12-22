import { createHash } from "node:crypto";
import {
  GENESIS_HASH,
  GobdPolicy,
  Money,
  Rate,
  checkParty,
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
      for (const a of chart.accounts)
        await db.run(
          `INSERT INTO account (id, tenant_id, company_id, number, name, type, tax_code, auto, report_position, active, created_at, updated_at, origin_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId(this.env),
            t,
            companyId,
            a.number,
            a.name,
            a.type,
            a.taxCode ?? null,
            a.auto ? 1 : 0,
            a.reportPosition ?? null,
            a.active ? 1 : 0,
            ...this.meta(),
          ],
        );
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

  async createParty(
    companyId: string,
    party: Omit<Party, "id">,
  ): Promise<string> {
    const id = newId(this.env);
    const problems = checkParty({ ...party, id });
    if (problems.length)
      throw new LedgerError(`invalid contact: ${problems.join(", ")}`);
    return this.tx(companyId, async (db) => {
      await db.run(
        `INSERT INTO party (id, tenant_id, company_id, name, roles, iban, vat_id, email, address, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          this.ctx.tenantId,
          companyId,
          party.name,
          JSON.stringify(party.roles),
          party.iban ?? null,
          party.vatId ?? null,
          party.email ?? null,
          party.address ?? null,
          ...this.meta(),
        ],
      );
      await this.repo.logChange(db, companyId, "party", id, 1, "insert");
      return id;
    });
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

  private async loadContext(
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

  private async upsertDraftRow(
    db: Db,
    companyId: string,
    d: EntryDraft,
  ): Promise<void> {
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
      const r = prepareEntry(draft, ctx);
      if (!r.ok)
        throw new LedgerError(
          `entry refused: ${r.issues.map((i) => i.message).join("; ")}`,
          r.issues,
        );
      await this.upsertDraftRow(db, companyId, draft);
      return this.writePosted(db, companyId, r.value, ctx);
    });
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
    });
  }

  /** Serialises postings per company (Postgres row lock; SQLite has one writer anyway). */
  private async lockLedger(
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
    return { ...posted, status: "posted" };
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

  /** GoBD relaxed: change a posted entry. The number stays; double entry is checked again. */
  updatePosted(companyId: string, draft: EntryDraft): Promise<StoredEntry> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const ctx = await this.loadContext(db, companyId);
      const old = await this.readEntry(db, companyId, draft.id);
      if (!old || old.status !== "posted")
        throw new LedgerError("entry not found");
      this.allowChange(old, ctx);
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
      await db.run("DELETE FROM journal_line WHERE entry_id = ?", [old.id]);
      await this.insertLines(db, companyId, old.id, r.value.lines);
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
    });
  }

  /** GoBD relaxed: delete a posted entry. Its number is never reused (a visible gap). */
  deletePosted(companyId: string, entryId: string): Promise<void> {
    return this.tx(companyId, async (db) => {
      await this.lockLedger(db, companyId);
      const ctx = await this.loadContext(db, companyId);
      const old = await this.readEntry(db, companyId, entryId);
      if (!old || old.status !== "posted")
        throw new LedgerError("entry not found");
      this.allowChange(old, ctx);
      await db.run(
        "UPDATE journal_entry SET status = 'deleted', updated_at = ?, version = version + 1 WHERE id = ?",
        [this.now(), entryId],
      );
      await db.run("DELETE FROM journal_line WHERE entry_id = ?", [entryId]);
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
    });
  }

  private allowChange(entry: PostedEntry, ctx: PostingContext): void {
    const d = GobdPolicy.canChange(entry, {
      mode: ctx.config.gobdMode,
      ...(ctx.closedYears ? { closedYears: ctx.closedYears } : {}),
      ...(ctx.lockedUntil ? { lockedUntil: ctx.lockedUntil } : {}),
    });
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

  /** Discard a draft. Posted entries are never touched here. */
  deleteDraft(companyId: string, id: string): Promise<void> {
    return this.tx(companyId, async (db) => {
      const own = await db.all("SELECT id FROM journal_entry WHERE id = ? AND company_id = ? AND status = 'draft'", [id, companyId]);
      if (own.length === 1) await db.run("DELETE FROM entry_category WHERE entry_id = ? AND company_id = ?", [id, companyId]);
      const rows = await db.all(
        "DELETE FROM journal_entry WHERE id = ? AND company_id = ? AND status = 'draft' RETURNING id",
        [id, companyId],
      );
      if (rows.length !== 1) throw new LedgerError("draft not found");
      await this.repo.logChange(db, companyId, "journal_entry", id, 2, "delete");
    });
  }

  // ---------------------------------------------------------------- booking categories (C14)

  /**
   * Replaces the category definitions in the company config. Only `categories` changes; the
   * whole config is checked again. Values already stored stay, also for a removed category
   * or value (they are hidden, and come back if the definition returns).
   */
  setCategoryDefinitions(companyId: string, categories: unknown): Promise<{ ok: true } | { ok: false; issues: ConfigIssue[] }> {
    return this.tx(companyId, async (db) => {
      const [c] = await db.all<{ config: unknown; version: number }>(
        "SELECT config, version FROM company WHERE id = ? AND tenant_id = ?",
        [companyId, this.ctx.tenantId],
      );
      const raw = { ...(json(c!.config) as Record<string, unknown>), categories };
      const parsed = parseCompanyConfig(raw, this.catalog);
      if (!parsed.ok) return { ok: false as const, issues: parsed.issues };
      const rows = await db.all<{ version: number }>(
        "UPDATE company SET config = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? AND tenant_id = ? RETURNING version",
        [JSON.stringify(raw), this.now(), this.ctx.deviceId, companyId, this.ctx.tenantId],
      );
      await this.repo.logChange(db, companyId, "company", companyId, Number(rows[0]!.version), "update");
      await this.repo.appendAuditIn(db, {
        companyId,
        action: "set_category_definitions",
        entity: "company",
        entityId: companyId,
        data: { categories: parsed.value.categories },
      });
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
    return this.tx(companyId, async (db) => {
      const [e] = await db.all<{ entry_date: string }>(
        "SELECT entry_date FROM journal_entry WHERE id = ? AND company_id = ? AND status <> 'deleted'",
        [entryId, companyId],
      );
      if (!e) throw new LedgerError("entry not found");
      const config = (await this.loadContext(db, companyId)).config;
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
    });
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
