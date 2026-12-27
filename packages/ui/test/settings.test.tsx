// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "../src/i18n";
import { AppearancePanel } from "../src/pages/Settings";
import { ThemeContext, loadTheme, useTheme } from "../src/theme/theme";
import { PALETTES, paletteById } from "../src/theme/palettes";

function Harness() {
  const theme = useTheme();
  return (
    <ThemeContext.Provider value={theme}>
      <AppearancePanel />
    </ThemeContext.Provider>
  );
}

const cssVar = (name: string) => document.documentElement.style.getPropertyValue(name);

describe("settings: colour palette and mode", () => {
  beforeEach(() => {
    localStorage.clear();
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, addEventListener() {}, removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(cleanup);

  it("offers every palette and starts with Warm in system (light) mode", () => {
    render(<Harness />);
    expect(screen.getAllByRole("radio")).toHaveLength(PALETTES.length);
    expect(screen.getByTestId("palette-warm").getAttribute("aria-checked")).toBe("true");
    expect(cssVar("--pd-accent")).toBe(paletteById("warm").light.accent);
  });

  it("choosing a palette and dark mode changes the colours and is remembered", () => {
    render(<Harness />);
    act(() => fireEvent.click(screen.getByTestId("palette-ozean")));
    expect(cssVar("--pd-accent")).toBe(paletteById("ozean").light.accent);
    expect(document.documentElement.dataset.palette).toBe("ozean");
    act(() => fireEvent.change(screen.getByTestId("mode"), { target: { value: "dark" } }));
    expect(cssVar("--pd-surface")).toBe(paletteById("ozean").dark.surface);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(loadTheme()).toEqual({ palette: "ozean", mode: "dark" });
  });

  it("an unknown stored palette falls back to the default; the old dark switch is honoured", () => {
    localStorage.setItem("payday.theme", JSON.stringify({ palette: "gone" }));
    localStorage.setItem("payday.dark", "1");
    expect(loadTheme()).toEqual({ palette: "warm", mode: "dark" });
  });
});
