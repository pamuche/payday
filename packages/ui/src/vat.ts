import { useQuery } from "@tanstack/react-query";
import type { CompanyConfig } from "@payday/core";
import { ledgerApi } from "./api/client";
import { useCompany } from "./company";

// C17: a company that never has VAT (every VAT setting off) sees no tax fields, columns or
// screens. A company with VAT only from a later date keeps them; the booking dialog hides the tax
// field per booking date (vatAt).

/** Whether any VAT setting of the company is switched on. Unknown config: assume VAT. */
export function hasVat(cfg: Pick<CompanyConfig, "vat"> | undefined): boolean {
  return !cfg || cfg.vat.some((v) => v.enabled);
}

/** hasVat for the company in use. */
export function useHasVat(): boolean {
  const { current } = useCompany();
  const id = current?.id;
  const config = useQuery({ queryKey: ["config", id], queryFn: () => ledgerApi(id!).config(), enabled: !!id });
  return hasVat(config.data);
}
