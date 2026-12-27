import { issueText } from "../issues";
import { useTranslation } from "react-i18next";
import type { Account, PreviewDto } from "../api/client";
import { formatCents } from "./format";

// The debit/credit lines as the core will post them (server preview), shared by both modes.

export function Preview({ data, pending, byNo, lang, empty }: { data: PreviewDto | undefined; pending: boolean; byNo: Map<string, Account>; lang: "de" | "en"; empty: boolean }) {
  const { t } = useTranslation();
  if (empty) return <p className="text-sm text-muted">{t("book.previewEmpty")}</p>;
  if (!data) return <p className="text-sm text-muted">{t("status.loading")}</p>;
  if (!data.ok)
    return (
      <ul data-testid="book-issues" className="list-disc pl-5 text-sm text-danger">
        {data.issues.map((i, n) => <li key={n}>{issueText(t, i)}</li>)}
      </ul>
    );
  const sum = (side: string) => data.value.lines.filter((l) => l.side === side).reduce((a, l) => a + BigInt(l.amount), 0n);
  return (
    <table data-testid="book-preview" className={`w-full text-sm ${pending ? "opacity-60" : ""}`}>
      <thead>
        <tr className="text-left text-muted">
          <th className="py-1 font-medium">{t("book.account")}</th>
          <th className="num py-1 font-medium">{t("book.debit")}</th>
          <th className="num py-1 font-medium">{t("book.credit")}</th>
        </tr>
      </thead>
      <tbody>
        {data.value.lines.map((l, i) => (
          <tr key={i} className="border-t border-border">
            <td className="py-1">
              <span className="num mr-2 inline-block w-12 text-left text-muted">{l.account}</span>
              {byNo.get(l.account)?.name}
              {l.kind === "tax" && <span className="ml-1 text-xs text-muted">({l.taxCode})</span>}
            </td>
            <td className="num py-1">{l.side === "debit" ? formatCents(l.amount, lang) : ""}</td>
            <td className="num py-1">{l.side === "credit" ? formatCents(l.amount, lang) : ""}</td>
          </tr>
        ))}
        <tr className="border-t border-border-strong font-semibold">
          <td className="py-1">{t("book.sum")}</td>
          <td className="num py-1">{formatCents(sum("debit"), lang)}</td>
          <td className="num py-1">{formatCents(sum("credit"), lang)}</td>
        </tr>
      </tbody>
    </table>
  );
}
