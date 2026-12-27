import { useFloating } from "../components/floating";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHasVat } from "../vat";
import type { Account } from "../api/client";

// Account search (combobox): by number prefix or any part of the name.
// Keyboard: ↓/↑ move, Enter picks, Escape closes.

export function accountMatches(a: Account, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return a.number.startsWith(s) || a.name.toLowerCase().includes(s);
}

export function AccountPicker({
  label,
  accounts,
  value,
  onChange,
  testId,
  invalid,
  hideLabel,
}: {
  label: string;
  accounts: readonly Account[];
  value: string | undefined;
  onChange: (number: string | undefined) => void;
  testId?: string;
  invalid?: boolean;
  /** In a grid: the label is for screen readers only. */
  hideLabel?: boolean;
}) {
  const vat = useHasVat();
  const { t } = useTranslation();
  const id = useId();
  const selected = accounts.find((a) => a.number === value);
  const [text, setText] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const floating = useFloating<HTMLInputElement>(open);
  const [active, setActive] = useState(0);
  const shown = text ?? (selected ? `${selected.number} ${selected.name}` : "");
  const hits = useMemo(
    () => accounts.filter((a) => a.active && accountMatches(a, text ?? "")).slice(0, 50),
    [accounts, text],
  );

  function pick(a: Account | undefined) {
    onChange(a?.number);
    setText(undefined);
    setOpen(false);
  }

  return (
    <div className="relative flex flex-col gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm text-muted"}>{label}</label>
      <input
        ref={floating.ref}
        id={id}
        data-testid={testId}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && hits[active] ? `${id}-${hits[active].number}` : undefined}
        aria-invalid={invalid}
        autoComplete="off"
        value={shown}
        placeholder={t("book.searchAccount")}
        onFocus={(e) => {
          setOpen(true);
          e.target.select();
        }}
        onBlur={() => setTimeout(() => { setOpen(false); setText(undefined); }, 120)}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
          if (!e.target.value) onChange(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter" && open && hits[active]) { e.preventDefault(); pick(hits[active]); }
          else if (e.key === "Escape") { setOpen(false); setText(undefined); }
        }}
        className="min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text aria-[invalid=true]:border-danger"
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" style={floating.style} className="z-40 max-h-72 overflow-auto rounded-sm border border-border-strong bg-surface py-0.5 shadow-lg">
          {hits.length === 0 && <li className="px-2 py-1 text-sm text-muted">{t("book.noAccount")}</li>}
          {hits.map((a, i) => (
            <li
              key={a.number}
              id={`${id}-${a.number}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(a); }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer gap-2 px-2 py-1 text-sm ${i === active ? "bg-accent-soft" : ""}`}
            >
              <span className="num w-14 text-left text-muted">{a.number}</span>
              <span className="flex-1">{a.name}</span>
              {vat && a.auto && a.taxCode && <span className="text-xs text-muted">{a.taxCode}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
