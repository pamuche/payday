import { BankFileError, type BankIssue } from "@payday/bank";
import {
  Money, diffConfig, firstRule, loanSplit, matchBooked, parseBankRule, prepareEntry, ruleMatches, ruleToRaw, transactionDraft, transactionText,
  type BankRule, type BookedMovement, type ConfigCatalog, type ConfigChange, type EntryDraft, type IsoDate, type PostingContext, type TransactionBooking,
} from "@payday/core";
import { toRow, type BankTransactionRow } from "./bank-import.js";
import type { Db, TenantContext } from "./db.js";
import { LedgerError, LedgerService, type StoredEntry } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// Rules and inbox for bank transactions (PLAN E1 to E4, E6): rules propose the Gegenkonto of the open
// transactions; booking them is a separate step the user confirms.

export interface BankRuleRow {
  id: string;
  version: number;
  /** The rule as stored (packages/core, ruleToRaw). */
  rule: Record<string, unknown>;
  /** Imported transactions this rule decides, booked ones included. */
  hits: number;
}

export interface Proposal {
  /** The bank transaction. */
  id: string;
  /** Booking text, also without a rule. */
  text: string;
  /** The rule that matched and its result. */
  rule?: { id: string; name: string };
  account?: string;
  taxCode?: string | null;
  /** Loan instalment: interest on its own account, the rest (Tilgung) on `account`. */
  split?: { account: string; interest: Money; principal: Money };
  /** A booking without bank transaction that is probably this one. */
  booked?: ExistingBooking;
  /** Why the proposal can't be booked as it is. */
  issues: BankIssue[];
}

/** A posted booking that moved money on a bank account. */
export interface ExistingBooking extends BookedMovement {
  number: number;
  fiscalYear: string;
  text: string;
}

export interface RuleTrial {
  /** Open transactions the rule would decide. */
  transactions: BankTransactionRow[];
  count: number;
  /** Open transactions that match, but go to an earlier rule. */
  earlier: number;
  /** Of `count`: the purpose names no Zins and Tilgung that add up (rules with an interest account). */
  unsplit: number;
}

/** One transaction to book, as the user saw and confirmed it. */
export interface BookItem {
  id: string;
  account: string;
  taxCode?: string | null;
  text: string;
  ruleId?: string;
  /** Zinskonto: split the instalment. */
  interestAccount?: string;
  /** The user has seen the warning and books it all the same. */
  evenIfBooked?: boolean;
}

type Row = Record<string, unknown>;
type StoredRule = BankRule & { id: string; version: number };
const isOpen = (t: BankTransactionRow) => t.status === "imported" && !t.entryId;

const refuse = (code: string, message: string, params?: Record<string, string>): never => {
  throw new BankFileError({ code, message, ...(params ? { params } : {}) });
};

function toRule(input: unknown): BankRule {
  const r = parseBankRule(input);
  if (r.ok) return r.value;
  throw new BankFileError(r.issues[0]!);
}

