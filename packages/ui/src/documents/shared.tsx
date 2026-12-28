import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { documentsApi, type DocumentDto } from "../api/client";
import { formatCents } from "../booking/format";
import { formatDateText } from "../dates";

// Parts of the document screen and of the documents in the booking drawer.

export const DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
/** Types the browser may show; the server decides them by the content. Everything else is only downloaded. */
const SHOWN = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

export const useDocuments = (companyId: string) => useQuery({ queryKey: ["documents", companyId], queryFn: documentsApi(companyId).list });

export const useRefreshDocuments = (companyId: string) => {
  const qc = useQueryClient();
  return () => Promise.all(["documents", "document-proposals"].map((k) => qc.invalidateQueries({ queryKey: [k, companyId] })));
};

export function documentsByEntry(documents: readonly DocumentDto[]): Map<string, DocumentDto[]> {
  const out = new Map<string, DocumentDto[]>();
  for (const d of documents) for (const b of d.bookings) out.set(b.entryId, [...(out.get(b.entryId) ?? []), d]);
  return out;
}

export type DocumentFilter = "all" | "open" | "linked" | "problem";

/** The linked file was changed or is gone. */
export const hasProblem = (d: DocumentDto) => d.sourceState === "changed" || d.sourceState === "missing";

/** Every word must match name, number, contact, note, date, amount or a booking. */
export function filterDocuments(rows: readonly DocumentDto[], q: string, filter: DocumentFilter, partner: (id: string) => string | undefined, lang: "de" | "en"): DocumentDto[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((d) => {
    if (filter === "problem" ? !hasProblem(d) : filter !== "all" && (filter === "open") !== (d.bookings.length === 0)) return false;
    const text = [
      d.name, d.sourcePath, d.number, d.note, d.partyId && partner(d.partyId), d.date, d.date && formatDateText(d.date, lang), d.amount && formatCents(d.amount, lang),
      ...d.bookings.map((b) => `${b.fiscalYear ?? ""}/${b.number ?? ""} ${b.text}`),
    ].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function formatSize(bytes: number, lang: "de" | "en"): string {
  const [n, unit] = bytes < 1024 * 1024 ? [Math.max(1, Math.round(bytes / 1024)), "KB"] : [bytes / 1024 / 1024, "MB"];
  return `${n.toLocaleString(lang === "en" ? "en" : "de-DE", { maximumFractionDigits: 1 })} ${unit}`;
}

export function saveBlob(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** The document itself: PDF and pictures. */
export function DocumentView({ companyId, document: d, onError }: { companyId: string; document: DocumentDto; onError: (e: unknown) => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string>();
  const shown = SHOWN.includes(d.mime);
  useEffect(() => {
    if (!shown) return;
    let current: string | undefined;
    let left = false;
    documentsApi(companyId)
      .content(d.id)
      .then((b) => {
        if (left) return;
        current = URL.createObjectURL(new Blob([b], { type: d.mime }));
        setUrl(current);
      })
      .catch((e: unknown) => {
        if (!left) onError(e);
      });
    return () => {
      left = true;
      if (current) URL.revokeObjectURL(current);
    };
    // the content of a document never changes
  }, [companyId, d.id]);
  if (!shown) return <p className="text-sm text-muted">{t("documents.noPreview")}</p>;
  if (!url) return null;
  return d.mime === "application/pdf" ? (
    <iframe data-testid="document-view" title={d.name} src={url} className="h-96 w-full rounded-sm border border-border" />
  ) : (
    <img data-testid="document-view" alt={d.name} src={url} className="max-h-96 max-w-full rounded-sm border border-border" />
  );
}
