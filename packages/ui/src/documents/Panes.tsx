import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../components/ui";
import { CloseIcon } from "../components/IconButton";
import { DEFAULT_PANES, PANES, movePane, parsePanes, resizePanes, shownPanes, stepPane, togglePane, type PaneId, type PaneLayout } from "./paneLayout";

const KEY = "payday.documents.panes";

export function usePanes() {
  const [layout, setLayout] = useState<PaneLayout>(() => parsePanes(localStorage.getItem(KEY)));
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(layout)), [layout]);
  return [layout, setLayout] as const;
}
type SetLayout = (f: (l: PaneLayout) => PaneLayout) => void;

/** Which panes are shown, and back to the default arrangement. */
export function PaneSwitch({ layout, onLayout }: { layout: PaneLayout; onLayout: SetLayout }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("documents.pane.label")} className="flex flex-wrap items-center gap-1">
      {PANES.map((p) => {
        const on = !layout.hidden.includes(p);
        return (
          <button key={p} type="button" aria-pressed={on} data-testid={`pane-toggle-${p}`} onClick={() => onLayout((l) => togglePane(l, p))} className={`rounded-full border px-3 py-0.5 text-sm ${on ? "border-accent bg-accent-soft" : "border-border text-muted hover:bg-subtle"}`}>
            {t(`documents.pane.${p}`)}
          </button>
        );
      })}
      <Button variant="ghost" data-testid="pane-reset" onClick={() => onLayout(() => DEFAULT_PANES)}>{t("documents.pane.reset")}</Button>
    </div>
  );
}

/**
 * Panes side by side; below each other in a narrow window. A pane is moved by dragging its header
 * onto another one (or with ← →), and resized at the border (mouse or arrow keys).
 */
export function Panes({ layout, onLayout, content }: { layout: PaneLayout; onLayout: SetLayout; content: Record<PaneId, ReactNode> }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<PaneId>();
  const [resizing, setResizing] = useState(false);
  const shown = shownPanes(layout);
  // a PDF viewer would swallow the mouse while something is dragged over it
  const still = dragged || resizing ? "pointer-events-none" : "";
  return (
    <div ref={box} data-testid="document-panes" className="flex flex-col gap-3 min-[1100px]:h-[75vh] min-[1100px]:min-h-96 min-[1100px]:flex-row min-[1100px]:gap-0">
      {shown.map((id, i) => {
        const next = shown[i + 1];
        const name = t(`documents.pane.${id}`);
        return [
          <section
            key={id}
            aria-label={name}
            data-testid={`pane-${id}`}
            style={{ flexGrow: layout.sizes[id] }}
            className={`flex min-w-0 flex-col rounded-sm border min-[1100px]:basis-0 ${dragged && dragged !== id ? "border-accent" : "border-border"}`}
            onDragOver={(e) => dragged && e.preventDefault()}
            onDrop={(e) => {
              if (!dragged) return;
              e.preventDefault();
              onLayout((l) => movePane(l, dragged, id));
              setDragged(undefined);
            }}
          >
            <header
              draggable
              data-testid={`pane-header-${id}`}
              title={t("documents.pane.move")}
              onDragStart={(e) => {
                e.dataTransfer.setData("text/plain", id);
                // Chrome ends the drag when the page changes in the same moment
                setTimeout(() => setDragged(id));
              }}
              onDragEnd={() => setDragged(undefined)}
              className="flex cursor-grab items-center gap-1 border-b border-border bg-subtle px-3 py-1 text-sm"
            >
              <h3 className="min-w-0 flex-1 truncate font-semibold">{name}</h3>
              {([-1, 1] as const).map((d) => (
                <button key={d} type="button" data-testid={`pane-${d < 0 ? "left" : "right"}-${id}`} disabled={!shown[i + d]} aria-label={t(d < 0 ? "documents.pane.left" : "documents.pane.right", { name })} title={t(d < 0 ? "documents.pane.left" : "documents.pane.right", { name })} className="min-h-6 min-w-6 rounded-sm text-muted hover:text-text disabled:opacity-30" onClick={() => onLayout((l) => stepPane(l, id, d))}>
                  {d < 0 ? "←" : "→"}
                </button>
              ))}
              {shown.length > 1 && (
                <button type="button" data-testid={`pane-hide-${id}`} aria-label={t("documents.pane.hide", { name })} title={t("documents.pane.hide", { name })} className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-sm text-muted hover:text-text" onClick={() => onLayout((l) => togglePane(l, id))}>
                  <CloseIcon />
                </button>
              )}
            </header>
            <div className={`min-h-0 flex-1 overflow-auto p-3 text-sm ${still}`}>{content[id]}</div>
          </section>,
          next && (
            <div
              key={`${id}-border`}
              role="separator"
              aria-orientation="vertical"
              aria-label={t("documents.pane.resize", { left: name, right: t(`documents.pane.${next}`) })}
              aria-valuenow={Math.round((layout.sizes[id] / (layout.sizes[id] + layout.sizes[next])) * 100)}
              tabIndex={0}
              data-testid={`pane-border-${id}`}
              className="hidden w-3 shrink-0 cursor-col-resize touch-none items-center justify-center rounded-sm hover:bg-accent-soft focus-visible:bg-accent-soft min-[1100px]:flex"
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                onLayout((l) => resizePanes(l, id, next, e.key === "ArrowLeft" ? -0.02 : 0.02));
              }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setResizing(true);
              }}
              onPointerMove={(e) => {
                if (!resizing) return;
                const part = e.movementX / (box.current?.clientWidth || 1);
                onLayout((l) => resizePanes(l, id, next, part));
              }}
              onLostPointerCapture={() => setResizing(false)}
            >
              <span aria-hidden="true" className="h-8 w-0.5 rounded-full bg-border-strong" />
            </div>
          ),
        ];
      })}
    </div>
  );
}
