import { BankFileError } from "@payday/bank";
import {
  Money, loanSplit, matchBooked, transactionDraft, transactionText,
  type BookedMovement, type ConfigCatalog, type EntryDraft, type IsoDate, type PostingContext, type TransactionBooking,
} from "@payday/core";
import { toRow, type BankTransactionRow } from "./bank-import.js";
import type { Db, TenantContext } from "./db.js";
import { LedgerError, LedgerService, type StoredEntry } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// The open bank transactions ("Zu buchen", PLAN E6): the user picks the Gegenkonto and books them.
// Rules that propose it come later, for every source (PLAN, section E).

export interface OpenTransaction {
  /** The bank transaction. */
  id: string;
  /** Booking text. */
  text: string;
  /** Loan instalment: Zins and Tilgung as named in the purpose. */
  split?: { interest: Money; principal: Money };
  /** A booking without bank transaction that is probably this one. */
  booked?: ExistingBooking;
}

/** A posted booking that moved money on a bank account. */
export interface ExistingBooking extends BookedMovement {
  number: number;
  fiscalYear: string;
  text: string;
}

/** One transaction to book, as the user saw and confirmed it. */
export interface BookItem {
  id: string;
  account: string;
  taxCode?: string | null;
  text: string;
  /** Zinskonto: split the instalment. */
  interestAccount?: string;
  /** The user has seen the warning and books it all the same. */
  evenIfBooked?: boolean;
}

type Row = Record<string, unknown>;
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
    private readonly env: Env = systemEnv,
  ) {
    this.repo = new TenantRepo(db, ctx, env);
    this.ledger = new LedgerService(db, ctx, catalog, env);
  }

  private tx<T>(companyId: string, fn: (db: Db) => Promise<T>): Promise<T> {
    this.repo.assertCompanyAllowed(companyId);
    return this.db.tx(async (db) => {
      const own = await db.all("SELECT id FROM company WHERE id = ? AND tenant_id = ?", [companyId, this.ctx.tenantId]);
      if (own.length !== 1) throw new LedgerError("company not accessible");
      return fn(db);
    }, this.ctx);
  }

  private async transactionsIn(db: Db, companyId: string): Promise<BankTransactionRow[]> {
    const rows = await db.all<Row>("SELECT * FROM bank_transaction WHERE company_id = ? AND tenant_id = ? AND status = 'imported' ORDER BY booking_date DESC, id DESC", [companyId, this.ctx.tenantId]);
    return rows.map(toRow);
  }

  /** The open transactions, newest first. */
  async open(companyId: string): Promise<OpenTransaction[]> {
    const c = await this.ledger.postingContext(companyId);
    return this.tx(companyId, async (db) => {
      const open = (await this.transactionsIn(db, companyId)).filter(isOpen);
      const found = await this.bookedIn(db, companyId, c, open);
      return open.map((t) => {
        const [split, booked] = [loanSplit(t), found.get(t.id)];
        return { id: t.id, text: transactionText(t), ...(split ? { split } : {}), ...(booked ? { booked } : {}) };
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
          await this.setEntry(db, companyId, t.id, e.id, "book_bank_transaction", { entry: e.id });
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

function draftOf(id: string, t: BankTransactionRow, c: PostingContext, a: TransactionBooking): EntryDraft {
  const bank = c.config.banks.find((b) => b.id === t.bankId);
  if (!bank) return refuse("bank_not_configured", `bank account ${t.bankId} is not configured`, { bank: t.bankId });
  if (bank.account === a.account || bank.account === a.interestAccount) return refuse("bank_own_account", "the Gegenkonto is the bank account itself", { account: bank.account });
  if (a.interestAccount === a.account) return refuse("bank_interest_same", "loan and interest need different accounts");
  if (a.interestAccount !== undefined && !loanSplit(t)) return refuse("bank_split", "the purpose names no Zins and Tilgung that add up to the amount");
  return transactionDraft(id, t, bank.account, a);
}
