import type { Account, PartyDto } from "../api/client";

// Personenkonten (C18) as entries of the Kontoblatt's account search: every contact with a
// Debitor or Kreditor number. They are a sub-ledger of the Sammelkonten, not chart accounts.

export interface PersonalAccount {
  account: Account;
  partyId: string;
  kind: "debitor" | "kreditor";
}

export function personalAccounts(parties: readonly PartyDto[]): PersonalAccount[] {
  const out: PersonalAccount[] = [];
  for (const p of parties) {
    if (p.debitorNo) out.push({ partyId: p.id, kind: "debitor", account: { number: p.debitorNo, name: p.name, type: "asset", auto: false, active: p.active } });
    if (p.kreditorNo) out.push({ partyId: p.id, kind: "kreditor", account: { number: p.kreditorNo, name: p.name, type: "liability", auto: false, active: p.active } });
  }
  return out;
}
