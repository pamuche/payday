import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Notice } from "./ui";

// The one way PayDay screens change stored settings (docs/UI.md): "Änderungen prüfen" asks the
// server for a preview, the change list shows old → new, only then "Speichern"; problems as one
// error notice; "Abbrechen" leaves without saving.

export interface ChangeRow {
  path: string;
  before?: unknown;
  after?: unknown;
}

const show = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Field, old value (struck through) and new value of every change. */
export function ChangeTable({ changes, testId, format = show }: { changes: readonly ChangeRow[]; testId: string; format?: (v: unknown) => string }) {
  const { t } = useTranslation();
  return (
    <table data-testid={testId} className="mt-3 w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted">
          <th className="py-1 pr-3 font-normal">{t("save.field")}</th>
          <th className="py-1 pr-3 font-normal">{t("save.before")}</th>
          <th className="py-1 font-normal">{t("save.after")}</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.path} className="border-t border-border">
            <td className="py-1 pr-3 font-mono text-xs">{c.path}</td>
            <td className="py-1 pr-3 text-muted line-through">{format(c.before)}</td>
            <td className="py-1">{format(c.after)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Prüfen / Speichern / Abbrechen in one place. Without `onCheck` (e.g. creating) only Speichern;
 * Speichern appears after a successful check otherwise.
 */
export function SaveActions(p: {
  prefix: string;
  ready: boolean;
  busy: boolean;
  onCheck?: (() => void) | undefined;
  onSave: () => void;
  onCancel?: (() => void) | undefined;
  saveLabel?: string;
  /** Test id of the save button when it isn't `<prefix>-save` (e.g. partner-create). */
  saveTestId?: string;
  cancelLabel?: string;
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {p.onCheck && (
        <Button data-testid={`${p.prefix}-check`} onClick={p.onCheck} disabled={p.busy}>
          {t("save.check")}
        </Button>
      )}
      {(p.ready || !p.onCheck) && (
        <Button variant="primary" data-testid={p.saveTestId ?? `${p.prefix}-save`} onClick={p.onSave} disabled={p.busy}>
          {p.saveLabel ?? t("save.save")}
        </Button>
      )}
      {p.extra}
      {p.onCancel && (
        <Button variant="ghost" onClick={p.onCancel}>
          {p.cancelLabel ?? t("common.cancel")}
        </Button>
      )}
    </div>
  );
}

/** Errors the same everywhere: one notice, issues joined. */
export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="mt-2">
      <Notice tone="error">{error instanceof Error ? error.message : String(error)}</Notice>
    </div>
  );
}

/** An empty list: what is missing and, if possible, what to do. */
export function EmptyState({ children, action, testId }: { children: ReactNode; action?: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="flex flex-col items-start gap-2 rounded-sm border border-dashed border-border-strong px-4 py-6 text-sm text-muted">
      <p>{children}</p>
      {action}
    </div>
  );
}
