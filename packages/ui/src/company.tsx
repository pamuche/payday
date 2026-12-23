import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { companiesApi, type Company } from "./api/client";

// The company the user works in, and which companies the side menu shows as logos to switch
// between (PLAN A3b). Per user; stored in the browser until logins (M6).

interface CompanyState {
  companies: Company[];
  /** Companies shown in the menu: all not hidden, plus the one in use. */
  menuCompanies: Company[];
  current: Company | undefined;
  select: (id: string) => void;
  isShownInMenu: (id: string) => boolean;
  setShownInMenu: (id: string, shown: boolean) => void;
  loading: boolean;
  error: unknown;
}

const Ctx = createContext<CompanyState | undefined>(undefined);
const KEY = "payday.company";
const HIDDEN_KEY = "payday.menuHidden";

function loadHidden(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function CompanyProvider({ children }: { children: ReactNode }) {
  const q = useQuery({ queryKey: ["companies"], queryFn: companiesApi.list });
  const [selected, setSelected] = useState(() => localStorage.getItem(KEY));
  const [hidden, setHidden] = useState(loadHidden);
  const companies = q.data ?? [];
  const current = companies.find((c) => c.id === selected) ?? companies.find((c) => !hidden.includes(c.id)) ?? companies[0];
  const menuCompanies = companies.filter((c) => !hidden.includes(c.id) || c.id === current?.id);

  useEffect(() => {
    if (current) localStorage.setItem(KEY, current.id);
  }, [current]);
  useEffect(() => {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
  }, [hidden]);

  return (
    <Ctx.Provider
      value={{
        companies,
        menuCompanies,
        current,
        select: setSelected,
        isShownInMenu: (id) => !hidden.includes(id),
        setShownInMenu: (id, shown) => setHidden((h) => (shown ? h.filter((x) => x !== id) : [...new Set([...h, id])])),
        loading: q.isPending,
        error: q.error,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useCompany(): CompanyState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCompany outside CompanyProvider");
  return c;
}
