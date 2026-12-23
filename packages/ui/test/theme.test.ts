import { describe, expect, it } from "vitest";
import { CONTRAST_PAIRS, DEFAULT_PALETTE, PALETTES, TOKENS, contrast, cssVars, paletteById } from "../src/theme/palettes";

describe("colour palettes", () => {
  it("ids are unique and the default exists", () => {
    expect(new Set(PALETTES.map((p) => p.id)).size).toBe(PALETTES.length);
    expect(paletteById(DEFAULT_PALETTE).id).toBe(DEFAULT_PALETTE);
    expect(paletteById("unknown").id).toBe(DEFAULT_PALETTE);
  });

  for (const p of PALETTES)
    for (const mode of ["light", "dark"] as const) {
      it(`${p.id}/${mode} defines every token as a #RRGGBB colour`, () => {
        expect(Object.keys(p[mode]).sort()).toEqual([...TOKENS].sort());
        for (const v of Object.values(p[mode])) expect(v).toMatch(/^#[0-9A-F]{6}$/i);
        expect(Object.keys(cssVars(p, mode))).toHaveLength(TOKENS.length);
      });

      it(`${p.id}/${mode} is readable (WCAG contrast)`, () => {
        const failing = CONTRAST_PAIRS.filter(([fg, bg, min]) => contrast(p[mode][fg], p[mode][bg]) < min).map(
          ([fg, bg, min]) => `${fg} on ${bg}: ${contrast(p[mode][fg], p[mode][bg]).toFixed(2)} < ${min}`,
        );
        expect(failing).toEqual([]);
      });
    }

  it("contrast() matches known values", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(contrast("#777777", "#FFFFFF")).toBeCloseTo(4.48, 1);
  });
});
