import { useEffect, useRef, useState, type ReactNode } from "react";

export interface FeatureItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

/** Small icon (lightning bolt) for the feature menu button. */
export const FeatureIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
    <path d="M9 1 3 9h4l-1 6 6-8H8l1-6z" fill="currentColor" />
  </svg>
);
export const PenIcon = () => (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
    <path d="M8.5 1.5 10.5 3.5 4 10H2V8z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);
export const BookIcon = () => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14">
    <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

/**
 * A screen's feature menu: an icon button that opens a short list of actions for what is on
 * screen (e.g. "Buchen" on a Kontoblatt). Escape or a click outside closes it.
 */
export function FeatureMenu({ label, items, testId }: { label: string; items: FeatureItem[]; testId: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        data-testid={testId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-9 items-center gap-1 rounded-sm border border-border-strong bg-surface px-2 text-text hover:bg-subtle"
      >
        <FeatureIcon />
        <span aria-hidden="true" className="text-xs">▾</span>
      </button>
      {open && (
        <ul role="menu" aria-label={label} className="absolute right-0 top-full z-20 mt-1 min-w-52 rounded-sm border border-border bg-surface py-1 shadow-md">
          {items.map((it) => (
            <li key={it.id} role="none">
              <button
                type="button"
                role="menuitem"
                data-testid={`${testId}-${it.id}`}
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false);
                  it.onSelect();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-subtle disabled:opacity-40"
              >
                <span className="w-4 text-muted">{it.icon}</span>
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
