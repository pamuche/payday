import type { JournalLine, PostedEntry } from "./types.js";

/** A hash function supplied by the caller (e.g. SHA-256 hex). The core does no I/O or crypto itself. */
export type Hasher = (data: string) => string;

/** prevHash of the first entry in a company's chain. */
export const GENESIS_HASH = "0".repeat(64);

function line(l: JournalLine): unknown {
  return {
    account: l.account,
    side: l.side,
    amount: l.amount.cents.toString(),
    kind: l.kind,
    taxCode: l.taxCode ?? null,
    taxRate: l.taxRate ?? null,
    taxBase: l.taxBase?.cents.toString() ?? null,
    text: l.text ?? null,
    partyId: l.partyId ?? null,
    contractRef: l.contractRef ?? null,
    objectId: l.objectId ?? null,
    costCategory: l.costCategory ?? null,
  };
}

/** Stable text of everything a posted entry says. Field order is fixed; changing it breaks old chains. */
export function canonicalEntry(e: Omit<PostedEntry, "hash">): string {
  return JSON.stringify({
    v: 1,
    id: e.id,
    fiscalYear: e.fiscalYear.start,
    number: e.number,
    date: e.date,
    text: e.text,
    lines: e.lines.map(line),
    documentIds: [...e.documentIds],
    reverses: e.reverses ?? null,
    source: e.source?.module ?? null,
    postedAt: e.postedAt,
    postedBy: e.postedBy ?? null,
    prevHash: e.prevHash ?? null,
  });
}

export function hashEntry(
  e: Omit<PostedEntry, "hash">,
  hasher: Hasher,
): string {
  return hasher(canonicalEntry(e));
}

export type ChainCheck =
  | { ok: true; checked: number }
  | { ok: false; entryId: string; number: number; reason: "hash" | "link" };

/**
 * Verify the hash chain of a company's posted entries, in posting order.
 * Entries without a hash (posted in relaxed mode) are not part of the chain.
 */
export function verifyChain(
  entries: readonly PostedEntry[],
  hasher: Hasher,
): ChainCheck {
  let prev = GENESIS_HASH;
  let checked = 0;
  for (const e of entries) {
    if (e.hash === undefined) continue;
    if (e.prevHash !== prev)
      return { ok: false, entryId: e.id, number: e.number, reason: "link" };
    const { hash, ...rest } = e;
    if (hashEntry(rest, hasher) !== hash)
      return { ok: false, entryId: e.id, number: e.number, reason: "hash" };
    prev = hash;
    checked++;
  }
  return { ok: true, checked };
}
