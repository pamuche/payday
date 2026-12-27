import { DateInput } from "../components/DateInput";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ledgerApi, type Account, type DraftDto } from "../api/client";
import { AccountPicker } from "../booking/AccountPicker";
import { CheckIcon, CloseIcon, DrawerIcon, EditIcon } from "../components/IconButton";
import { errorText } from "../pages/Journal";
import { applyInline, inlineForm, type InlineForm } from "./inline";

// Editing a booking in its table row (journal and Kontoblatt alike). Only offered where the
// server marks the booking `editable` (GobdPolicy: relaxed mode); the server checks again.

const INPUT = "min-h-8 w-full rounded-sm border border-border-strong bg-surface px-1.5 text-text";

export function useInlineEdit(companyId: string, accounts: readonly Account[], onMessage: (text: string, tone?: "info" | "error") => void) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const qc = useQueryClient();
  const [state, setState] = useState<{ id: string; draft: DraftDto; form: InlineForm }>();
  const [busy, setBusy] = useState(false);

  const start = async (id: string) => {
    try {
      const e = await api.entry(id);
      if (!e.editable || !e.draft) return onMessage(t("entry.notEditable"), "error");
      setState({ id, draft: e.draft, form: inlineForm(e.draft, lang) });
    } catch (err) {
      onMessage(errorText(err), "error");
    }
  };
  const cancel = () => setState(undefined);
  const save = async () => {
    if (!state) return;
    const d = applyInline(state.draft, state.form, lang);
    if (d === "bad_amount") return onMessage(t("journal.filter.badAmount"), "error");
    setBusy(true);
    try {
      const e = await api.updateEntry(d);
      setState(undefined);
      onMessage(t("entry.saved", { no: `${e.fiscalYear.label}/${e.number}` }));
      await Promise.all(["entries", "ledger", "susa", "entry"].map((k) => qc.invalidateQueries({ queryKey: [k, companyId] })));
    } catch (err) {
      onMessage(errorText(err), "error");
    }
    setBusy(false);
  };
  const set = (patch: Partial<InlineForm>) => setState((s) => (s ? { ...s, form: { ...s.form, ...patch } } : s));
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") cancel();
  };
  const f = state?.form;

  /** Inputs for the table cells; undefined where the field can't be edited in the row. */
  const input = {
    date: (): ReactNode => f && <DateInput data-testid="inline-date" aria-label={t("book.date")} className={INPUT} value={f.date} onKeyDown={keys} onChange={(e) => set({ date: e.target.value })} />,
    text: (): ReactNode => f && <input data-testid="inline-text" aria-label={t("book.text")} className={INPUT} value={f.text} onKeyDown={keys} onChange={(e) => set({ text: e.target.value })} />,
    amount: (): ReactNode =>
      f?.amount !== undefined ? (
        <input data-testid="inline-amount" inputMode="decimal" aria-label={t("journal.col.amount")} className={`${INPUT} num text-right`} value={f.amount} onKeyDown={keys} onChange={(e) => set({ amount: e.target.value })} />
      ) : undefined,
    account: (side: "debit" | "credit"): ReactNode =>
      f?.[side] !== undefined ? (
        <AccountPicker hideLabel label={t(side === "debit" ? "book.debit" : "book.credit")} accounts={accounts} value={f[side]} testId={`inline-${side}`} onChange={(a) => a && set({ [side]: a })} />
      ) : undefined,
  };

  const setLine = (i: number, patch: Partial<InlineForm["lines"][number]>) =>
    setState((s) => (s ? { ...s, form: { ...s.form, lines: s.form.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) } } : s));
  /** Inputs for one account line of the booking being edited (account, amount, line text). */
  const lineInput = {
    account: (i: number): ReactNode =>
      f?.lines[i] && (
        <AccountPicker hideLabel label={t("book.account")} accounts={accounts} value={f.lines[i].account} testId={`inline-line-${i}-account`} onChange={(a) => a && setLine(i, { account: a })} />
      ),
    amount: (i: number): ReactNode =>
      f?.lines[i] && (
        <input data-testid={`inline-line-${i}-amount`} inputMode="decimal" aria-label={t("journal.col.amount")} className={`${INPUT} num text-right`} value={f.lines[i].amount} onKeyDown={keys} onChange={(e) => setLine(i, { amount: e.target.value })} />
      ),
    text: (i: number): ReactNode =>
      f?.lines[i] && (
        <input data-testid={`inline-line-${i}-text`} aria-label={t("book.lineText")} className={INPUT} value={f.lines[i].text} onKeyDown={keys} onChange={(e) => setLine(i, { text: e.target.value })} />
      ),
  };

  /** The side of the other line of a two-line booking, seen from one account (Kontoblatt). */
  const counterSide = (account: string): "debit" | "credit" | undefined => {
    if (!f || f.debit === undefined || f.credit === undefined || !state) return undefined;
    const own = state.draft.lines.find((l) => l.account === account);
    return own ? (own.side === "debit" ? "credit" : "debit") : undefined;
  };

  /** Icons at the end of a row (shown on mouse-over): edit here, open in the drawer; while editing: save, cancel. */
  const actions = (row: { id: string; editable?: boolean | undefined }, open: () => void): ReactNode =>
    state?.id === row.id ? (
      <>
        <RowIcon testId="row-save" label={t("entry.saveRow")} onClick={() => void save()} disabled={busy}>
          <CheckIcon />
        </RowIcon>
        <RowIcon testId="row-cancel" label={t("common.cancel")} onClick={cancel}>
          <CloseIcon />
        </RowIcon>
      </>
    ) : (
      <>
        {row.editable && (
          <RowIcon testId="row-edit" label={t("entry.editRow")} onClick={() => void start(row.id)}>
            <EditIcon />
          </RowIcon>
        )}
        <RowIcon testId="row-open" label={t("entry.open")} onClick={open}>
          <DrawerIcon />
        </RowIcon>
      </>
    );

  return {
    editingId: state?.id,
    /** The booking being edited, as a draft (its lines without the computed tax lines). */
    draft: state?.draft,
    /** A folded two-line booking edits amount and accounts in its own row. */
    rowShortcuts: f?.amount !== undefined,
    input,
    lineInput,
    actions,
    counterSide,
  };
}

function RowIcon(p: { testId: string; label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" data-testid={p.testId} aria-label={p.label} title={p.label} disabled={p.disabled} onClick={p.onClick} className="rounded-sm p-1 text-muted hover:bg-surface hover:text-text disabled:opacity-40">
      {p.children}
    </button>
  );
}
