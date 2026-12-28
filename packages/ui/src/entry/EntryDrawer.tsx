import { DateInput } from "../components/DateInput";
import { AccountName } from "./accountLines";
import { SignedAmount } from "../components/Amount";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CategorySetting } from "@payday/core";
import { ledgerApi, type Account, type EntryDetailDto } from "../api/client";
import { ExpertBooking } from "../booking/ExpertBooking";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { partnerLabel, usePartners } from "../booking/PartnerPicker";
import { formatCents } from "../booking/format";
import { Button, Notice } from "../components/ui";
import { CloseIcon } from "../components/IconButton";
import { useDisplay } from "../display";
import { useHasVat } from "../vat";
import { EntryDocuments } from "../documents/EntryDocuments";
import { errorText } from "../pages/Journal";

// One booking in a drawer from the right, the same from the journal and the Kontoblatt.
// Where the server says the booking may be changed (relaxed mode, GobdPolicy), it opens in the
// expert grid for detailed editing; otherwise it shows the lines, categories and Storno.

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";
const today = () => new Date().toISOString().slice(0, 10);

/** Width of the drawer; pages leave this space free on wide screens so the list stays usable. */
export const DRAWER_SPACE = "xl:pr-[44rem]";

export function EntryDrawer(p: {
  companyId: string;
  entryId: string;
  byNo: Map<string, Account>;
  categories: readonly CategorySetting[];
  onClose: () => void;
  /** A message for the page after a change (saved, Storno, categories). */
  onMessage: (text: string, tone?: "info" | "error") => void;
}) {
  const { t } = useTranslation();
  const api = useMemo(() => ledgerApi(p.companyId), [p.companyId]);
  const entry = useQuery({ queryKey: ["entry", p.companyId, p.entryId], queryFn: () => api.entry(p.entryId) });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && p.onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [p]);
  const e = entry.data;
  const no = e ? `${e.fiscalYear.label}/${e.number}` : "";
  // strict mode: a posted booking is corrected by Storno + new entry (not for Stornos or reversed ones)
  const correctable = !!e && !e.editable && !!e.draft && e.status === "posted" && !e.reverses && !e.reversedBy;
  const [correcting, setCorrecting] = useState(false);
  return (
    <aside
      data-testid="entry-drawer"
      aria-label={t("entry.title", { no })}
      className="fixed right-0 top-0 z-30 flex h-full w-full max-w-[44rem] flex-col border-l border-border-strong bg-surface shadow-lg"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-semibold">
          {t("entry.title", { no })}
          {e && <span className="ml-2 text-sm font-normal text-muted">{e.date} · {e.text}</span>}
        </h2>
        <button type="button" data-testid="drawer-close" aria-label={t("ledger.close")} title={t("ledger.close")} className="rounded-sm p-1 text-muted hover:bg-subtle hover:text-text" onClick={p.onClose}>
          <CloseIcon />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        {entry.isError && <Notice tone="error">{errorText(entry.error)}</Notice>}
        {entry.isLoading && <p className="text-sm text-muted">{t("status.loading")}</p>}
        {e?.editable && e.draft ? (
          <>
            <p className="mb-3 text-sm text-muted">{t("entry.editableHint")}</p>
            <ExpertBooking
              key={e.id + e.number}
              companyId={p.companyId}
              edit={{
                draft: e.draft,
                categories: e.categories,
                onSaved: () => {
                  p.onMessage(t("entry.saved", { no }));
                  p.onClose();
                },
              }}
            />
          </>
        ) : correcting && e?.draft ? (
          <>
            <p data-testid="entry-correct-hint" className="mb-3 text-sm text-muted">{t("entry.correctHint")}</p>
            <ExpertBooking
              key={`c${e.id}`}
              companyId={p.companyId}
              edit={{
                draft: e.draft,
                categories: e.categories,
                correct: true,
                onSaved: () => undefined,
                onCorrected: (r) => {
                  const it = r.items[0];
                  p.onMessage(
                    it?.created
                      ? t("entry.corrected", { no, storno: `${it.fiscalYear}/${it.reversal?.number}`, created: `${it.fiscalYear}/${it.created.number}` })
                      : t("entry.saved", { no }),
                  );
                  p.onClose();
                },
              }}
            />
            <button type="button" className="mt-2 text-sm text-muted hover:text-text" onClick={() => setCorrecting(false)}>{t("entry.correctCancel")}</button>
          </>
        ) : (
          e && (
            <>
              {correctable && (
                <div className="mb-3">
                  <Button data-testid="entry-correct" onClick={() => setCorrecting(true)}>{t("entry.correct")}</Button>
                </div>
              )}
              <EntryDetail entry={e} companyId={p.companyId} byNo={p.byNo} categories={p.categories} onMessage={p.onMessage} />
            </>
          )
        )}
        {e?.status === "posted" && <EntryDocuments companyId={p.companyId} entryId={e.id} />}
      </div>
    </aside>
  );
}

