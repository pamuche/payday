import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

const MAX_HEIGHT = 288;

/**
 * A dropdown that floats above everything at its input (position: fixed), so a table's scroll box
 * or a truncated cell can't cut it off (in-table editing). Follows scrolling and resizing; opens
 * upwards when there is more room above.
 */
export function useFloating<T extends HTMLElement>(open: boolean, minWidth = 288) {
  const ref = useRef<T>(null);
  const [style, setStyle] = useState<CSSProperties>();
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.max(r.width, minWidth);
      const left = Math.min(r.left, window.innerWidth - width - 8);
      const [above, below] = [r.top - 8, window.innerHeight - r.bottom - 8];
      const up = below < MAX_HEIGHT && above > below;
      setStyle({ position: "fixed", ...(up ? { bottom: window.innerHeight - r.top + 2 } : { top: r.bottom + 2 }), left: Math.max(8, left), width, maxHeight: Math.max(96, Math.min(MAX_HEIGHT, up ? above : below)) });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, minWidth]);
  return { ref, style };
}
