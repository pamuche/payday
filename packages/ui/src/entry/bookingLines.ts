import type { JournalLineDto } from "../api/client";

// How a Kontoblatt shows the other side of a booking (C20). A booking between two accounts is
// complete in its first line; only a split booking needs the lines of the whole booking.

/** The other accounts of a booking, largest amount first (equal amounts in booking order). */
export function counterAccountsBySize(lines: readonly JournalLineDto[], account: string): string[] {
  const net = new Map<string, bigint>();
  for (const l of lines) {
    if (l.account === account) continue;
    const c = BigInt(l.amount);
    net.set(l.account, (net.get(l.account) ?? 0n) + (l.side === "debit" ? c : -c));
  }
  const size = (a: string) => {
    const c = net.get(a)!;
    return c < 0n ? -c : c;
  };
  return [...net.keys()].sort((a, b) => (size(a) === size(b) ? 0 : size(a) > size(b) ? -1 : 1));
}

/** True when the first line can't say everything: more than two lines, or a line with its own text. */
export function needsLines(lines: readonly JournalLineDto[], entryText: string): boolean {
  return lines.length > 2 || lines.some((l) => !!l.text && l.text !== entryText);
}

/** The lines as in a Buchungssatz: Soll first, then Haben, otherwise in booking order. */
export function debitFirst(lines: readonly JournalLineDto[]): JournalLineDto[] {
  return [...lines.filter((l) => l.side === "debit"), ...lines.filter((l) => l.side === "credit")];
}
