import type { ReactNode } from "react";

/**
 * One icon in a list header (journal, Kontoblatt, SuSa). `label` is the tooltip and the name
 * for screen readers; `badge` shows a count (selected rows, set filters).
 */
export function IconButton(p: {
  testId: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  badge?: number;
}) {
  return (
    <button
      type="button"
      data-testid={p.testId}
      aria-label={p.badge ? `${p.label} (${p.badge})` : p.label}
      title={p.label}
      aria-pressed={p.pressed}
      aria-expanded={p.pressed}
      disabled={p.disabled}
      onClick={p.onClick}
      className={`relative inline-flex min-h-9 min-w-9 items-center justify-center rounded-sm border px-2 hover:bg-subtle disabled:opacity-40 disabled:hover:bg-transparent ${
        p.pressed ? "border-accent text-accent" : "border-border-strong text-text"
      }`}
    >
      {p.icon}
      {!!p.badge && (
        <span className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-accent px-1 text-[10px] leading-4 text-on-accent">{p.badge}</span>
      )}
    </button>
  );
}

const svg = (children: ReactNode) => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    {children}
  </svg>
);
export const FilterIcon = () => svg(<path d="M1.5 2.5h13l-5 6v5l-3-1.5v-3.5z" />);
export const ColumnsIcon = () => svg(<><rect x="1.5" y="2.5" width="13" height="11" /><path d="M6 2.5v11M10.5 2.5v11" /></>);
export const BatchIcon = () => svg(<><rect x="1.5" y="5" width="9" height="9" /><path d="M4.5 2.5h9.5v9.5" /><path d="m3.5 9.5 2 2 3-4" /></>);
export const EditIcon = () => svg(<path d="M10.5 2 14 5.5 5.5 14H2v-3.5z" />);
export const CloseIcon = () => svg(<path d="m4 4 8 8M12 4l-8 8" />);
export const DrawerIcon = () => svg(<><rect x="1.5" y="2.5" width="13" height="11" /><path d="M9.5 2.5v11M11.5 6h1.5M11.5 8.5h1.5" /></>);
export const CheckIcon = () => svg(<path d="m2.5 8.5 3.5 3.5 7.5-8" />);

/** Two arrows: change the chosen item (e.g. the Kontoblatt's account). */
export function SwapIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 5h9l-2.5-2.5M13 11H4l2.5 2.5" />
    </svg>
  );
}
