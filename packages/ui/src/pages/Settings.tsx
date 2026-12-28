import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAppearance } from "../appearance";
import { useCompany } from "../company";
import type { DisplaySetting } from "../display";
import { LANGUAGES, type Language } from "../i18n";
import { PALETTES, resolveMode, type ModeSetting } from "../theme/theme";
import { ErrorNotice } from "../components/SaveFlow";
import { Panel } from "../components/ui";
import { SettingsLayout, settingsSection } from "../settings/SettingsLayout";
import { CompaniesPanel, LogoPanel } from "./Companies";
import { CategoriesPanel } from "./Categories";
import { CompanySettings, isConfigSection } from "./CompanySettings";

const SWATCHES = [
  "nav",
  "accent",
  "accent-2",
  "bg",
  "surface",
  "text",
] as const;

export function SettingsPage() {
  const { section: name } = useSearch({ strict: false }) as { section?: string };
  const { current } = useCompany();
  const section = settingsSection(name, !!current);
  const config = isConfigSection(section) ? section : undefined;
  // Once opened, the form stays (hidden) while other sections are shown: entries aren't lost.
  const [opened, setOpened] = useState(false);
  if (config && !opened) setOpened(true);
  const [dirty, setDirty] = useState(false);
  return (
    <SettingsLayout active={section} locked={dirty}>
      {section === "companies" && <CompaniesPanel locked={dirty} />}
      {section === "appearance" && <AppearancePanel />}
      {section === "categories" && <CategoriesPanel />}
      {current && section === "company" && <LogoPanel company={current} />}
      {current && opened && <CompanySettings key={current.id} id={current.id} section={config} onDirty={setDirty} />}
    </SettingsLayout>
  );
}

/** Palette, light/dark, booking lists and language of the company in use. A choice applies at once. */
export function AppearancePanel() {
  const { t } = useTranslation();
  const { current } = useCompany();
  const { shown, ready, change, error } = useAppearance();
  if (!ready) return null;
  const lang = shown.language;
  const mode = resolveMode(shown.mode);
  return (
    <Panel title={t("settings.appearance")}>
      <fieldset>
        <legend className="mb-2 text-sm text-muted">
          {t("settings.palette")}
        </legend>
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2"
          role="radiogroup"
        >
          {PALETTES.map((p) => {
            const active = p.id === shown.palette;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`palette-${p.id}`}
                onClick={() => change({ palette: p.id })}
                className={`flex flex-col gap-2 rounded-md border p-2 text-left ${active ? "border-accent ring-2 ring-accent" : "border-border hover:border-border-strong"}`}
              >
                <span
                  className="flex h-8 overflow-hidden rounded-sm border border-border"
                  aria-hidden="true"
                >
                  {SWATCHES.map((s) => (
                    <span
                      key={s}
                      className="flex-1"
                      style={{ background: p[mode][s] }}
                    />
                  ))}
                </span>
                <span className="text-sm font-medium">{p.name[lang]}</span>
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="mt-4 flex flex-wrap gap-6">
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("settings.mode")}
          <select
            data-testid="mode"
            value={shown.mode}
            onChange={(e) =>
              change({ mode: e.target.value as ModeSetting })
            }
            className="min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text"
          >
            <option value="system">{t("settings.modeSystem")}</option>
            <option value="light">{t("settings.lightMode")}</option>
            <option value="dark">{t("settings.darkMode")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("settings.rows")}
          <select
            data-testid="display-rows"
            value={shown.rows}
            onChange={(e) => change({ rows: e.target.value as DisplaySetting["rows"] })}
            className="min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text"
          >
            <option value="one">{t("settings.rowsOne")}</option>
            <option value="two">{t("settings.rowsTwo")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("settings.amounts")}
          <select
            data-testid="display-amounts"
            value={shown.amounts}
            onChange={(e) => change({ amounts: e.target.value as DisplaySetting["amounts"] })}
            className="min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text"
          >
            <option value="columns">{t("settings.amountsColumns")}</option>
            <option value="signed">{t("settings.amountsSigned")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("settings.language")}
          <select
            data-testid="language"
            value={lang}
            onChange={(e) => change({ language: e.target.value as Language })}
            className="min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text"
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-3 text-xs text-muted">{current ? t("settings.storedWithCompany", { company: current.name }) : t("settings.storedLocally")}</p>
      <ErrorNotice error={error} />
    </Panel>
  );
}
