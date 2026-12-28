import { useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ledgerApi } from "../api/client";
import { useCompany } from "../company";
import { useTabs } from "./context";
import { hrefTitle, type Tab } from "./model";

const SCREENS: Record<string, string> = {
  "/": "dashboard",
  "/book": "book",
  "/bank": "bank",
  "/journal": "journal",
  "/accounts": "accounts",
  "/trial-balance": "trialBalance",
  "/partners": "partners",
  "/settings": "settings",
  "/setup": "setup",
  "/chart": "chart",
  "/tax-codes": "taxCodes",
  "/company-settings": "companySettings",
};

/** Title of a tab or a menu entry: the user's name, else screen name (+ account for a Kontoblatt). */
export function useHrefTitle() {
  const { t } = useTranslation();
  const companyId = useCompany().current?.id;
  const accounts = useQuery({
    queryKey: ["accounts", companyId],
    queryFn: () => ledgerApi(companyId!).accounts(),
    enabled: !!companyId,
  });
  return (href: string) =>
    hrefTitle(
      href,
      (path) => t(`nav.${SCREENS[path] ?? "dashboard"}`),
      (no) => {
        const name = accounts.data?.find((a) => a.number === no)?.name;
        return name ? t("tabs.account", { no, name }) : t("tabs.accountNo", { no });
      },
    );
}

/** Tab strip above the work area: switch, rename (double-click), drag to reorder, close, new. */
export function TabBar() {
  const { t } = useTranslation();
  const { set, open, close, activate, rename, move, duplicate } = useTabs();
  const title = useHrefTitle();
  const [editing, setEditing] = useState<string>();
  const [draft, setDraft] = useState("");
  const [drag, setDrag] = useState<string>();
  const label = (tab: Tab) => tab.title ?? title(tab.href);

  const onKey = (e: KeyboardEvent, tab: Tab, i: number) => {
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      move(tab.id, i + (e.key === "ArrowLeft" ? -1 : 1));
    } else if (e.key === "F2") {
      setDraft(label(tab));
      setEditing(tab.id);
    } else if (e.key === "Delete" && set.tabs.length > 1) close(tab.id);
  };

  return (
    <div role="tablist" aria-label={t("tabs.label")} className="flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto">
      {set.tabs.map((tab, i) => {
        const active = tab.id === set.active;
        return (
          <div
            key={tab.id}
            draggable={editing !== tab.id}
            onDragStart={(e) => {
              setDrag(tab.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => drag && e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag) move(drag, i);
              setDrag(undefined);
            }}
            onDragEnd={() => setDrag(undefined)}
            data-testid={`tab-${i}`}
            className={`group flex max-w-56 shrink-0 items-center rounded-t-sm border border-b-0 text-sm ${
              active ? "border-border bg-bg font-semibold" : "border-transparent bg-subtle text-muted hover:text-text"
            }`}
          >
            {editing === tab.id ? (
              <input
                autoFocus
                data-testid="tab-rename"
                aria-label={t("tabs.rename")}
                className="m-0.5 w-40 rounded-sm border border-border bg-surface px-1 py-0.5 text-sm"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => {
                  rename(tab.id, draft);
                  setEditing(undefined);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") setEditing(undefined);
                }}
              />
            ) : (
              <button
                type="button"
                role="tab"
                aria-selected={active}
                title={t("tabs.hint")}
                className="min-w-0 truncate px-2.5 py-1.5 text-left"
                onClick={() => activate(tab.id)}
                onAuxClick={(e) => e.button === 1 && set.tabs.length > 1 && close(tab.id)}
                onDoubleClick={() => {
                  setDraft(label(tab));
                  setEditing(tab.id);
                }}
                onKeyDown={(e) => onKey(e, tab, i)}
              >
                {label(tab)}
              </button>
            )}
            {set.tabs.length > 1 && (
              <button
                type="button"
                data-testid={`tab-close-${i}`}
                aria-label={t("tabs.close", { name: label(tab) })}
                className="mr-1 rounded-sm px-1 text-muted hover:bg-border hover:text-text"
                onClick={() => close(tab.id)}
              >
                ×
              </button>
            )}
          </div>
        );
      })}
      <button
        type="button"
        data-testid="tab-duplicate"
        aria-label={t("tabs.duplicate")}
        title={t("tabs.duplicate")}
        className="mb-0.5 shrink-0 rounded-sm px-2 py-1 text-muted hover:bg-subtle hover:text-text"
        onClick={() => duplicate(set.active)}
      >
        ⧉
      </button>
      <button
        type="button"
        data-testid="tab-new"
        aria-label={t("tabs.new")}
        title={t("tabs.new")}
        className="mb-0.5 shrink-0 rounded-sm px-2 py-1 text-muted hover:bg-subtle hover:text-text"
        onClick={() => open("/")}
      >
        +
      </button>
    </div>
  );
}
