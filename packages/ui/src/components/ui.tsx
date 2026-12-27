import type { CSSProperties, ButtonHTMLAttributes, ReactNode } from "react";

// Basic building blocks of the Warm + Dicht theme. Colours only via theme tokens.

type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover border-transparent font-semibold",
  secondary: "bg-surface text-text border-border-strong hover:bg-subtle",
  ghost: "bg-transparent text-text border-transparent hover:bg-subtle",
  danger: "bg-surface text-danger border-danger hover:bg-danger-soft",
};

export function Button({ variant = "secondary", className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...rest}
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-sm border px-3 text-sm disabled:opacity-50 ${VARIANTS[variant]} ${className}`}
    />
  );
}

export function Panel({ title, actions, children, className = "", headerStyle }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; headerStyle?: CSSProperties | undefined }) {
  return (
    <section className={`rounded-md border border-border bg-surface ${className}`}>
      {(title || actions) && (
        <header data-testid="panel-header" style={headerStyle} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {actions}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
        {subtitle && <p className="mt-0.5 text-muted">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "error" }) {
  return (
    <p className={`rounded-sm border px-3 py-2 text-sm ${tone === "error" ? "border-danger bg-danger-soft text-danger" : "border-border bg-subtle text-muted"}`}>
      {children}
    </p>
  );
}
