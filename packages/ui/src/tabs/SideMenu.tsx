import { useState, type MouseEvent } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { newEntryId } from "../booking/format";
import { NAV } from "../nav";
import { useGo, useTabs } from "./context";
import { addItem, removeItem, renameItem, shiftItem } from "./menu";
import { useHrefTitle } from "./TabBar";

const linkCls = "rounded-sm px-2 py-1.5 text-sm text-nav-text no-underline hover:bg-nav-active/40";
const activeCls = "bg-nav-active text-on-nav-active font-semibold";
const iconBtn = "rounded-sm px-1 text-xs text-nav-muted hover:bg-nav-active/40 hover:text-nav-text disabled:opacity-30";

/** Ctrl/Cmd+click or middle-click on a menu entry opens it in a new work-area tab. */
function useNewTabClick() {
  const { open } = useTabs();
  return {
    onClick: (e: MouseEvent, href: string) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        open(href, true);
        return true;
      }
      return false;
    },
    onAuxClick: (e: MouseEvent, href: string) => {
      if (e.button === 1) {
        e.preventDefault();
        open(href, true);
      }
    },
  };
}

/** Side menu: the fixed standard menu or the user's personal menu, with a switch between them. */
export function SideMenu() {
  const { t } = useTranslation();
  const { menu, setMenu } = useTabs();
  return (
    <>
      <div role="group" aria-label={t("menu.switch")} className="mb-2 flex gap-0.5 px-2 text-xs">
        {(["standard", "personal"] as const).map((m) => (
          <button
            key={m}
            type="button"
            data-testid={`menu-${m}`}
            aria-pressed={menu.mode === m}
            onClick={() => setMenu((s) => ({ ...s, mode: m }))}
            className={`flex-1 rounded-sm px-2 py-1 ${menu.mode === m ? activeCls : "text-nav-muted hover:text-nav-text"}`}
          >
            {t(`menu.${m}`)}
          </button>
        ))}
      </div>
      {menu.mode === "standard" ? <StandardMenu /> : <PersonalMenu />}
    </>
  );
}

function StandardMenu() {
  const { t } = useTranslation();
  const nt = useNewTabClick();
  return (
    <nav data-testid="menu-standard-list" className="flex flex-wrap gap-0.5 md:flex-col">
      {NAV.map((n) => (
        <Link
          key={n.to}
          to={n.to}
          activeOptions={{ exact: n.to === "/" }}
          className={linkCls}
          activeProps={{ className: activeCls, "aria-current": "page" }}
          onClick={(e) => nt.onClick(e, n.to)}
          onAuxClick={(e) => nt.onAuxClick(e, n.to)}
        >
          {t(`nav.${n.key}`)}
        </Link>
      ))}
    </nav>
  );
}

function PersonalMenu() {
  const { t } = useTranslation();
  const { menu, setMenu, set } = useTabs();
  const go = useGo();
  const nt = useNewTabClick();
  const title = useHrefTitle();
  const here = useRouterState({ select: (s) => s.location.href });
  const [edit, setEdit] = useState(false);
  const [renaming, setRenaming] = useState<string>();
  const [draft, setDraft] = useState("");
  const activeTab = set.tabs.find((x) => x.id === set.active);
  const missing = NAV.filter((n) => !menu.personal.some((i) => i.href === n.to));
  const add = (href: string, label: string) => setMenu((m) => addItem(m, { id: newEntryId(), href, label }));
  const hereSaved = menu.personal.some((i) => i.href === here);

  return (
    <nav data-testid="menu-personal-list" className="flex flex-col gap-0.5">
      {!menu.personal.length && <p className="px-2 py-1 text-xs text-nav-muted">{t("menu.empty")}</p>}
      {menu.personal.map((item, i) => {
        const active = item.href === here;
        if (edit && renaming === item.id)
          return (
            <input
              key={item.id}
              autoFocus
              data-testid="menu-rename"
              aria-label={t("menu.rename")}
              className="mx-1 rounded-sm border border-nav-muted bg-nav px-1 py-1 text-sm text-nav-text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                setMenu((m) => renameItem(m, item.id, draft));
                setRenaming(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") setRenaming(undefined);
              }}
            />
          );
        return (
          <div key={item.id} className="flex items-center gap-0.5">
            <a
              href={item.href}
              data-testid={`menu-item-${i}`}
              aria-current={active ? "page" : undefined}
              className={`min-w-0 flex-1 truncate ${linkCls} ${active ? activeCls : ""}`}
              onClick={(e) => {
                if (nt.onClick(e, item.href)) return;
                e.preventDefault();
                go(item.href);
              }}
              onAuxClick={(e) => nt.onAuxClick(e, item.href)}
            >
              {item.label}
            </a>
            {edit && (
              <>
                <button type="button" className={iconBtn} aria-label={t("menu.up", { name: item.label })} disabled={i === 0} onClick={() => setMenu((m) => shiftItem(m, item.id, -1))}>↑</button>
                <button type="button" className={iconBtn} aria-label={t("menu.down", { name: item.label })} disabled={i === menu.personal.length - 1} onClick={() => setMenu((m) => shiftItem(m, item.id, 1))}>↓</button>
                <button
                  type="button"
                  className={iconBtn}
                  aria-label={t("menu.renameItem", { name: item.label })}
                  onClick={() => {
                    setDraft(item.label);
                    setRenaming(item.id);
                  }}
                >
                  ✎
                </button>
                <button type="button" data-testid={`menu-remove-${i}`} className={iconBtn} aria-label={t("menu.remove", { name: item.label })} onClick={() => setMenu((m) => removeItem(m, item.id))}>×</button>
              </>
            )}
          </div>
        );
      })}
      {edit && (
        <div className="mt-2 flex flex-col gap-1 px-1">
          <button
            type="button"
            data-testid="menu-add-current"
            disabled={hereSaved}
            className="rounded-sm border border-nav-muted px-2 py-1 text-left text-xs text-nav-text hover:bg-nav-active/40 disabled:opacity-40"
            onClick={() => add(here, activeTab?.title ?? title(here))}
          >
            {t("menu.addCurrent")}
          </button>
          {missing.length > 0 && (
            <select
              data-testid="menu-add-screen"
              aria-label={t("menu.addScreen")}
              className="rounded-sm border border-nav-muted bg-nav px-1 py-1 text-xs text-nav-text"
              value=""
              onChange={(e) => {
                const n = NAV.find((x) => x.to === e.target.value);
                if (n) add(n.to, t(`nav.${n.key}`));
              }}
            >
              <option value="">{t("menu.addScreen")}</option>
              {missing.map((n) => (
                <option key={n.to} value={n.to}>{t(`nav.${n.key}`)}</option>
              ))}
            </select>
          )}
        </div>
      )}
      <button
        type="button"
        data-testid="menu-edit"
        aria-pressed={edit}
        className="mt-2 self-start rounded-sm px-2 py-1 text-xs text-nav-muted hover:text-nav-text"
        onClick={() => {
          setEdit((v) => !v);
          setRenaming(undefined);
        }}
      >
        {edit ? t("menu.done") : t("menu.edit")}
      </button>
    </nav>
  );
}
