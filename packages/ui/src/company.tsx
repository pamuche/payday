import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { companiesApi, type Company } from "./api/client";

// The company the user works in. Every booking screen reads it from here.

interface CompanyState {
  companies: Company[];
  current: Company | undefined;
  select: (id: string) => void;
  loading: boolean;
  error: unknown;
}

const Ctx = createContext<CompanyState | undefined>(undefined);
const KEY = "payday.company";

export function CompanyProvider({ children }: { children: ReactNode }) {
  const q = useQuery({ queryKey: ["companies"], queryFn: companiesApi.list });
  const [selected, setSelected] = useState(() => localStorage.getItem(KEY));
  const companies = q.data ?? [];
  const current = companies.find((c) => c.id === selected) ?? companies[0];
  useEffect(() => {
    if (current) localStorage.setItem(KEY, current.id);
  }, [current]);
  return (
    <Ctx.Provider value={{ companies, current, select: setSelected, loading: q.isPending, error: q.error }}>
      {children}
    </Ctx.Provider>
  );
}

export function useCompany(): CompanyState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCompany outside CompanyProvider");
  return c;
}