export class BankRuleService {
  private readonly repo: TenantRepo;
  private readonly ledger: LedgerService;

  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    catalog: ConfigCatalog,
    private readonly env: Env = systemEnv,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
    this.ledger = new LedgerService(db, ctx, catalog, env);
  }

  /** `lock`: one change of the rules per company at a time (their order must stay consistent). */
  private tx<T>(companyId: string, fn: (db: Db) => Promise<T>, lock = false): Promise<T> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all(`SELECT id FROM company WHERE id = ? AND tenant_id = ?${lock && db.dialect === "pg" ? " FOR UPDATE" : ""}`, [companyId, this.ctx.tenantId]);
      if (own.length !== 1) throw new LedgerError("company not accessible");
      return fn(db);
    }, this.ctx);
  }

  private async rulesIn(db: Db, companyId: string): Promise<StoredRule[]> {
    const rows = await db.all<Row>("SELECT id, version, definition FROM bank_rule WHERE company_id = ? AND tenant_id = ? ORDER BY position, id", [companyId, this.ctx.tenantId]);
    return rows.map((r) => ({ ...toRule(JSON.parse(String(r.definition))), id: String(r.id), version: Number(r.version) }));
  }

  private async transactionsIn(db: Db, companyId: string): Promise<BankTransactionRow[]> {
    const rows = await db.all<Row>("SELECT * FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND status = 'imported' ORDER BY booking_date DESC, id DESC", [companyId, this.ctx.tenantId]);
    return rows.map(toRow);
  }

  /** The rules in the order they are checked. */
  rules(companyId: string): Promise<BankRuleRow[]> {
    return this.tx(companyId, async (db) => {
      const rules = await this.rulesIn(db, companyId);
      const hits = new Map<string, number>();
      for (const t of await this.transactionsIn(db, companyId)) {
        const r = firstRule(rules, t);
        if (r) hits.set(r.id, (hits.get(r.id) ?? 0) + 1);
      }
      return rules.map((r) => ({ id: r.id, version: r.version, rule: ruleToRaw(r), hits: hits.get(r.id) ?? 0 }));
    });
  }

  /** What a rule that need not be saved yet would decide (E3); `ruleId`: it replaces this one, else it comes last. */
  async tryRule(companyId: string, input: unknown, ruleId?: string): Promise<RuleTrial> {
    const rule = toRule(input);
    return this.tx(companyId, async (db) => {
      const rules = await this.rulesIn(db, companyId);
      const at = ruleId === undefined ? rules.length : rules.findIndex((r) => r.id === ruleId);
      if (at < 0) throw new LedgerError("rule not found");
      const matching = (await this.transactionsIn(db, companyId)).filter((t) => isOpen(t) && ruleMatches(rule, t));
      const mine = matching.filter((t) => !firstRule(rules.slice(0, at), t));
      return { transactions: mine.slice(0, 20), count: mine.length, earlier: matching.length - mine.length, unsplit: rule.then.interestAccount ? mine.filter((t) => !loanSplit(t)).length : 0 };
    });
  }

  /** Account, tax code and bank account of a rule must fit the company. */
  private async checkRule(companyId: string, r: BankRule): Promise<void> {
    const c = await this.ledger.postingContext(companyId);
    for (const account of [r.then.account, r.then.interestAccount])
      if (account !== undefined && !c.chart.accounts.get(account)?.active) refuse("rule_account_unknown", `account ${account} does not exist or is inactive`, { account });
    if (r.then.interestAccount === r.then.account) refuse("rule_interest_same", "loan and interest need different accounts");
    if (r.when.bank && !c.config.banks.some((b) => b.id === r.when.bank)) refuse("bank_not_configured", `bank account ${r.when.bank} is not configured`, { bank: r.when.bank });
    const banks = c.config.banks.filter((b) => !r.when.bank || b.id === r.when.bank);
    if (banks.length > 0 && banks.every((b) => b.account === r.then.account))
      refuse("rule_account_bank", "the Gegenkonto is the bank account itself", { account: r.then.account });
    if (r.then.taxCode) {
      const code = r.then.taxCode;
      const files = c.config.vat.filter((v) => v.enabled).map((v) => c.taxFiles.get(v.taxCodes ?? ""));
      if (files.length === 0) refuse("rule_no_vat", "the company has no VAT, so a rule can't set a tax code");
      if (!files.some((f) => f?.codes.has(code))) refuse("rule_tax_unknown", `unknown tax code ${r.then.taxCode}`, { taxCode: r.then.taxCode });
    }
  }

  /** A new rule comes last. */
  async createRule(companyId: string, input: unknown): Promise<{ id: string }> {
    const rule = toRule(input);
    await this.checkRule(companyId, rule);
    return this.tx(companyId, async (db) => {
      const id = newId(this.env);
      const now = this.env.now().toISOString();
      const [last] = await db.all<Row>("SELECT MAX(position) AS n FROM bank_rule WHERE company_id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      await db.run("INSERT INTO bank_rule (id, tenant_id, company_id, position, name, definition, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        id, this.ctx.tenantId, companyId, Number(last?.n ?? 0) + 1, rule.name, JSON.stringify(ruleToRaw(rule)), now, now, this.ctx.deviceId,
      ]);
      await this.log(db, companyId, id, 1, "insert", "create_bank_rule", { rule: ruleToRaw(rule) });
      return { id };
    }, true);
  }

  /** `preview` only returns the changes. `expectedVersion` guards against overwriting someone else's change. */
  async updateRule(companyId: string, ruleId: string, input: unknown, opts: { expectedVersion: number; preview?: boolean }): Promise<{ changes: ConfigChange[] }> {
    const rule = toRule(input);
    await this.checkRule(companyId, rule);
    return this.tx(companyId, async (db) => {
      const old = (await this.rulesIn(db, companyId)).find((r) => r.id === ruleId);
      if (!old) throw new LedgerError("rule not found");
      if (old.version !== opts.expectedVersion) refuse("rule_stale", "the rule was changed in the meantime; reload and try again");
      const after = ruleToRaw(rule);
      const changes = diffConfig(ruleToRaw(old), after);
      if (opts.preview || changes.length === 0) return { changes };
      await db.run("UPDATE bank_rule SET name = ?, definition = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?", [
        rule.name, JSON.stringify(after), this.env.now().toISOString(), this.ctx.deviceId, ruleId,
      ]);
      await this.log(db, companyId, ruleId, old.version + 1, "update", "update_bank_rule", { changes });
      return { changes };
    }, true);
  }

  /** Bookings made with the rule stay. */
  deleteRule(companyId: string, ruleId: string): Promise<void> {
    return this.tx(companyId, async (db) => {
      const [r] = await db.all<Row>("DELETE FROM bank_rule WHERE id = ? AND company_id = ? AND tenant_id = ? RETURNING version, definition", [ruleId, companyId, this.ctx.tenantId]);
      if (!r) throw new LedgerError("rule not found");
      await this.log(db, companyId, ruleId, Number(r.version) + 1, "delete", "delete_bank_rule", { rule: JSON.parse(String(r.definition)) as unknown });
    }, true);
  }

  /** Sets the order in which the rules are checked; `ids` names every rule once. */
  orderRules(companyId: string, ids: readonly string[]): Promise<void> {
    return this.tx(companyId, async (db) => {
      const rows = await db.all<Row>("SELECT id, position FROM bank_rule WHERE company_id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      const position = new Map(rows.map((r) => [String(r.id), Number(r.position)]));
      if (ids.length !== position.size || new Set(ids).size !== ids.length || ids.some((id) => !position.has(id))) refuse("rule_stale", "the rules were changed in the meantime; reload and try again");
      for (const [i, id] of ids.entries()) {
        if (position.get(id) === i + 1) continue;
        const [r] = await db.all<Row>("UPDATE bank_rule SET position = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? RETURNING version", [
          i + 1, this.env.now().toISOString(), this.ctx.deviceId, id,
        ]);
        await this.repo.logChange(db, companyId, "bank_rule", id, Number(r!.version), "update");
      }
      await this.repo.appendAuditIn(db, { companyId, action: "order_bank_rules", entity: "bank_rule", entityId: companyId, data: { ids } });
    }, true);
  }

  private async log(db: Db, companyId: string, id: string, version: number, op: "insert" | "update" | "delete", action: string, data: Record<string, unknown>): Promise<void> {
    await this.repo.logChange(db, companyId, "bank_rule", id, version, op);
    await this.repo.appendAuditIn(db, { companyId, action, entity: "bank_rule", entityId: id, data });
  }

  // ---------------------------------------------------------------- inbox (E6)

  /** The open transactions, newest first, with what the rules propose. Nothing is stored. */
  async proposals(companyId: string): Promise<Proposal[]> {
    const c = await this.ledger.postingContext(companyId);
    return this.tx(companyId, async (db) => {
      const rules = await this.rulesIn(db, companyId);
      const open = (await this.transactionsIn(db, companyId)).filter(isOpen);
      const found = await this.bookedIn(db, companyId, c, open);
      return open.map((t): Proposal => {
        const match = found.get(t.id);
        const booked = match ? { booked: match } : {};
        const r = firstRule(rules, t);
        const text = transactionText(t, r?.then.text);
        if (!r) return { id: t.id, text, ...booked, issues: [] };
        const { account, taxCode, interestAccount } = r.then;
        const parts = interestAccount ? loanSplit(t) : undefined;
        const extra = { ...(taxCode !== undefined ? { taxCode } : {}), ...(interestAccount ? { interestAccount } : {}) };
        return {
          id: t.id, text, rule: { id: r.id, name: r.name }, account, ...(taxCode !== undefined ? { taxCode } : {}),
          ...(parts ? { split: { account: interestAccount!, ...parts } } : {}), ...booked,
          issues: problems(() => draftOf(t.id, t, c, { account, text, ...extra }), c),
        };
      });
    });
  }

  /** Open transactions that look like a booking made without the bank import. */
  private async bookedIn(db: Db, companyId: string, c: PostingContext, open: readonly BankTransactionRow[]): Promise<Map<string, ExistingBooking>> {
    const accountOf = new Map(c.config.banks.map((b) => [b.id, b.account]));
    const accounts = [...new Set(accountOf.values())];
    if (open.length === 0 || accounts.length === 0) return new Map();
    const p = [companyId, this.ctx.tenantId];
    // a booking may be linked to one transaction on each bank account it moves (a transfer has two)
    const linked = new Set(
      (await db.all<Row>("SELECT entry_id, bank_id FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND entry_id IS NOT NULL", p)).map((r) => `${String(r.entry_id)}|${accountOf.get(String(r.bank_id)) ?? ""}`),
    );
    const rows = await db.all<Row>(
      `SELECT e.id, e.number, e.entry_date, e.text, f.label, l.account, l.side, l.amount
         FROM journal_line l
         JOIN journal_entry e ON e.id = l.entry_id
         JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
        WHERE e.company_id = ? AND e.tenant_id = ? AND e.status = 'posted' AND e.reverses IS NULL
          AND NOT EXISTS (SELECT 1 FROM journal_entry s WHERE s.reverses = e.id AND s.status = 'posted')
          AND l.account IN (${accounts.map(() => "?").join(", ")})
        ORDER BY e.entry_date, e.id`,
      [...p, ...accounts],
    );
    const moved = new Map<string, ExistingBooking>();
    for (const r of rows) {
      const [entryId, account] = [String(r.id), String(r.account)];
      const key = `${entryId}|${account}`;
      if (linked.has(key)) continue;
      const cents = Money.fromCents(BigInt(String(r.amount)));
      const amount = r.side === "debit" ? cents : cents.negate();
      const old = moved.get(key);
      moved.set(key, old ? { ...old, amount: old.amount.add(amount) } : { entryId, account, amount, date: String(r.entry_date), number: Number(r.number), fiscalYear: String(r.label), text: String(r.text) });
    }
    return matchBooked(open.map((t) => movement(t, accountOf)), [...moved.values()]);
  }

  /** The transaction is the money side of a booking that exists already: linked, nothing is posted. */
  linkBooked(companyId: string, txId: string, entryId: string): Promise<void> {
    return this.ledger.locked(companyId, async (db, c) => {
      const open = (await this.transactionsIn(db, companyId)).filter(isOpen);
      const t = open.find((x) => x.id === txId);
      if (!t) return refuse("bank_not_open", "the transaction is already booked, undecided or gone; reload and try again");
      if ((await this.bookedIn(db, companyId, c, open)).get(txId)?.entryId !== entryId) refuse("bank_link_gone", "the booking doesn't match the transaction any more; reload and try again");
      await this.setEntry(db, companyId, t.id, entryId, "link_bank_transaction", { entry: entryId });
    });
  }

  /** Takes a link back; the booking stays, the transaction is open again. */
  unlink(companyId: string, txId: string): Promise<void> {
    return this.ledger.locked(companyId, async (db) => {
      const t = (await this.transactionsIn(db, companyId)).find((x) => x.id === txId);
      if (!t?.entryId) return refuse("bank_not_linked", "the transaction has no booking; reload");
      await this.setEntry(db, companyId, t.id, null, "unlink_bank_transaction", { entry: t.entryId });
    });
  }

  private async setEntry(db: Db, companyId: string, txId: string, entryId: string | null, action: string, data: Record<string, unknown>): Promise<void> {
    const [r] = await db.all<Row>(
      `UPDATE bank_transaction SET entry_id = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ? AND entry_id IS ${entryId === null ? "NOT NULL" : "NULL"} RETURNING version`,
      [entryId, this.env.now().toISOString(), this.ctx.deviceId, txId],
    );
    if (!r) return refuse("bank_not_open", "the transaction was changed in the meantime; reload and try again");
    await this.repo.logChange(db, companyId, "bank_transaction", txId, Number(r.version), "update");
    await this.repo.appendAuditIn(db, { companyId, action, entity: "bank_transaction", entityId: txId, data });
  }

  /** Books the confirmed transactions, oldest first; all or none. */
  book(companyId: string, items: readonly BookItem[]): Promise<StoredEntry[]> {
    const byId = new Map(items.map((i) => [i.id, i]));
    if (byId.size === 0 || byId.size !== items.length) throw new RangeError("every transaction once");
    let sources: BankTransactionRow[] = [];
    return this.ledger.postAll(
      companyId,
      async (db, c) => {
        const rows = await db.all<Row>(
          `SELECT * FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND id IN (${items.map(() => "?").join(", ")}) ORDER BY booking_date, id${db.dialect === "pg" ? " FOR UPDATE" : ""}`,
          [companyId, this.ctx.tenantId, ...byId.keys()],
        );
        sources = rows.map(toRow);
        if (sources.length !== items.length || !sources.every(isOpen)) refuse("bank_not_open", "a transaction is already booked, undecided or gone; reload and try again");
        // booked by hand since the list was loaded, or a warning the user hasn't confirmed
        const open = (await this.transactionsIn(db, companyId)).filter(isOpen);
        for (const [id, m] of await this.bookedIn(db, companyId, c, open))
          if (byId.has(id) && !byId.get(id)!.evenIfBooked) refuse("bank_maybe_booked", `probably booked already as ${m.fiscalYear}/${m.number}`, { booking: `${m.fiscalYear}/${m.number}`, date: m.date });
        this.checkTransfers(c, sources, byId);
        return sources.map((t) => {
          const { account, text, taxCode, interestAccount } = byId.get(t.id)!;
          return draftOf(newId(this.env), t, c, {
            account, text: text.trim() || transactionText(t), ...(taxCode !== undefined ? { taxCode } : {}), ...(interestAccount !== undefined ? { interestAccount } : {}),
          });
        });
      },
      async (db, entries) => {
        for (const [i, e] of entries.entries()) {
          const t = sources[i]!;
          await this.setEntry(db, companyId, t.id, e.id, "book_bank_transaction", { entry: e.id, rule: byId.get(t.id)!.ruleId ?? null });
        }
      },
    );
  }

  /** Both sides of a transfer between own bank accounts in one selection would book it twice. */
  private checkTransfers(c: PostingContext, sources: readonly BankTransactionRow[], items: ReadonlyMap<string, BookItem>): void {
    const accountOf = new Map(c.config.banks.map((b) => [b.id, b.account]));
    const own = new Set(accountOf.values());
    const other = sources
      .filter((t) => own.has(items.get(t.id)!.account))
      .map((t): BookedMovement => ({ entryId: t.id, date: t.bookingDate, account: items.get(t.id)!.account, amount: t.amount.negate() }));
    const twice = matchBooked(sources.filter((t) => own.has(items.get(t.id)!.account)).map((t) => movement(t, accountOf)), other);
    const [first] = twice.values();
    if (first) refuse("bank_transfer_twice", "both sides of a transfer between own accounts are selected; book one, then link the other", { date: first.date });
  }
}

