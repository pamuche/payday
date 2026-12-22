import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LANGUAGES, setLanguage, type Language } from "./i18n";

const NAV = ["dashboard", "bookings", "rules", "documents", "reports", "settings"] as const;

function useDarkMode(): [boolean, (v: boolean) => void] {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem("payday.dark");
    return saved ? saved === "1" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("payday.dark", dark ? "1" : "0");
  }, [dark]);
  return [dark, setDark];
}

function ServerStatus() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ["version"],
    queryFn: async () => {
      const r = await fetch("/api/version");
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as { version: string };
    },
  });
  const text = q.isPending
    ? t("status.loading")
    : q.isError
      ? t("status.offline")
      : t("status.connected", { version: q.data.version });
  return (
    <p data-testid="server-status" className="text-sm text-slate-500 dark:text-slate-400">
      {t("status.server")}: {text}
    </p>
  );
}

export function App() {
  const { t, i18n } = useTranslation();
  const [dark, setDark] = useDarkMode();
  const [page, setPage] = useState<(typeof NAV)[number]>("dashboard");

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <aside className="w-56 shrink-0 border-r border-slate-200 p-4 dark:border-slate-700">
        <h1 className="text-xl font-semibold">{t("app.title")}</h1>
        <p className="mb-6 text-xs text-slate-500">{t("app.subtitle")}</p>
        <label className="mb-1 block text-xs text-slate-500">{t("company.switcher")}</label>
        <select disabled className="mb-6 w-full rounded border border-slate-300 bg-transparent p-1 text-sm dark:border-slate-600">
          <option>{t("company.none")}</option>
        </select>
        <nav className="flex flex-col gap-1">
          {NAV.map((key) => (
            <button
              key={key}
              onClick={() => setPage(key)}
              className={`rounded px-2 py-1 text-left text-sm ${
                page === key ? "bg-slate-200 dark:bg-slate-700" : "hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              {t(`nav.${key}`)}
            </button>
          ))}
        </nav>
      </aside>
      <main className="flex-1 p-6">
        <header className="mb-8 flex items-center justify-end gap-3">
          <label className="text-sm">
            {t("settings.language")}{" "}
            <select
              data-testid="language"
              value={i18n.language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              className="rounded border border-slate-300 bg-transparent p-1 dark:border-slate-600"
            >
              {Object.entries(LANGUAGES).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            data-testid="dark-toggle"
            onClick={() => setDark(!dark)}
            className="rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-600"
          >
            {dark ? t("settings.lightMode") : t("settings.darkMode")}
          </button>
        </header>
        <h2 className="mb-2 text-2xl font-semibold">{t(`nav.${page}`)}</h2>
        {page === "dashboard" && (
          <>
            <p className="mb-1">{t("dashboard.welcome")}</p>
            <p className="mb-6 text-slate-500">{t("dashboard.empty")}</p>
          </>
        )}
        <ServerStatus />
      </main>
    </div>
  );
}
