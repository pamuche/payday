import { isValidIban } from "../config.js";

/** Contacts are shared by all modules (customers, suppliers, tenants, lenders, …). PLAN 3.9/3.10. */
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
