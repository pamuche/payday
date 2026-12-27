import { useEffect, useState } from "react";
import { loadStore, type ColumnDef, type LayoutStore } from "./columns";

/** The column layout of one list, kept in the browser per list (until user settings in M6). */
export function useLayoutStore(list: string, cols: ColumnDef[]) {
  const key = `payday.columns.${list}`;
  const [store, setStore] = useState<LayoutStore>(() => loadStore(localStorage.getItem(key), cols));
  useEffect(() => localStorage.setItem(key, JSON.stringify(store)), [key, store]);
  return [store, setStore] as const;
}
