import { formatCents, signed } from "../booking/format";

/** An amount with + (Soll) or − (Haben); negative amounts are red everywhere. */
export function SignedAmount({ cents, lang }: { cents: bigint; lang: "de" | "en" }) {
  return <span className={cents < 0n ? "text-danger" : ""}>{signed(cents, lang)}</span>;
}

/** A plain amount; red when negative. */
export function Amount({ cents, lang }: { cents: bigint; lang: "de" | "en" }) {
  return <span className={cents < 0n ? "text-danger" : ""}>{formatCents(cents, lang)}</span>;
}