/** Lines, categories (editable at any time, C14), Storno links and the Storno form. */
function EntryDetail(p: {
  entry: EntryDetailDto;
  companyId: string;
  byNo: Map<string, Account>;
  categories: readonly CategorySetting[];
  onMessage: (text: string, tone?: "info" | "error") => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const qc = useQueryClient();
  const api = useMemo(() => ledgerApi(p.companyId), [p.companyId]);
  const [display] = useDisplay();
  const e = p.entry;
  const no = `${e.fiscalYear.label}/${e.number}`;
  const vat = useHasVat();
  const partners = usePartners(p.companyId);
  const partnerOf = new Map((partners.data ?? []).map((x) => [x.id, x]));
  const withPartner = e.lines.some((l) => l.partyId);
  const canReverse = e.status === "posted" && !e.reverses && !e.reversedBy;
  const [stornoOpen, setStornoOpen] = useState(false);
  const [date, setDate] = useState(() => (today() > e.date ? today() : e.date));
  const [text, setText] = useState(() => t("journal.stornoText", { no, text: e.text }));
  const [busy, setBusy] = useState(false);
  const refresh = () => Promise.all(["entries", "ledger", "susa", "entry", "batches"].map((k) => qc.invalidateQueries({ queryKey: [k, p.companyId] })));
  const signedCols = display.amounts === "signed";
  return (
    <div data-testid="entry-detail" className="space-y-3 text-sm">
      <table className="w-full">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 font-medium">{t("book.account")}</th>
            {withPartner && <th className="py-1 font-medium">{t("book.partner")}</th>}
            <th className="py-1 font-medium">{t("book.lineText")}</th>
            {signedCols ? (
              <th className="num py-1 text-right font-medium">{t("ledger.col.amount")}</th>
            ) : (
              <>
                <th className="num py-1 text-right font-medium">{t("book.debit")}</th>
                <th className="num py-1 text-right font-medium">{t("book.credit")}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {e.lines.map((l, i) => (
            <tr key={i} className="border-t border-border">
              <td className="py-1">
                <AccountName account={l.account} taxCode={l.taxCode} byNo={p.byNo} vat={vat} />
              </td>
              {withPartner && (
                <td className="py-1" data-testid="detail-partner">
                  {l.partyId ? (partnerOf.get(l.partyId) ? partnerLabel(partnerOf.get(l.partyId)!) : "…") : ""}
                </td>
              )}
              <td className="py-1">{l.text ?? ""}</td>
              {signedCols ? (
                <td className="num py-1 text-right"><SignedAmount cents={l.side === "debit" ? BigInt(l.amount) : -BigInt(l.amount)} lang={lang} /></td>
              ) : (
                <>
                  <td className="num py-1 text-right">{l.side === "debit" ? formatCents(l.amount, lang) : ""}</td>
                  <td className="num py-1 text-right">{l.side === "credit" ? formatCents(l.amount, lang) : ""}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {p.categories.length > 0 && (
        <CategoryEditor
          entryDate={e.date}
          categories={p.categories}
          values={e.categories ?? {}}
          onSave={async (values) => {
            try {
              await api.setCategories(e.id, values);
              p.onMessage(t("categories.savedFor", { no }));
              await refresh();
            } catch (err) {
              p.onMessage(errorText(err), "error");
            }
          }}
        />
      )}
      {e.reversesNo && <p className="text-muted">{t("journal.reversesNo", { no: e.reversesNo })}</p>}
      {e.reversedBy && <p className="text-muted">{t("journal.reversedByNo", { no: e.reversedBy.no })}</p>}
      {canReverse && !stornoOpen && (
        <Button variant="danger" data-testid="entry-storno" onClick={() => setStornoOpen(true)}>
          {t("journal.storno")}
        </Button>
      )}
      {stornoOpen && (
        <form
          data-testid="storno-form"
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (ev) => {
            ev.preventDefault();
            setBusy(true);
            try {
              const r = await api.reverse(e.id, date, text);
              setStornoOpen(false);
              p.onMessage(t("journal.reversed", { no, storno: `${r.fiscalYear.label}/${r.number}` }));
              await refresh();
            } catch (err) {
              p.onMessage(errorText(err), "error");
            }
            setBusy(false);
          }}
        >
          <label className="grid gap-1">
            <span className="text-muted">{t("journal.stornoDate")}</span>
            <DateInput data-testid="storno-date" required className={INPUT} value={date} min={e.date} onChange={(ev) => setDate(ev.target.value)} />
          </label>
          <label className="grid flex-1 gap-1">
            <span className="text-muted">{t("journal.stornoTextLabel")}</span>
            <input data-testid="storno-text" className={INPUT} value={text} onChange={(ev) => setText(ev.target.value)} />
          </label>
          <Button type="submit" variant="danger" data-testid="storno-confirm" disabled={busy || !date}>
            {t("journal.stornoConfirm")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setStornoOpen(false)}>
            {t("common.cancel")}
          </Button>
        </form>
      )}
    </div>
  );
}

/** Categories of one booking; they can be changed at any time, also after posting (C14). */
function CategoryEditor(p: { entryDate: string; categories: readonly CategorySetting[]; values: Record<string, string>; onSave: (v: Record<string, string>) => Promise<void> }) {
  const { t } = useTranslation();
  const [values, setValues] = useState(p.values);
  const [busy, setBusy] = useState(false);
  // categories the booking has but that are no longer active on its date stay visible
  const shown = p.categories.map((c) => (p.values[c.id] ? alwaysActive(c) : c));
  const changed = p.categories.some((c) => (values[c.id] ?? "").trim() !== (p.values[c.id] ?? ""));
  return (
    <form
      data-testid="entry-categories"
      className="space-y-2"
      onSubmit={async (ev) => {
        ev.preventDefault();
        setBusy(true);
        // every category is sent, so a cleared field removes the value
        await p.onSave(Object.fromEntries(p.categories.map((c) => [c.id, values[c.id] ?? ""])));
        setBusy(false);
      }}
    >
      <CategoryFields categories={shown} date={p.entryDate} values={values} onChange={setValues} testId="entry-cat" />
      <Button type="submit" data-testid="entry-categories-save" disabled={!changed || busy}>
        {t("categories.saveEntry")}
      </Button>
    </form>
  );
}
