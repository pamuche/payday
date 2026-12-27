import type { BatchChangeDto } from "../api/client";

// The batch panel's form (C15) and the change it sends. Only what is switched on is changed.

export interface BatchForm {
  dateOn: boolean;
  date: string;
  textOn: boolean;
  text: string;
  replace: { from?: string | undefined; to?: string | undefined }[];
  taxOn: boolean;
  taxAccount?: string | undefined;
  /** "none" = no tax, otherwise a tax code. */
  taxCode: string;
  partyOn: boolean;
  /** Only lines of this account (none = every line). */
  partyAccount?: string | undefined;
  /** none = remove the partner. */
  partyId?: string | undefined;
  /** Categories to set (empty = unchanged). */
  categories: Record<string, string>;
  /** Categories to remove. */
  removeCategories: string[];
}

export const emptyBatchForm = (): BatchForm => ({
  dateOn: false,
  date: "",
  textOn: false,
  text: "",
  replace: [{}],
  taxOn: false,
  taxCode: "none",
  partyOn: false,
  categories: {},
  removeCategories: [],
});

export function batchChangeFrom(f: BatchForm): BatchChangeDto {
  const change: BatchChangeDto = {};
  if (f.dateOn && f.date) change.date = f.date;
  if (f.textOn) change.text = f.text;
  const pairs = f.replace.filter((r): r is { from: string; to: string } => !!r.from && !!r.to && r.from !== r.to);
  if (pairs.length) change.replaceAccounts = pairs.map(({ from, to }) => ({ from, to }));
  if (f.taxOn && f.taxAccount) change.setTaxCode = { account: f.taxAccount, code: f.taxCode === "none" ? null : f.taxCode };
  if (f.partyOn) change.setParty = { account: f.partyAccount ?? null, partyId: f.partyId ?? null };
  const cats: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.categories)) if (v.trim()) cats[k] = v.trim();
  for (const k of f.removeCategories) cats[k] = "";
  if (Object.keys(cats).length) change.categories = cats;
  return change;
}

export const isEmptyChange = (c: BatchChangeDto) => Object.keys(c).length === 0;
