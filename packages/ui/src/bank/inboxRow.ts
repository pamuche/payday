import type { BookItemDto, OpenBankTxDto } from "../api/client";

// What the user entered for an open bank transaction, and what is booked from it. Pure.

export interface Choice {
  account?: string | undefined;
  /** Zinskonto, only for a loan instalment. */
  interest?: string | undefined;
  /** "auto" (the account decides) or a tax code. */
  tax?: string;
  /** The user's tick; without it a transaction with a Gegenkonto is ticked. */
  ticked?: boolean;
}

/** A probable double booking is never ticked by itself. */
export const isTicked = (o: OpenBankTxDto, c: Choice | undefined): boolean => !!c?.account && (c.ticked ?? !o.booked);

export function bookItem(o: OpenBankTxDto, c: Choice): BookItemDto {
  const split = o.split && c.interest;
  return {
    id: o.id,
    account: c.account!,
    text: o.text,
    ...(c.tax && c.tax !== "auto" && !split ? { taxCode: c.tax } : {}),
    ...(split ? { interestAccount: c.interest! } : {}),
    ...(o.booked ? { evenIfBooked: true } : {}),
  };
}