const movement = (t: BankTransactionRow, accountOf: ReadonlyMap<string, string>): { id: string; account: string; date: IsoDate; amount: Money } => ({
  id: t.id, account: accountOf.get(t.bankId) ?? "", date: t.bookingDate, amount: t.amount,
});

/** What stands against posting a draft; one bad proposal must not hide the others. */
function problems(draft: () => EntryDraft, c: PostingContext): BankIssue[] {
  try {
    const r = prepareEntry(draft(), c);
    return r.ok ? [] : r.issues.map((i) => ({ code: i.code, message: i.message, ...(i.params ? { params: i.params } : {}) }));
  } catch (e) {
    if (e instanceof BankFileError) return [e.issue];
    throw e;
  }
}

function draftOf(id: string, t: BankTransactionRow, c: PostingContext, a: TransactionBooking) {
  const bank = c.config.banks.find((b) => b.id === t.bankId);
  if (!bank) return refuse("bank_not_configured", `bank account ${t.bankId} is not configured`, { bank: t.bankId });
  if (bank.account === a.account) return refuse("rule_account_bank", "the Gegenkonto is the bank account itself", { account: a.account });
  if (a.interestAccount !== undefined && !loanSplit(t)) return refuse("rule_split", "the purpose names no Zins and Tilgung that add up to the amount");
  return transactionDraft(id, t, bank.account, a);
}
