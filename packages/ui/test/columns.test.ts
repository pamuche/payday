import { describe, expect, it } from "vitest";
import {
  applyView,
  defaultLayout,
  deleteView,
  loadStore,
  moveColumn,
  normalize,
  saveView,
  setVisible,
  setWidth,
  sortRows,
  stepColumn,
  toggleSort,
  visibleColumns,
  type ColumnDef,
} from "../src/table/columns";

const COLS: ColumnDef[] = [
  { id: "no", defaultVisible: true, width: 80 },
  { id: "date", defaultVisible: true, width: 100 },
  { id: "text", defaultVisible: true, width: 240 },
  { id: "tax", defaultVisible: false, width: 80 },
];

describe("list columns (C16)", () => {
  it("default layout shows the default columns in definition order", () => {
    expect(visibleColumns(defaultLayout(COLS))).toEqual(["no", "date", "text"]);
  });

  it("show and hide; the last visible column cannot be hidden", () => {
    let l = setVisible(defaultLayout(COLS), "tax", true);
    expect(visibleColumns(l)).toEqual(["no", "date", "text", "tax"]);
    l = setVisible(setVisible(setVisible(l, "no", false), "date", false), "text", false);
    expect(visibleColumns(l)).toEqual(["tax"]);
    expect(visibleColumns(setVisible(l, "tax", false))).toEqual(["tax"]);
  });

  it("reorder by drop target and by keyboard steps over visible columns", () => {
    const l = defaultLayout(COLS);
    expect(moveColumn(l, "text", "no").order).toEqual(["text", "no", "date", "tax"]);
    expect(moveColumn(l, "no", undefined).order).toEqual(["date", "text", "tax", "no"]);
    expect(visibleColumns(stepColumn(l, "no", 1))).toEqual(["date", "no", "text"]);
    expect(visibleColumns(stepColumn(l, "text", -1))).toEqual(["no", "text", "date"]);
    expect(stepColumn(l, "no", -1)).toBe(l);
  });

  it("widths are clamped", () => {
    const l = setWidth(setWidth(defaultLayout(COLS), "no", 5), "text", 5000);
    expect(l.widths).toEqual({ no: 48, text: 800 });
  });

  it("sort cycles ascending → descending → off; empty values last", () => {
    let l = toggleSort(defaultLayout(COLS), "no");
    const rows = [{ n: 2 }, { n: undefined }, { n: 10 }];
    const val = (r: { n: number | undefined }) => r.n;
    expect(sortRows(rows, l, val).map((r) => r.n)).toEqual([2, 10, undefined]);
    l = toggleSort(l, "no");
    expect(sortRows(rows, l, val).map((r) => r.n)).toEqual([10, 2, undefined]);
    l = toggleSort(l, "no");
    expect(l.sort).toBeUndefined();
  });

  it("a stored layout is fitted to the current columns", () => {
    const l = normalize({ order: ["text", "gone", "no"], hidden: ["no", "gone"], widths: { text: 300, gone: 1 } }, COLS);
    expect(l.order).toEqual(["text", "no", "date", "tax"]);
    expect(l.hidden).toEqual(["no", "tax"]);
    expect(l.widths).toEqual({ text: 300 });
  });

  it("named views are saved, applied and deleted; broken storage falls back to the default", () => {
    let s = loadStore(null, COLS);
    s = { ...s, current: setVisible(s.current, "date", false) };
    s = saveView(s, " Kurz ");
    s = { ...s, current: defaultLayout(COLS) };
    s = applyView(s, "Kurz", COLS);
    expect(visibleColumns(s.current)).toEqual(["no", "text"]);
    expect(Object.keys(deleteView(s, "Kurz").views)).toEqual([]);
    expect(loadStore(JSON.stringify(s), COLS).views["Kurz"]?.hidden).toEqual(["date", "tax"]);
    expect(loadStore("{not json", COLS).current).toEqual(defaultLayout(COLS));
  });
});
