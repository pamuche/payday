import { BankFileError } from "@payday/bank";
import {
  GobdPolicy, Money, UNASSIGNED_ROLE, matchBooked, prepareEntry, transactionDraft, transactionText,
  type BookedMovement, type ConfigCatalog, type EntryDraft, type PostingContext,
} from "@payday/core";
import type { Chart } from "@payday/data";
import { toRow, type BankTransactionRow } from "./bank-row.js";
import type { Db, TenantContext } from "./db.js";
import { LedgerError, LedgerService } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// Bookings for bank transactions (PLAN E6). The import books every new transaction against the
// account "Unzugeordnet"; the Gegenkonto is assigned later, by hand or by the general rules (E1).
// What was probably booked by hand already stays open until the user decides.

/** How many transactions were or would be posted, saved as drafts, or left open. */
export interface ImportBookings {
  posted: number;
  draft: number;
  open: number;
  /** The account "Unzugeordnet"; missing when the chart has none. */
  account?: string;
}

export interface OpenTransaction {
  /** The bank transaction. */
  id: string;
  /** Booking text. */
  text: string;
  /** A booking without bank transaction that is probably this one. */
  booked?: ExistingBooking;
}

/** A booking that moves money on a bank account; a draft has no number yet. */
export interface ExistingBooking extends BookedMovement {
  number?: number;
  fiscalYear?: string;
  text: string;
}

type Row = Record<string, unknown>;
type Which = { importId: string } | { ids: readonly string[] };
interface Planned {
  ctx: PostingContext;
  account?: string;
  create: { t: BankTransactionRow; draft: EntryDraft; as: "draft" | "posted" }[];
  booked: Map<string, ExistingBooking>;
}
const isOpen = (t: BankTransactionRow) => t.status === "imported" && !t.entryId;

const refuse = (code: string, message: string, params?: Record<string, string>): never => {
  throw new BankFileError({ code, message, ...(params ? { params } : {}) });
};

