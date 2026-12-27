import i18next, { type TFunction } from "i18next";
import { formatDateText } from "./dates";

/** An issue from the core (ledger, config, accounts, rates): English `message`, optional `code` + `params`. */
export interface IssueLike {
  code?: string;
  message: string;
  params?: Record<string, string>;
}

/**
 * The issue in the app language: the text for `issue.<code>` with its params; the core's English
 * message when the code has no text (e.g. a new code from a newer server).
 */
export function issueText(t: TFunction, i: IssueLike | string): string {
  if (typeof i === "string") return i;
  if (!i.code) return i.message;
  const params: Record<string, string> = { ...i.params };
  // amounts come twice from the core: `debit` (German format) and `debitEn`; English texts use the En values
  if (i18next.language === "en")
    for (const [k, v] of Object.entries(params)) if (k.endsWith("En")) params[k.slice(0, -2)] = v;
  // dates in the app language (15.01.2026 in German)
  for (const [k, v] of Object.entries(params)) if (/^\d{4}-\d{2}-\d{2}$/.test(v)) params[k] = formatDateText(v, i18next.language);
  return t(`issue.${i.code}`, { ...params, defaultValue: i.message });
}
