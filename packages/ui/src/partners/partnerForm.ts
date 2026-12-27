import type { PartyDto, PartyInput } from "../api/client";

// Form helpers for the Geschäftspartner screen (C18). Validation is on the server (core checkParty).

export type PartnerFilter = "all" | "debitor" | "kreditor" | "other";

export function emptyPartner(): PartyInput {
  return { name: "", roles: ["supplier"], active: true };
}

export function toInput(p: PartyDto): PartyInput {
  const out: PartyInput = { name: p.name, roles: [...p.roles], active: p.active };
  for (const k of ["iban", "vatId", "email", "address", "debitorNo", "kreditorNo"] as const) if (p[k]) out[k] = p[k];
  return out;
}

/** Search over name, Personenkonto numbers and IBAN; filter by Debitor/Kreditor; hide inactive. */
export function filterPartners(list: readonly PartyDto[], q: string, filter: PartnerFilter, onlyActive: boolean): PartyDto[] {
  const s = q.trim().toLowerCase().replace(/\s+/g, "");
  return list.filter((p) => {
    if (onlyActive && !p.active) return false;
    const isDeb = p.roles.includes("customer") || !!p.debitorNo;
    const isKred = p.roles.includes("supplier") || !!p.kreditorNo;
    if (filter === "debitor" && !isDeb) return false;
    if (filter === "kreditor" && !isKred) return false;
    if (filter === "other" && (isDeb || isKred)) return false;
    if (!s) return true;
    return (
      p.name.toLowerCase().replace(/\s+/g, "").includes(s) ||
      (p.debitorNo ?? "").startsWith(s) ||
      (p.kreditorNo ?? "").startsWith(s) ||
      (p.iban ?? "").toLowerCase().includes(s)
    );
  });
}

/** Switch a role on or off. */
export function toggleRole(roles: readonly PartyInput["roles"][number][], role: PartyInput["roles"][number], on: boolean) {
  const set = new Set(roles);
  if (on) set.add(role);
  else set.delete(role);
  return [...set];
}
