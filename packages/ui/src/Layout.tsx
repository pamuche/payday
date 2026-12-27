import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCompany } from "./company";
import { CompanyLogo } from "./components/CompanyLogo";
import { FiscalYearPill, FiscalYearProvider } from "./fiscal-year";
import { TabsProvider, useTabs } from "./tabs/context";
import { TabBar } from "./tabs/TabBar";
import { SideMenu } from "./tabs/SideMenu";

export { NAV } from "./nav";

/**
 * Top left of the side menu: the logo of the company in use, "PayDay" and the company name.
 * A click on the logo opens the list of the companies chosen in Settings › Firmen.
 */
function CompanySwitcher() {
  const { t } = useTranslation();
  const { menuCompanies, current, select } = useCompany();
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
  const others = menuCompanies.filter((c) => c.id !== current?.id);
  return (
    <div ref={box} className="relative mb-4 flex items-center gap-2.5 px-2">
      {current ? (
        <button
          type="button"
          data-testid="company-logo"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={t("company.switch")}
          title={t("company.switch")}
          disabled={others.length === 0}
          onClick={() => setOpen((o) => !o)}
          className="shrink-0 rounded-sm p-0.5 hover:ring-2 hover:ring-nav-text/50 disabled:hover:ring-0"
        >
          <CompanyLogo company={current} size={36} />
        </button>
      ) : null}
      <div className="min-w-0">
        <h1 className="text-lg font-bold leading-tight">{t("app.title")}</h1>
        <p data-testid="current-company" className="truncate text-xs text-nav-muted" title={current?.name}>
          {current?.name ?? t("app.subtitle")}
        </p>
      </div>
      {open && others.length > 0 && (
        <ul
          role="listbox"
          data-testid="company-list"
          aria-label={t("company.switch")}
          className="absolute left-2 top-full z-30 mt-1 min-w-56 rounded-sm border border-border bg-surface py-1 text-text shadow-md"
        >
          {others.map((c) => (
            <li key={c.id} role="option" aria-selected={false}>
              <button
                type="button"
                data-testid={`switch-${c.name}`}
                onClick={() => {
                  select(c.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-subtle"
              >
                <CompanyLogo company={c} size={22} />
                <span className="truncate">{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One work area per tab: switching tabs gives the screen a fresh start with that tab's state. */
function TabMain({ children }: { children: ReactNode }) {
  const { set } = useTabs();
  return (
    <main key={set.active} className="px-6 py-5">
      {children}
    </main>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  return (
    <FiscalYearProvider>
      <TabsProvider>
      <div className="flex min-h-screen flex-wrap bg-bg text-text">
        <aside className="w-full shrink-0 bg-nav px-3 py-4 text-nav-text md:w-52">
          <CompanySwitcher />
          <SideMenu />
        </aside>
        <div className="min-w-0 flex-[999_1_560px]">
          <header className="flex items-end gap-3 border-b border-border bg-surface px-6 pt-2">
            <TabBar />
            <div className="mb-1.5 flex shrink-0 items-center gap-4">
              <FiscalYearPill />
            </div>
          </header>
          <TabMain>{children}</TabMain>
        </div>
      </div>
      </TabsProvider>
    </FiscalYearProvider>
  );
}
