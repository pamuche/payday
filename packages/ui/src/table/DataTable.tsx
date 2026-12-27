import type { CSSProperties } from "react";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../components/ui";
import {
  applyView,
  defaultLayout,
  deleteView,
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
  type LayoutStore,
} from "./columns";

// A list with adjustable columns (C16): show/hide, drag (or keyboard) reorder, resize, sort,
// named views. Every list of bookings uses it, so they all behave the same.

export interface TableColumn<R> extends ColumnDef {
  label: string;
  align?: "right";
  cell: (row: R) => ReactNode;
  /** Input shown instead of the value while the row is edited in the table. */
  edit?: (row: R) => ReactNode;
}

interface Props<R> {
  name: string;
  columns: TableColumn<R>[];
  rows: R[];
  rowKey: (row: R) => string;
  sortValue: (row: R, id: string) => string | number | bigint | undefined;
  store: LayoutStore;
  onStore: (s: LayoutStore) => void;
  /** Extra content under a row (details, forms); shown when not undefined. */
  detail?: (row: R) => ReactNode;
  onRowClick?: (row: R) => void;
  rowClass?: (row: R) => string;
  /** Inline style per row, e.g. the account colour (theme marks). */
  rowStyle?: (row: R) => CSSProperties | undefined;
  empty: ReactNode;
  /** Row selection (batch editing): a checkbox column before the adjustable columns. */
  selected?: ReadonlySet<string>;
  onSelect?: (keys: Set<string>) => void;
  /** Column editor opened from the page's header icon (then the table shows no toolbar of its own). */
  columnsOpen?: boolean;
  /**
   * Multi-line view (Settings › Darstellung): one extra line per account of the booking, its
   * values placed in the table's own columns (by column id).
   */
  subRows?: (row: R) => Partial<Record<string, ReactNode>>[];
  /** A bold sum line at the end of the table: values by column id. */
  footer?: Partial<Record<string, ReactNode>> | undefined;
  /** Style of one account line (e.g. the colour of its account). */
  subRowStyle?: (row: R, index: number) => CSSProperties | undefined;
  /** Icons at the end of a row, shown on mouse-over (and keyboard focus). */
  rowActions?: (row: R) => ReactNode;
  /** The row being edited in the table: its columns with `edit` show inputs. */
  editKey?: string | undefined;
  /** The row shown in the drawer (highlighted). */
  activeKey?: string | undefined;
}

