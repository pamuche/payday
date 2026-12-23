import { useQuery } from "@tanstack/react-query";
import { companiesApi, type Company } from "../api/client";

// A company's logo, or its initials when it has none.

export function CompanyLogo({ company, size = 32, className = "" }: { company: Company; size?: number; className?: string }) {
  const q = useQuery({
    queryKey: ["logo", company.id, company.version],
    queryFn: () => companiesApi.logo(company.id),
    enabled: company.hasLogo,
    staleTime: Infinity,
  });
  const box = { width: size, height: size };
  if (company.hasLogo && q.data)
    return (
      <img
        src={`data:${q.data.mime};base64,${q.data.data}`}
        alt=""
        style={box}
        className={`shrink-0 rounded-sm bg-surface object-contain ${className}`}
      />
    );
  const initials = company.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return (
    <span aria-hidden="true" style={box} className={`inline-flex shrink-0 items-center justify-center rounded-sm bg-accent text-xs font-bold text-on-accent ${className}`}>
      {initials}
    </span>
  );
}
