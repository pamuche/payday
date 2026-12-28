// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { APPEARANCE_VALUES } from "@payday/core";
import i18n from "../src/i18n";
import { AppearanceProvider, lastAppearance } from "../src/appearance";
import { CompanyProvider, useCompany } from "../src/company";
import { AppearancePanel } from "../src/pages/Settings";
import { settingsSection } from "../src/settings/SettingsLayout";
import { loadTheme } from "../src/theme/theme";
import { PALETTES, paletteById } from "../src/theme/palettes";

const cssVar = (name: string) => document.documentElement.style.getPropertyValue(name);
type Row = { id: string; name: string; hasLogo: boolean; version: number; appearance: Record<string, string> };

function Switch() {
  const { companies, select } = useCompany();
  return companies.map((c) => <button key={c.id} data-testid={`to-${c.id}`} onClick={() => select(c.id)} />);
}

describe("settings: appearance per company", () => {
  let companies: Row[];
  let refuse: boolean;
  const start = async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CompanyProvider>
          <AppearanceProvider>
            <Switch />
            <AppearancePanel />
          </AppearanceProvider>
        </CompanyProvider>
      </QueryClientProvider>,
    );
    await screen.findByTestId("mode");
  };
  const row = (id: string, appearance: Record<string, string> = {}): Row => ({ id, name: id, hasLogo: false, version: 1, appearance });

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem("payday.language", "en");
    await i18n.changeLanguage("en");
    companies = [];
    refuse = false;
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, addEventListener() {}, removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/session") return json({ tenantId: "t", mode: "local" });
      if (url === "/api/companies") return json(companies);
      const id = /^\/api\/companies\/(.+)\/appearance$/.exec(url)?.[1];
      if (!id || refuse) return json({ error: "refused" }, 500);
      const appearance = JSON.parse(String(init!.body)) as Record<string, string>;
      companies = companies.map((c) => (c.id === id ? { ...c, appearance } : c));
      return json(appearance);
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("the palettes are the ones the configuration accepts", () => {
    expect(PALETTES.map((p) => p.id)).toEqual([...APPEARANCE_VALUES.palette]);
  });

  it("without a company: every palette, Warm in system (light) mode first; a choice is kept in the browser", async () => {
    await start();
    expect(screen.getAllByRole("radio")).toHaveLength(PALETTES.length);
    expect(screen.getByTestId("palette-warm").getAttribute("aria-checked")).toBe("true");
    expect(cssVar("--pd-accent")).toBe(paletteById("warm").light.accent);
    fireEvent.click(screen.getByTestId("palette-ozean"));
    fireEvent.change(screen.getByTestId("mode"), { target: { value: "dark" } });
    expect(cssVar("--pd-surface")).toBe(paletteById("ozean").dark.surface);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(loadTheme()).toEqual({ palette: "ozean", mode: "dark" });
  });

  it("each company shows its own; one without its own shows the browser's; a change stays with its company", async () => {
    localStorage.setItem("payday.theme", JSON.stringify({ palette: "salbei", mode: "light" }));
    companies = [row("a", { palette: "ozean", mode: "dark", locale: "de-DE" }), row("b")];
    await start();
    await waitFor(() => expect(document.documentElement.dataset.palette).toBe("ozean"));
    await waitFor(() => expect(i18n.language).toBe("de"));
    fireEvent.click(screen.getByTestId("to-b"));
    await waitFor(() => expect(document.documentElement.dataset.palette).toBe("salbei"));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    await waitFor(() => expect(i18n.language).toBe("en"));

    fireEvent.click(screen.getByTestId("palette-bordeaux"));
    fireEvent.change(screen.getByTestId("display-rows"), { target: { value: "two" } });
    await waitFor(() =>
      expect(companies[1]!.appearance).toEqual({ palette: "bordeaux", mode: "light", rows: "two", amounts: "columns", locale: "en" }),
    );
    expect(companies[0]!.appearance).toEqual({ palette: "ozean", mode: "dark", locale: "de-DE" });
    expect(loadTheme().palette).toBe("salbei"); // the browser's own stays
    expect(lastAppearance().palette).toBe("bordeaux"); // for the first paint after a reload
  });

  it("a refused change goes back to the stored appearance and says so", async () => {
    companies = [row("a", { palette: "ozean" })];
    refuse = true;
    await start();
    fireEvent.click(screen.getByTestId("palette-klar"));
    await waitFor(() => expect(screen.getByText(/refused/)).toBeTruthy());
    await waitFor(() => expect(document.documentElement.dataset.palette).toBe("ozean"));
  });

  it("an unknown stored palette falls back to the default; the old dark switch is honoured", () => {
    localStorage.setItem("payday.theme", JSON.stringify({ palette: "gone" }));
    localStorage.setItem("payday.dark", "1");
    expect(loadTheme()).toEqual({ palette: "warm", mode: "dark" });
  });

  it("the section comes from the address; unknown ones and company sections without a company show the companies", () => {
    expect(settingsSection("vat", true)).toBe("vat");
    expect(settingsSection("vat", false)).toBe("companies");
    expect(settingsSection("appearance", false)).toBe("appearance");
    expect(settingsSection("nope", true)).toBe("companies");
    expect(settingsSection(undefined, true)).toBe("companies");
  });
});
