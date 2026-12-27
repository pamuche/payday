import { isValidIban } from "../config.js";

/** Contacts are shared by all modules (customers, suppliers, tenants, lenders, …). PLAN 3.9/3.10, C18. */
export const PARTY_ROLES = [
  "customer",
  "supplier",
  "tenant",
  "lender",
  "employee",
  "authority",
  "other",
] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];

export interface Party {
  id: string;
  name: string;
  roles: PartyRole[];
  iban?: string;
  vatId?: string;
  email?: string;
  address?: string;
  /** Personenkonto number as Debitor (customers) and as Kreditor (suppliers). */
  debitorNo?: string;
  kreditorNo?: string;
  /** Inactive contacts are hidden from the booking dialog; their bookings stay. */
  active?: boolean;
}

export function checkParty(p: Party): string[] {
  const out: string[] = [];
  if (!p.name.trim()) out.push("name is empty");
  if (p.roles.length === 0) out.push("a contact needs at least one role");
  for (const r of p.roles)
    if (!(PARTY_ROLES as readonly string[]).includes(r))
      out.push(`unknown role ${r}`);
  if (new Set(p.roles).size !== p.roles.length) out.push("duplicate role");
  if (p.iban !== undefined && !isValidIban(p.iban)) out.push("invalid IBAN");
  if (p.vatId !== undefined && !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(p.vatId))
    out.push("invalid VAT id");
  return out;
}

// ---- Personenkonten (C18) ----------------------------------------------------------------
// HGB asks that open items per partner can be traced, not for one ledger account each. PayDay books
// on the collective accounts (Forderungen, Verbindlichkeiten) with the contact as a reference
// (part of the posted record), and gives each contact DATEV-style Personenkonto numbers from the
// chart's ranges for display and export. Master data (name, address, IBAN) can change at any time
// (logged); the numbers are fixed once the contact has bookings.

export interface DigitRange {
  from: string;
  to: string;
}
export interface PersonalAccountRanges {
  debitor: DigitRange;
  kreditor: DigitRange;
}

/** The next free number in a range: one above the highest used, or the start. Undefined when full. */
export function nextPersonalNumber(range: DigitRange, used: Iterable<string>): string | undefined {
  let max = BigInt(range.from) - 1n;
  for (const n of used)
    if (n.length === range.from.length && n >= range.from && n <= range.to && BigInt(n) > max) max = BigInt(n);
  const next = (max + 1n).toString().padStart(range.from.length, "0");
  return next <= range.to ? next : undefined;
}

/** What a change to a stored contact may not do. `inUse`: the contact has bookings. */
export function checkPartyChange(before: Party, after: Party, inUse: boolean): string[] {
  const out = checkParty(after);
  if (inUse) {
    if (before.debitorNo && after.debitorNo !== before.debitorNo)
      out.push("the Debitor number can't change once the contact has bookings");
    if (before.kreditorNo && after.kreditorNo !== before.kreditorNo)
      out.push("the Kreditor number can't change once the contact has bookings");
  }
  return out;
}

/**
 * Personenkonten are a sub-ledger (Nebenbuch) of collective accounts (Sammelkonten) in the
 * general ledger: a contact posted on a receivables account becomes a Debitor, on a payables
 * account a Kreditor. The accounts are found by chart role, never by number.
 */
export const COLLECTIVE_ROLES = {
  debitor: ["forderungen_ll"],
  kreditor: ["verbindlichkeiten_ll"],
} as const;

export type PersonalKind = keyof typeof COLLECTIVE_ROLES;

/** Which contacts of an entry need which Personenkonto: lines with a contact on a collective account. */
export function personalAccountsNeeded(
  lines: readonly { account: string; partyId?: string | undefined }[],
  roles: Readonly<Record<string, string>>,
): Map<string, Set<PersonalKind>> {
  const kindOf = new Map<string, PersonalKind>();
  for (const kind of ["debitor", "kreditor"] as const)
    for (const r of COLLECTIVE_ROLES[kind]) if (roles[r]) kindOf.set(roles[r], kind);
  const out = new Map<string, Set<PersonalKind>>();
  for (const l of lines) {
    const kind = kindOf.get(l.account);
    if (!kind || !l.partyId) continue;
    const set = out.get(l.partyId) ?? new Set<PersonalKind>();
    set.add(kind);
    out.set(l.partyId, set);
  }
  return out;
}
