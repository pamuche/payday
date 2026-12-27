import { useDisplay, type DisplaySetting } from "../display";
import { useTranslation } from "react-i18next";
import { LANGUAGES, setLanguage, type Language } from "../i18n";
import {
  PALETTES,
  resolveMode,
  useThemeSetting,
  type ModeSetting,
} from "../theme/theme";
import { PageHeader, Panel } from "../components/ui";
import { CompaniesPanel } from "./Companies";
import { CategoriesPanel } from "./Categories";
import { ChartLinkPanel } from "./Chart";

const SWATCHES = [
  "nav",
  "accent",
  "accent-2",
  "bg",
  "surface",
  "text",
] as const;

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("nav.settings")} subtitle={t("settings.subtitle")} />
      <div className="flex max-w-4xl flex-col gap-4">
        <CompaniesPanel />
        <CategoriesPanel />
        <ChartLinkPanel />
        <AppearancePanel />
      </div>
    </>
  );
}

/** Palette, light/dark and language (per user, stored in the browser). */
export function AppearancePanel() {
  const { t, i18n } = useTranslation();
  const [theme, setTheme] = useThemeSetting();
  const [display, setDisplay] = useDisplay();
  const lang = (i18n.language === "en" ? "en" : "de") as Language;
  const mode = resolveMode(theme.mode);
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
            const active = p.id === theme.palette;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`palette-${p.id}`}
                onClick={() => setTheme({ ...theme, palette: p.id })}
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
            value={theme.mode}
            onChange={(e) =>
              setTheme({ ...theme, mode: e.target.value as ModeSetting })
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
            value={display.rows}
            onChange={(e) => setDisplay({ ...display, rows: e.target.value as DisplaySetting["rows"] })}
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
            value={display.amounts}
            onChange={(e) => setDisplay({ ...display, amounts: e.target.value as DisplaySetting["amounts"] })}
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
            onChange={(e) => setLanguage(e.target.value as Language)}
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
      <p className="mt-3 text-xs text-muted">{t("settings.storedLocally")}</p>
    </Panel>
  );
}
