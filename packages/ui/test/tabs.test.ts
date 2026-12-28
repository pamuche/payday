import { describe, expect, it } from "vitest";
import {
  MAX_TABS, activate, closeTab, duplicateTab, hrefTitle, initialTabs, moveTab, openTab, parseTabs, rename, setHref, setState, showTab,
} from "../src/tabs/model";
import { addItem, emptyMenu, parseMenu, removeItem, renameItem, shiftItem } from "../src/tabs/menu";

const ids = (s: { tabs: { id: string }[] }) => s.tabs.map((t) => t.id).join(",");

describe("tabs", () => {
  it("showing an address uses the tab with that screen, else a new one, else the active one", () => {
    let s = openTab(initialTabs("/", "a"), "/journal", "b");
    expect(showTab(s, "/", "x")).toMatchObject({ active: "a", tabs: [{ id: "a" }, { id: "b" }] });
    expect(showTab(s, "/journal?q=a", "x")).toMatchObject({ active: "b", tabs: [{ id: "a" }, { id: "b", href: "/journal?q=a" }] });
    expect(showTab(s, "/settings", "x")).toMatchObject({ active: "x", tabs: [{ id: "a" }, { id: "b" }, { id: "x", href: "/settings" }] });
    for (let i = s.tabs.length; i < MAX_TABS; i++) s = openTab(s, `/t${i}`, `t${i}`);
    const full = showTab(s, "/settings", "x");
    expect(full.tabs).toHaveLength(MAX_TABS);
    expect(full.tabs.find((t) => t.id === full.active)?.href).toBe("/settings");
  });

  it("opens after the active tab and activates it, or in the background", () => {
    let s = initialTabs("/", "a");
    s = openTab(s, "/journal", "b");
    s = activate(s, "a");
    s = openTab(s, "/accounts?account=1200", "c");
    expect(ids(s)).toBe("a,c,b");
    expect(s.active).toBe("c");
    s = openTab(s, "/trial-balance", "d", true);
    expect(ids(s)).toBe("a,c,d,b");
    expect(s.active).toBe("c");
  });

  it("closes to the right neighbour, keeps the last tab", () => {
    let s = openTab(openTab(initialTabs("/", "a"), "/x", "b"), "/y", "c");
    s = activate(s, "b");
    s = closeTab(s, "b");
    expect(ids(s)).toBe("a,c");
    expect(s.active).toBe("c");
    s = closeTab(s, "c");
    expect(s.active).toBe("a");
    expect(closeTab(s, "a")).toEqual(s);
  });

  it("follows navigation in the active tab only", () => {
    let s = openTab(initialTabs("/", "a"), "/journal", "b");
    s = setHref(s, "/accounts?account=590");
    expect(s.tabs.map((t) => t.href)).toEqual(["/", "/accounts?account=590"]);
  });

  it("renames, moves, keeps state per tab", () => {
    let s = openTab(openTab(initialTabs("/", "a"), "/x", "b"), "/y", "c");
    s = rename(s, "b", "  Bank  ");
    expect(s.tabs[1]!.title).toBe("Bank");
    expect(rename(s, "b", " ").tabs[1]!.title).toBeUndefined();
    expect(ids(moveTab(s, "c", 0))).toBe("c,a,b");
    expect(ids(moveTab(s, "a", 99))).toBe("b,c,a");
    s = setState(s, "a", "filter", { text: "miete" });
    expect(s.tabs[0]!.state).toEqual({ filter: { text: "miete" } });
    expect(s.tabs[1]!.state).toBeUndefined();
  });

  it("duplicates a tab with its view, name and settings", () => {
    let s = openTab(initialTabs("/", "a"), "/trial-balance?from=2026-01-01", "b");
    s = setState(rename(s, "b", "Bilanz-Sicht"), "b", "susa.structure", "positions");
    s = duplicateTab(s, "b", "c");
    expect(ids(s)).toBe("a,b,c");
    expect(s.active).toBe("c");
    expect(s.tabs[2]).toEqual({ id: "c", href: "/trial-balance?from=2026-01-01", title: "Bilanz-Sicht", state: { "susa.structure": "positions" } });
    s = setState(s, "c", "susa.structure", "euer");
    expect(s.tabs[1]!.state).toEqual({ "susa.structure": "positions" }); // independent copy
  });

  it("has a limit", () => {
    let s = initialTabs("/", "t0");
    for (let i = 1; i < MAX_TABS + 5; i++) s = openTab(s, "/", `t${i}`);
    expect(s.tabs).toHaveLength(MAX_TABS);
  });

  it("restores stored tabs and rejects bad data", () => {
    const s = openTab(initialTabs("/", "a"), "/journal", "b");
    expect(parseTabs(JSON.stringify(s))).toEqual(s);
    expect(parseTabs(null)).toBeUndefined();
    expect(parseTabs("{")).toBeUndefined();
    expect(parseTabs(JSON.stringify({ tabs: [{ id: "x", href: "https://evil" }], active: "x" }))).toBeUndefined();
    expect(parseTabs(JSON.stringify({ tabs: [{ id: "x", href: "//evil" }], active: "x" }))).toBeUndefined();
    expect(parseTabs(JSON.stringify({ tabs: [{ id: "x", href: "/" }], active: "gone" }))!.active).toBe("x");
  });

  it("titles a Kontoblatt by its account", () => {
    const screen = (p: string) => (p === "/accounts" ? "Kontenblätter" : p === "/journal" ? "Journal" : "?");
    const acc = (n: string) => `Konto ${n}`;
    expect(hrefTitle("/accounts?account=1200&from=2026-01-01", screen, acc)).toBe("Konto 1200");
    expect(hrefTitle("/accounts", screen, acc)).toBe("Kontenblätter");
    expect(hrefTitle("/journal", screen, acc)).toBe("Journal");
  });
});

describe("personal menu", () => {
  it("adds without duplicates, orders, renames, removes", () => {
    let m = emptyMenu();
    m = addItem(m, { id: "1", href: "/journal", label: "Journal" });
    m = addItem(m, { id: "2", href: "/accounts?account=1200", label: "Kontoblatt 1200 Bank" });
    m = addItem(m, { id: "3", href: "/journal", label: "again" });
    m = addItem(m, { id: "4", href: "/x", label: "  " });
    expect(m.personal.map((i) => i.id)).toEqual(["1", "2"]);
    m = shiftItem(m, "2", -1);
    expect(m.personal.map((i) => i.id)).toEqual(["2", "1"]);
    expect(shiftItem(m, "2", -1)).toEqual(m);
    m = renameItem(m, "1", "Alle Buchungen");
    expect(m.personal[1]!.label).toBe("Alle Buchungen");
    m = removeItem(m, "2");
    expect(m.personal.map((i) => i.id)).toEqual(["1"]);
  });

  it("restores stored menu and falls back to the standard menu", () => {
    expect(parseMenu(null)).toEqual(emptyMenu());
    expect(parseMenu("nope")).toEqual(emptyMenu());
    const m = parseMenu(JSON.stringify({ mode: "personal", personal: [{ id: "a", href: "/", label: "Start" }, { id: "b", href: "//evil", label: "x" }, { id: "c", href: "/", label: 1 }] }));
    expect(m).toEqual({ mode: "personal", personal: [{ id: "a", href: "/", label: "Start" }] });
  });
});