export function DataTable<R>(p: Props<R>) {
  const { t } = useTranslation();
  const [ownEditing, setEditing] = useState(false);
  const controlled = p.columnsOpen !== undefined;
  const editing = controlled ? !!p.columnsOpen : ownEditing;
  // fitted on every render: columns can appear later (e.g. booking categories once the config is loaded)
  const layout = normalize(p.store.current, p.columns);
  const set = (l: typeof layout) => p.onStore({ ...p.store, current: l });
  const byId = new Map(p.columns.map((c) => [c.id, c]));
  const vis = visibleColumns(layout).map((id) => byId.get(id)!);
  const rows = sortRows(p.rows, layout, p.sortValue);
  const drag = useRef<string | undefined>(undefined);
  const extra = (p.onSelect ? 1 : 0) + (p.rowActions ? 1 : 0);
  // the checkboxes appear on mouse-over; once something is selected they stay visible
  const anySelected = (p.selected?.size ?? 0) > 0;
  // checkboxes appear on mouse-over; only ticked ones stay (and "all" while something is ticked)
  const onHover = "opacity-0 group-hover:opacity-100 focus:opacity-100";
  const hoverOnly = anySelected ? "" : onHover;

  const startResize = (id: string, startX: number, startW: number) => {
    const move = (e: PointerEvent) => set(setWidth(layout, id, startW + e.clientX - startX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div>
      {!controlled && (
        <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
          <ViewPicker store={p.store} columns={p.columns} onStore={p.onStore} />
          <Button data-testid={`${p.name}-columns`} aria-expanded={editing} onClick={() => setEditing((x) => !x)}>
            {t("table.columns")}
          </Button>
        </div>
      )}
      {editing && (
        <div data-testid={`${p.name}-column-editor`} className="mb-3 rounded-sm border border-border bg-subtle p-3 text-sm">
          {controlled && (
            <div className="mb-3">
              <ViewPicker store={p.store} columns={p.columns} onStore={p.onStore} />
            </div>
          )}
          <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {layout.order.map((id) => {
              const c = byId.get(id)!;
              const shown = !layout.hidden.includes(id);
              return (
                <li key={id} className="flex items-center gap-2">
                  <label className="flex flex-1 items-center gap-2">
                    <input type="checkbox" data-testid={`col-toggle-${id}`} checked={shown} onChange={(e) => set(setVisible(layout, id, e.target.checked))} />
                    {c.label}
                  </label>
                  {shown && (
                    <>
                      <button type="button" className="px-1 text-muted hover:text-text" aria-label={t("table.left", { col: c.label })} data-testid={`col-left-${id}`} onClick={() => set(stepColumn(layout, id, -1))}>
                        ←
                      </button>
                      <button type="button" className="px-1 text-muted hover:text-text" aria-label={t("table.right", { col: c.label })} data-testid={`col-right-${id}`} onClick={() => set(stepColumn(layout, id, 1))}>
                        →
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-3">
            <Button data-testid={`${p.name}-columns-reset`} onClick={() => set(defaultLayout(p.columns))}>
              {t("table.reset")}
            </Button>
          </div>
        </div>
      )}
      <div className="overflow-x-auto">
        <table data-testid={`${p.name}-table`} className="w-full table-fixed border-collapse text-sm">
          <colgroup>
            {p.onSelect && <col style={{ width: 36 }} />}
            {vis.map((c) => (
              <col key={c.id} style={{ width: layout.widths[c.id] ?? c.width }} />
            ))}
            {p.rowActions && <col style={{ width: 76 }} />}
          </colgroup>
          <thead>
            <tr className="group border-b border-border-strong text-left text-muted">
              {p.onSelect && (
                <th className="py-1.5">
                  <input
                    type="checkbox"
                    className={hoverOnly}
                    data-testid={`${p.name}-select-all`}
                    aria-label={t("table.selectAll")}
                    checked={rows.length > 0 && rows.every((r) => p.selected?.has(p.rowKey(r)))}
                    onChange={(e) => {
                      const next = new Set(p.selected);
                      for (const r of rows) {
                        if (e.target.checked) next.add(p.rowKey(r));
                        else next.delete(p.rowKey(r));
                      }
                      p.onSelect!(next);
                    }}
                  />
                </th>
              )}
              {vis.map((c) => {
                const s = layout.sort?.id === c.id ? layout.sort.dir : undefined;
                return (
                  <th
                    key={c.id}
                    data-col={c.id}
                    draggable
                    onDragStart={() => (drag.current = c.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => drag.current && set(moveColumn(layout, drag.current, c.id))}
                    aria-sort={s === "asc" ? "ascending" : s === "desc" ? "descending" : "none"}
                    className={`relative select-none py-1.5 pr-3 font-medium ${c.align === "right" ? "text-right" : ""}`}
                  >
                    <button type="button" data-testid={`sort-${c.id}`} className="w-full truncate text-inherit hover:text-text" style={{ textAlign: "inherit" }} onClick={() => set(toggleSort(layout, c.id))}>
                      {c.label}
                      {s === "asc" ? " ▲" : s === "desc" ? " ▼" : ""}
                    </button>
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      className="absolute right-0 top-1 h-[calc(100%-0.5rem)] w-1.5 cursor-col-resize hover:bg-border-strong"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        startResize(c.id, e.clientX, layout.widths[c.id] ?? c.width);
                      }}
                    />
                  </th>
                );
              })}
              {p.rowActions && <th aria-hidden="true" className="sticky right-0 bg-surface" />}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={vis.length + extra} className="py-4 text-muted">
                  {p.empty}
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const k = p.rowKey(r);
              const d = p.detail?.(r);
              const subs = p.subRows?.(r) ?? [];
              const editing = p.editKey === k;
              const active = p.activeKey === k;
              return (
                <Fragment key={k}>
                  <tr
                    data-testid={`row-${k}`}
                    data-editing={editing || undefined}
                    onClick={() => !editing && p.onRowClick?.(r)}
                    style={p.rowStyle?.(r)}
                    className={`group ${subs.length ? "" : "border-b border-border"} ${p.onRowClick && !editing ? "cursor-pointer hover:bg-subtle" : ""} ${active || editing ? "bg-subtle" : ""} ${p.rowClass?.(r) ?? ""}`}
                  >
                    {p.onSelect && (
                      <td className="py-1.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          data-testid="row-select"
                          className={p.selected?.has(k) ? "" : onHover}
                          aria-label={t("table.selectRow")}
                          checked={p.selected?.has(k) ?? false}
                          onChange={(e) => {
                            const next = new Set(p.selected);
                            if (e.target.checked) next.add(k);
                            else next.delete(k);
                            p.onSelect!(next);
                          }}
                        />
                      </td>
                    )}
                    {vis.map((c) =>
                      editing && c.edit ? (
                        <td key={c.id} data-col={c.id} className="py-1 pr-2" onClick={(e) => e.stopPropagation()}>
                          {c.edit(r)}
                        </td>
                      ) : (
                        <td key={c.id} data-col={c.id} className={`truncate py-1.5 pr-3 ${c.align === "right" ? "num text-right" : ""}`}>
                          {c.cell(r)}
                        </td>
                      ),
                    )}
                    {p.rowActions && (
                      <td className={`sticky right-0 py-1 pr-1 text-right ${active || editing ? "bg-subtle" : "bg-surface group-hover:bg-subtle"}`} onClick={(e) => e.stopPropagation()}>
                        <span className={`inline-flex gap-1 ${editing || active ? "" : "opacity-0 focus-within:opacity-100 group-hover:opacity-100"}`}>{p.rowActions(r)}</span>
                      </td>
                    )}
                  </tr>
                  {subs.map((sub, i) => (
                    <tr
                      key={i}
                      data-testid="account-line"
                      onClick={() => !editing && p.onRowClick?.(r)}
                      style={p.subRowStyle?.(r, i)}
                      className={`${i === subs.length - 1 ? "border-b border-border" : ""} ${active || editing ? "bg-subtle" : ""} ${p.onRowClick ? "cursor-pointer" : ""}`}
                    >
                      {p.onSelect && <td />}
                      {vis.map((c) => (
                        <td key={c.id} data-col={c.id} className={`truncate pb-1 pr-3 ${i === 0 ? "pt-0.5" : ""} ${c.align === "right" ? "num text-right" : ""}`}>
                          {sub[c.id] ?? ""}
                        </td>
                      ))}
                      {p.rowActions && <td />}
                    </tr>
                  ))}
                  {d !== undefined && (
                    <tr className="border-b border-border bg-subtle">
                      <td colSpan={vis.length + extra} className="p-3">
                        {d}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          {p.footer && (
            <tfoot>
              <tr data-testid={`${p.name}-sum`} className="border-t-2 border-border-strong font-semibold">
                {p.onSelect && <td />}
                {vis.map((c) => (
                  <td key={c.id} data-col={c.id} className={`truncate py-1.5 pr-3 ${c.align === "right" ? "num text-right" : ""}`}>
                    {p.footer?.[c.id] ?? ""}
                  </td>
                ))}
                {p.rowActions && <td />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

function ViewPicker({ store, columns, onStore }: { store: LayoutStore; columns: ColumnDef[]; onStore: (s: LayoutStore) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const names = Object.keys(store.views).sort();
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {names.length > 0 && (
        <select
          data-testid="view-select"
          aria-label={t("table.views")}
          className="min-h-9 rounded-sm border border-border-strong bg-surface px-2"
          value=""
          onChange={(e) => e.target.value && onStore(applyView(store, e.target.value, columns))}
        >
          <option value="">{t("table.views")}</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      )}
      <input
        data-testid="view-name"
        aria-label={t("table.viewName")}
        placeholder={t("table.viewName")}
        className="min-h-9 w-36 rounded-sm border border-border-strong bg-surface px-2"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Button
        data-testid="view-save"
        disabled={!name.trim()}
        onClick={() => {
          onStore(saveView(store, name));
          setName("");
        }}
      >
        {t("table.saveView")}
      </Button>
      {names.length > 0 && (
        <select
          data-testid="view-delete"
          aria-label={t("table.deleteView")}
          className="min-h-9 rounded-sm border border-border-strong bg-surface px-2"
          value=""
          onChange={(e) => e.target.value && onStore(deleteView(store, e.target.value))}
        >
          <option value="">{t("table.deleteView")}</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