export class BankInboxService {
  private readonly repo: TenantRepo;
  private readonly ledger: LedgerService;

  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    catalog: ConfigCatalog,
    private readonly charts: ReadonlyMap<string, Chart>,
    private readonly env: Env = systemEnv,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
    this.ledger = new LedgerService(db, ctx, catalog, env);
  }

  private async transactionsIn(db: Db, companyId: string): Promise<BankTransactionRow[]> {
    const rows = await db.all<Row>("SELECT * FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND status = 'imported' ORDER BY booking_date DESC, id DESC", [companyId, this.ctx.tenantId]);
    return rows.map(toRow);
  }

  private async openIn(db: Db, companyId: string): Promise<BankTransactionRow[]> {
    return (await this.transactionsIn(db, companyId)).filter(isOpen);
  }

  /** The open transactions, newest first. */
  open(companyId: string): Promise<OpenTransaction[]> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all("SELECT id FROM company WHERE id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      if (own.length !== 1) throw new LedgerError("company not accessible");
      const open = await this.openIn(db, companyId);
      const found = await this.bookedIn(db, companyId, await this.ledger.loadContext(db, companyId), open);
      return open.map((t) => {
        const booked = found.get(t.id);
        return { id: t.id, text: transactionText(t), ...(booked ? { booked } : {}) };
      });
    }, this.ctx);
  }

  /** Open transactions that look like a booking or draft made without the bank import. */
  private async bookedIn(db: Db, companyId: string, c: PostingContext, open: readonly BankTransactionRow[]): Promise<Map<string, ExistingBooking>> {
    const accountOf = new Map(c.config.banks.map((b) => [b.id, b.account]));
    const accounts = new Set(accountOf.values());
    if (open.length === 0 || accounts.size === 0) return new Map();
    const p = [companyId, this.ctx.tenantId];
    // a booking may be linked to one transaction on each bank account it moves (a transfer has two)
    const linked = new Set(
      (await db.all<Row>("SELECT entry_id, bank_id FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND entry_id IS NOT NULL", p)).map((r) => `${String(r.entry_id)}|${accountOf.get(String(r.bank_id)) ?? ""}`),
    );
    const moved = new Map<string, ExistingBooking>();
    const add = (entry: Omit<ExistingBooking, "account" | "amount">, account: string, side: unknown, cents: string) => {
      const key = `${entry.entryId}|${account}`;
      if (linked.has(key) || !accounts.has(account)) return;
      const m = Money.fromCents(BigInt(cents));
      const amount = side === "debit" ? m : m.negate();
      const old = moved.get(key);
      moved.set(key, old ? { ...old, amount: old.amount.add(amount) } : { ...entry, account, amount });
    };
    const posted = await db.all<Row>(
      `SELECT e.id, e.number, e.entry_date, e.text, f.label, l.account, l.side, l.amount
         FROM journal_line l
         JOIN journal_entry e ON e.id = l.entry_id
         JOIN fiscal_year f ON f.company_id = e.company_id AND f.start_date = e.fiscal_year_start
        WHERE e.company_id = ? AND e.tenant_id = ? AND e.status = 'posted' AND e.reverses IS NULL
          AND NOT EXISTS (SELECT 1 FROM journal_entry s WHERE s.reverses = e.id AND s.status = 'posted')
          AND l.account IN (${[...accounts].map(() => "?").join(", ")})
        ORDER BY e.entry_date, e.id`,
      [...p, ...accounts],
    );
    for (const r of posted)
      add({ entryId: String(r.id), date: String(r.entry_date), number: Number(r.number), fiscalYear: String(r.label), text: String(r.text) }, String(r.account), r.side, String(r.amount));
    for (const r of await db.all<Row>("SELECT id, entry_date, text, draft FROM journal_entry WHERE company_id = ? AND tenant_id = ? AND status = 'draft' ORDER BY entry_date, id", p)) {
      const { lines } = (typeof r.draft === "string" ? JSON.parse(r.draft) : r.draft) as { lines: { account: string; side: string; amount: string }[] };
      for (const l of lines) add({ entryId: String(r.id), date: String(r.entry_date), text: String(r.text) }, l.account, l.side, l.amount);
    }
    return matchBooked(open.map((t) => ({ id: t.id, account: accountOf.get(t.bankId) ?? "", date: t.bookingDate, amount: t.amount })), [...moved.values()]);
  }

  /** `rows` are stored, or about to be (preview). `save` may add the role to the company's chart. */
  private async plan(db: Db, companyId: string, rows: readonly BankTransactionRow[], opts: { save: boolean; evenIfBooked?: boolean }): Promise<Planned> {
    const ctx = await this.ledger.withRole(db, companyId, await this.ledger.loadContext(db, companyId), UNASSIGNED_ROLE, this.charts, opts.save && rows.length > 0);
    const account = ctx.chart.roles[UNASSIGNED_ROLE];
    const ids = new Set(rows.map((r) => r.id));
    const others = (await this.openIn(db, companyId)).filter((t) => !ids.has(t.id));
    const booked = new Map([...(await this.bookedIn(db, companyId, ctx, [...others, ...rows]))].filter(([id]) => ids.has(id)));
    // a bank account that is itself "Unzugeordnet" would be booked against itself
    if (account === undefined || ctx.config.banks.some((b) => b.account === account)) return { ctx, create: [], booked };
    const bankOf = new Map(ctx.config.banks.map((b) => [b.id, b.account]));
    const create = [...rows]
      .sort((a, b) => (a.bookingDate < b.bookingDate ? -1 : a.bookingDate > b.bookingDate ? 1 : 0))
      .filter((t) => bankOf.has(t.bankId) && (opts.evenIfBooked || !booked.has(t.id)))
      .map((t) => {
        const draft = transactionDraft(newId(this.env), t, bankOf.get(t.bankId)!, account);
        // what can't be posted (closed year, locked period) waits as a draft
        const post = GobdPolicy.postsImports(ctx.config.gobdMode) && prepareEntry(draft, ctx).ok;
        return { t, draft, as: post ? ("posted" as const) : ("draft" as const) };
      });
    return { ctx, account, create, booked };
  }

  /** What bookIn would do with transactions that aren't stored yet; writes nothing. */
  async planIn(db: Db, companyId: string, rows: readonly BankTransactionRow[]): Promise<ImportBookings> {
    return summary(await this.plan(db, companyId, rows, { save: false }), rows.length);
  }

  /** Books open transactions against "Unzugeordnet". The caller holds the ledger lock. */
  async bookIn(db: Db, companyId: string, which: Which, evenIfBooked = false): Promise<ImportBookings> {
    const chosen = "ids" in which ? new Set(which.ids) : undefined;
    // oldest first; within a day in the order of the statement
    const rows = (await this.openIn(db, companyId)).filter((t) => (chosen ? chosen.has(t.id) : "importId" in which && t.importId === which.importId)).reverse();
    const p = await this.plan(db, companyId, rows, { save: true, evenIfBooked });
    for (const { t, draft, as } of p.create) {
      await this.ledger.createIn(db, companyId, draft, as, p.ctx);
      await this.setEntry(db, companyId, t.id, draft.id, "book_bank_transaction", { entry: draft.id, as }, true);
    }
    return summary(p, rows.length);
  }

  /** Books transactions the import left open; all or none. */
  book(companyId: string, ids: readonly string[], evenIfBooked: boolean): Promise<ImportBookings> {
    return this.ledger.locked(companyId, async (db) => {
      const wanted = new Set(ids);
      const rows = (await this.openIn(db, companyId)).filter((t) => wanted.has(t.id));
      if (rows.length !== wanted.size) refuse("bank_not_open", "a transaction is already booked, undecided or gone; reload and try again");
      const p = await this.plan(db, companyId, rows, { save: false });
      if (p.account === undefined) refuse("bank_no_unassigned", "the chart has no account for unassigned transactions");
      const [first] = p.booked.values();
      if (first && !evenIfBooked) refuse("bank_maybe_booked", `probably booked already: ${first.date} ${first.text}`, { date: first.date, text: first.text });
      return this.bookIn(db, companyId, { ids }, evenIfBooked);
    });
  }

  /** The transaction is the money side of a booking that exists already: linked, nothing is posted. */
  linkBooked(companyId: string, txId: string, entryId: string): Promise<void> {
    return this.ledger.locked(companyId, async (db, c) => {
      const open = await this.openIn(db, companyId);
      const t = open.find((x) => x.id === txId);
      if (!t) return refuse("bank_not_open", "the transaction is already booked, undecided or gone; reload and try again");
      if ((await this.bookedIn(db, companyId, c, open)).get(txId)?.entryId !== entryId) refuse("bank_link_gone", "the booking doesn't match the transaction any more; reload and try again");
      await this.setEntry(db, companyId, t.id, entryId, "link_bank_transaction", { entry: entryId });
    });
  }

  /** Takes a link made by hand back; the booking stays, the transaction is open again. */
  unlink(companyId: string, txId: string): Promise<void> {
    return this.ledger.locked(companyId, async (db) => {
      const t = (await this.transactionsIn(db, companyId)).find((x) => x.id === txId);
      if (!t?.entryId || t.auto) return refuse("bank_not_linked", "the transaction has no linked booking; reload");
      await this.setEntry(db, companyId, t.id, null, "unlink_bank_transaction", { entry: t.entryId });
    });
  }

  private async setEntry(db: Db, companyId: string, txId: string, entryId: string | null, action: string, data: Record<string, unknown>, auto = false): Promise<void> {
    const [r] = await db.all<Row>(
      `UPDATE bank_transaction SET entry_id = ?, auto_entry = ?, updated_at = ?, version = version + 1, origin_device = ?
        WHERE id = ? AND company_id = ? AND tenant_id = ? AND entry_id IS ${entryId === null ? "NOT NULL" : "NULL"} RETURNING version`,
      [entryId, auto ? entryId : null, this.env.now().toISOString(), this.ctx.deviceId, txId, companyId, this.ctx.tenantId],
    );
    if (!r) return refuse("bank_not_open", "the transaction was changed in the meantime; reload and try again");
    await this.repo.logChange(db, companyId, "bank_transaction", txId, Number(r.version), "update");
    await this.repo.appendAuditIn(db, { companyId, action, entity: "bank_transaction", entityId: txId, data });
  }
}

function summary(p: Planned, total: number): ImportBookings {
  const posted = p.create.filter((c) => c.as === "posted").length;
  return { posted, draft: p.create.length - posted, open: total - p.create.length, ...(p.account !== undefined ? { account: p.account } : {}) };
}
