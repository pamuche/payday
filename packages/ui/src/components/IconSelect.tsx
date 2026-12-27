import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A choice shown as one icon button; a click opens the options as a dropdown. The button's
 * label (tooltip, screen readers) names the setting and the current choice; `data-value`
 * carries the current value.
 */
export function IconSelect<T extends string>(p: {
  testId: string;
  label: string;
  icon: ReactNode;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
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
  const current = p.options.find((o) => o.value === p.value);
  const title = `${p.label}: ${current?.label ?? ""}`;
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        data-testid={p.testId}
        data-value={p.value}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={title}
        title={title}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex min-h-9 min-w-9 items-center justify-center rounded-sm border px-2 hover:bg-subtle ${open ? "border-accent text-accent" : "border-border-strong text-text"}`}
      >
        {p.icon}
      </button>
      {open && (
        <ul role="menu" aria-label={p.label} className="absolute right-0 top-full z-20 mt-1 min-w-64 rounded-sm border border-border bg-surface py-1 shadow-md">
          <li role="none" className="px-3 pb-1 pt-0.5 text-xs font-semibold uppercase tracking-wide text-muted">{p.label}</li>
          {p.options.map((o) => (
            <li key={o.value} role="none">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={o.value === p.value}
                data-testid={`${p.testId}-${o.value}`}
                onClick={() => {
                  setOpen(false);
                  p.onChange(o.value);
                }}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-subtle ${o.value === p.value ? "font-semibold text-accent" : ""}`}
              >
                <span aria-hidden="true" className="w-3">{o.value === p.value ? "✓" : ""}</span>
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const AccountsIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M5 4h9M5 8h9M5 12h9" />
    <circle cx="2" cy="4" r="0.9" fill="currentColor" />
    <circle cx="2" cy="8" r="0.9" fill="currentColor" />
    <circle cx="2" cy="12" r="0.9" fill="currentColor" />
  </svg>
);
export const TreeIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M2 3h5M5 3v10M5 8h4M5 13h4" />
    <rect x="9.5" y="6.5" width="4.5" height="3" />
    <rect x="9.5" y="11.5" width="4.5" height="3" />
  </svg>
);
export const PlusIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.8">
    <path d="M8 2.5v11M2.5 8h11" />
  </svg>
);
