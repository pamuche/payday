// Typed access to the PayDay server. Every call carries the tenant; amounts are cent strings.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: unknown,
  ) {
    super(message);
  }
}

let session: Promise<{ tenantId: string }> | undefined;

/** The tenant of this session. Single-tenant mode until logins (M6). */
export function getSession(): Promise<{ tenantId: string }> {
  session ??= fetch("/api/session").then(async (r) => {
    if (!r.ok) {
      session = undefined;
      throw new ApiError(r.status, "no session", await r.json().catch(() => null));
    }
    return (await r.json()) as { tenantId: string };
  });
  return session;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { tenantId } = await getSession();
  const r = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    headers: {
      "x-payday-tenant": tenantId,
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (r.status === 204) return undefined as T;
  const body = (await r.json().catch(() => null)) as unknown;
  if (!r.ok) {
    const msg = (body as { error?: string } | null)?.error ?? `HTTP ${r.status}`;
    throw new ApiError(r.status, msg, body);
  }
  return body as T;
}

export interface Company {
  id: string;
  name: string;
}

export const companiesApi = {
  list: () => api<Company[]>("/companies"),
};

export interface CatalogItem {
  id: string;
  name: string;
}
export interface Catalog {
  legalForms: CatalogItem[];
  sizeClasses: CatalogItem[];
  charts: CatalogItem[];
  taxSets: CatalogItem[];
}

export interface ConfigIssueDto {
  path: string;
  message: string;
}

export const setupApi = {
  catalog: () => api<Catalog>("/catalog"),
  createCompany: (config: Record<string, unknown>) =>
    api<Company>("/companies", { method: "POST", body: { config } }),
};
