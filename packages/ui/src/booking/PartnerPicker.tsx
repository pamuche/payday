import { useFloating } from "../components/floating";
import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { partiesApi, type PartyDto } from "../api/client";

// Geschäftspartner search (C18): by name or Debitor/Kreditor number. Only active partners.
// Keyboard: ↓/↑ move, Enter picks, Escape closes. Clearing the field removes the partner.

export function partnerMatches(p: PartyDto, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return (
    p.name.toLowerCase().includes(s) ||
    (p.debitorNo ?? "").startsWith(s) ||
    (p.kreditorNo ?? "").startsWith(s)
  );
}

export function partnerLabel(p: PartyDto): string {
  const no = p.kreditorNo ?? p.debitorNo;
  return no ? `${no} ${p.name}` : p.name;
}

export function usePartners(companyId: string) {
  return useQuery({ queryKey: ["parties", companyId], queryFn: () => partiesApi(companyId).list() });
}

export function PartnerPicker({
  companyId,
  label,
  value,
  onChange,
  testId,
  hideLabel,
}: {
  companyId: string;
  label: string;
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  testId?: string;
  hideLabel?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const parties = usePartners(companyId);
  const all = parties.data ?? [];
  const selected = all.find((p) => p.id === value);
  const [text, setText] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const floating = useFloating<HTMLInputElement>(open);
  const [active, setActive] = useState(0);
  const shown = text ?? (selected ? partnerLabel(selected) : "");
  const hits = useMemo(() => all.filter((p) => p.active && partnerMatches(p, text ?? "")).slice(0, 50), [all, text]);

  function pick(p: PartyDto | undefined) {
    onChange(p?.id);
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
        autoComplete="off"
        value={shown}
        placeholder={t("book.searchPartner")}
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
        className="min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text"
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" style={floating.style} className="z-40 max-h-72 overflow-auto rounded-sm border border-border-strong bg-surface py-0.5 shadow-lg">
          {hits.length === 0 && <li className="px-2 py-1 text-sm text-muted">{t("book.noPartner")}</li>}
          {hits.map((p, i) => (
            <li
              key={p.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(p); }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer gap-2 px-2 py-1 text-sm ${i === active ? "bg-accent-soft" : ""}`}
            >
              <span className="num w-14 text-left text-muted">{p.kreditorNo ?? p.debitorNo ?? ""}</span>
              <span className="flex-1">{p.name}</span>
              <span className="text-xs text-muted">
                {[p.debitorNo && t("partners.badge.debitor"), p.kreditorNo && t("partners.badge.kreditor")].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** List cell (C18): "70000 Name" with a Debitor/Kreditor badge per partner. */
export function PartnerCell({ ids, byId }: { ids: readonly string[] | undefined; byId: ReadonlyMap<string, PartyDto> }) {
  const { t } = useTranslation();
  if (!ids?.length) return null;
  return (
    <span data-testid="partner-cell" className="inline-flex flex-wrap gap-x-2">
      {ids.map((id) => {
        const p = byId.get(id);
        if (!p) return <span key={id}>…</span>;
        return (
          <span key={id} className="inline-flex items-center gap-1">
            <span>{partnerLabel(p)}</span>
            {p.kreditorNo && <span className="rounded-full bg-subtle px-1.5 text-xs">{t("partners.badge.kreditor")}</span>}
            {p.debitorNo && <span className="rounded-full bg-accent-soft px-1.5 text-xs">{t("partners.badge.debitor")}</span>}
          </span>
        );
      })}
    </span>
  );
}
