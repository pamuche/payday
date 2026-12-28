import type { ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useCompany } from "../company";
import { PageHeader } from "../components/ui";
import { useTabs } from "../tabs/context";
import { useHasVat } from "../vat";

// Frame of every settings screen: the sections at the side, one section shown at a time. All but
// "Firmen" belong to the company in use. It is picked above them: another choice switches the company
// and stays in the same section.

const COMPANY_SECTIONS = [
  "company",
  "appearance",
  "books",
  "vat",
  "banks",
  "modules",
  "categories",
  "chart",
  "taxCodes",
  "transfer",
] as const;
export type SettingsSection = "companies" | (typeof COMPANY_SECTIONS)[number];
/** Sections with a screen of their own. */
const OWN_ROUTE: Partial<Record<SettingsSection, "/chart" | "/tax-codes">> = { chart: "/chart", taxCodes: "/tax-codes" };

/** The section named in the URL; without a company only the list of companies and the appearance exist. */
export function settingsSection(name: string | undefined, hasCompany: boolean): SettingsSection {
  const s = COMPANY_SECTIONS.find((x) => x === name && !OWN_ROUTE[x]);
  return s && (hasCompany || s === "appearance") ? s : "companies";
}

/** `locked`: unsaved entries, which switching the company would lose. */
export function SettingsLayout({ active, locked = false, children }: { active: SettingsSection; locked?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const { companies, current } = useCompany();
  const { openIn } = useTabs();
  const href = useRouterState({ select: (s) => s.location.href });
  const vat = useHasVat();
  const groups: { title: string; company?: boolean; sections: SettingsSection[] }[] = [
    { title: t("settings.general"), sections: current ? ["companies"] : ["companies", "appearance"] },
    ...(current ? [{ title: current.name, company: true, sections: COMPANY_SECTIONS.filter((s) => vat || s !== "taxCodes") }] : []),
  ];
  const ofCompany = current && active !== "companies";
  return (
    <>
      <PageHeader title={t(`settings.section.${active}`)} subtitle={ofCompany ? `${t("nav.settings")} · ${current.name}` : t("nav.settings")} />
      <div className="flex flex-col gap-5 lg:flex-row">
        <nav aria-label={t("nav.settings")} data-testid="settings-nav" className="flex shrink-0 flex-col gap-4 lg:w-48">
          {groups.map((g) => (
            <div key={g.title}>
              {g.company && companies.length > 1 ? (
                <select
                  data-testid="settings-company"
                  aria-label={t("company.switch")}
                  title={locked ? t("companies.locked") : t("company.switch")}
                  disabled={locked}
                  value={current!.id}
                  onChange={(e) => openIn(e.target.value, active === "companies" ? "/settings?section=company" : href)}
                  className="mb-1 min-h-9 w-full max-w-xs rounded-sm border border-border-strong bg-surface px-2 text-sm font-semibold text-text disabled:opacity-50"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              ) : (
                <p className="mb-1 truncate px-2 text-xs font-semibold text-muted" title={g.title}>{g.title}</p>
              )}
              <ul className="flex flex-wrap gap-0.5 lg:flex-col">
                {g.sections.map((s) => {
                  const own = OWN_ROUTE[s];
                  return (
                    <li key={s}>
                      <Link
                        {...(own ? { to: own } : { to: "/settings" as const, search: { section: s } })}
                        data-testid={`settings-nav-${s}`}
                        aria-current={s === active ? "page" : undefined}
                        className={`block rounded-sm px-2 py-1.5 text-sm no-underline ${s === active ? "bg-accent-soft font-semibold text-text" : "text-text hover:bg-subtle"}`}
                      >
                        {t(`settings.section.${s}`)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
      </div>
    </>
  );
}
