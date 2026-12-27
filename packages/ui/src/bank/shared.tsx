import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, type BankIssueDto, type StoredBankTxDto } from "../api/client";
import { SignedAmount } from "../components/Amount";
import { Button, Notice } from "../components/ui";
import { formatDateText } from "../dates";
import { issueText } from "../issues";

// Parts used by the bank screen and the import configuration editor.

export const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-sm text-text";
const PAGE = 200;

/** Issue codes of a refused request. */
export const issueCodes = (error: unknown): string[] =>
  error instanceof ApiError ? ((error.body as { issues?: BankIssueDto[] } | null)?.issues ?? []).map((i) => i.code) : [];

export const useLang = () => (useTranslation().i18n.language === "en" ? "en" : "de");

/** The server's reason in the app language. */
export function ProblemNotice({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  const issues = error instanceof ApiError ? (error.body as { issues?: BankIssueDto[] } | null)?.issues : undefined;
  return (
    <div data-testid="bank-error" className="mt-3">
      <Notice tone="error">{issues?.length ? issues.map((i) => issueText(t, i)).join(" · ") : (error as Error).message}</Notice>
    </div>
  );
}

export interface TxRow {
  key: string;
  tx: Pick<StoredBankTxDto, "bookingDate" | "amount" | "name" | "iban" | "purpose">;
  status: string;
  muted?: boolean;
  note?: string | undefined;
  actions?: ReactNode;
}

/** Transactions, the first 200 at once. */
export function TxTable({ rows, testId }: { rows: TxRow[]; testId: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [shown, setShown] = useState(PAGE);
  return (
    <div className="overflow-x-auto">
      <table data-testid={testId} className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-muted">
            {(["date", "name", "purpose", "amount", "status"] as const).map((c) => (
              <th key={c} className={`py-1 pr-3 font-normal ${c === "amount" ? "text-right" : ""}`}>{t(`bank.col.${c}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, shown).map((r) => (
            <tr key={r.key} className={`border-b border-border align-top ${r.muted ? "text-muted" : ""}`}>
              <td className="num whitespace-nowrap py-1 pr-3 text-left!">{formatDateText(r.tx.bookingDate, lang)}</td>
              <td className="py-1 pr-3">
                {r.tx.name ?? ""}
                {r.tx.iban && <span className="num block text-left! text-xs text-muted">{r.tx.iban}</span>}
              </td>
              <td className="min-w-48 break-words py-1 pr-3">{r.tx.purpose}</td>
              <td className="num whitespace-nowrap py-1 pr-3 text-right"><SignedAmount cents={BigInt(r.tx.amount)} lang={lang} /></td>
              <td className="py-1">
                {r.status}
                {r.note && <span className="block text-xs text-muted">{r.note}</span>}
                {r.actions}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown && <Button className="mt-2" onClick={() => setShown((n) => n + PAGE)}>{t("bank.more", { n: Math.min(PAGE, rows.length - shown) })}</Button>}
    </div>
  );
}

