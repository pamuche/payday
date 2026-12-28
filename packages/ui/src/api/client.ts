import type { CompanyConfig } from "@payday/core";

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

/** What the company has set itself (company.yaml: `appearance` and `locale`). */
export interface CompanyAppearance {
  palette?: string;
  mode?: string;
  rows?: string;
  amounts?: string;
  locale?: string;
}

export interface Company {
  id: string;
  name: string;
  hasLogo: boolean;
  version: number;
  appearance?: CompanyAppearance;
}

export const companiesApi = {
  setAppearance: (id: string, body: CompanyAppearance) => api<CompanyAppearance>(`/companies/${id}/appearance`, { method: "PUT", body }),
  list: () => api<Company[]>("/companies"),
  logo: (id: string) => api<{ mime: string; data: string }>(`/companies/${id}/logo`),
  setLogo: (id: string, base64: string) => api<{ mime: string }>(`/companies/${id}/logo`, { method: "PUT", body: { data: base64 } }),
  removeLogo: (id: string) => api<void>(`/companies/${id}/logo`, { method: "DELETE" }),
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
  code?: string;
  params?: Record<string, string>;
}

export interface ConfigChangeDto {
  path: string;
  before: unknown;
  after: unknown;
}
export interface RawConfigDto {
  config: Record<string, unknown>;
  version: number;
  locks: { path: string; reason: string; code?: string; params?: Record<string, string> }[];
  postedUntil: string | null;
}
export interface ConfigUpdateDto {
  ok: boolean;
  changes: ConfigChangeDto[];
  issues: ConfigIssueDto[];
  version: number;
}

/** Company settings (A11). A rejected save (422) is returned, not thrown, so its issues can be shown. */
export function settingsApi(companyId: string) {
  const c = `/companies/${companyId}/config`;
  const save = async (body: { config?: Record<string, unknown>; yaml?: string; expectedVersion: number; preview: boolean }) => {
    try {
      return await api<ConfigUpdateDto>(c, { method: "PUT", body });
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) return e.body as ConfigUpdateDto;
      throw e;
    }
  };
  return {
    raw: () => api<RawConfigDto>(`${c}/raw`),
    save,
    file: async (): Promise<string> => {
      const { tenantId } = await getSession();
      const r = await fetch(`/api${c}/file`, { headers: { "x-payday-tenant": tenantId } });
      if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`, null);
      return r.text();
    },
  };
}

export interface BundleResultDto {
  ok: boolean;
  companyId?: string;
  name: string;
  issues: ConfigIssueDto[];
  notes: ConfigIssueDto[];
  changes: ConfigChangeDto[];
  contents: { accounts: number; taxCodes: number; layouts: number; folders: number; watched: number };
  token: string;
}

/** The whole configuration as one zip file (A9). A refused import (422) is returned, not thrown. */
export const bundleApi = {
  download: async (companyId: string): Promise<{ name: string; blob: Blob }> => {
    const { tenantId } = await getSession();
    const r = await fetch(`/api/companies/${companyId}/config/bundle`, { headers: { "x-payday-tenant": tenantId } });
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`, null);
    return { name: /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "config.zip", blob: await r.blob() };
  },
  /** Without `token` a preview; a save sends the token of the preview. */
  load: async (file: File, o: { companyId?: string | undefined; name?: string | undefined; token?: string | undefined }): Promise<BundleResultDto> => {
    const { tenantId } = await getSession();
    const q = new URLSearchParams({ ...(o.token ? { token: o.token } : { preview: "1" }), ...(o.name ? { name: o.name } : {}) });
    const r = await fetch(`/api${o.companyId ? `/companies/${o.companyId}/config/bundle` : "/config-bundles"}?${q}`, {
      method: "POST",
      headers: { "x-payday-tenant": tenantId, "content-type": "application/octet-stream" },
      body: file,
    });
    const body = (await r.json().catch(() => null)) as (BundleResultDto & { error?: string }) | null;
    if ((r.ok || r.status === 422) && body?.contents) return body;
    throw new ApiError(r.status, body?.error ?? `HTTP ${r.status}`, body);
  },
};

export interface ChartAccountDto {
  number: string;
  name: string;
  type: string;
  taxCode: string | null;
  auto: boolean;
  reportPosition: string | null;
  active: boolean;
  color: string | null;
  used: boolean;
  roles: string[];
  /** Report position in effect: own, else from the chart's number ranges. */
  position: string | null;
  /** EÜR line from the chart's euer-map.yaml (null: the chart has no EÜR assignment). */
  euer: string | null;
}
export interface ChartTableDto {
  chartId: string;
  numberLength: number;
  accounts: ChartAccountDto[];
  groups: { prefix: string; name: Record<string, string> }[];
  positions: { id: string; label: Record<string, string>; statement: string; side?: string }[];
  /** The report layouts of the chart: headings for the tree views, review notes. */
  statements: { statement: string; name: string; title: Record<string, string> | null; sides: Record<string, Record<string, string>>; review: string | null }[];
}
export type AccountInput = Pick<ChartAccountDto, "number" | "name" | "type" | "taxCode" | "auto" | "reportPosition" | "active" | "color">;
export interface AccountSaveDto {
  ok: boolean;
  issues: ConfigIssueDto[];
  changes: ConfigChangeDto[];
}

/** Chart of accounts (B2, A11). A refused save (422) is returned, not thrown. */
export function chartApi(companyId: string) {
  const base = `/companies/${companyId}`;
  const send = async (method: "POST" | "PUT", path: string, body: unknown) => {
    try {
      return await api<AccountSaveDto>(path, { method, body });
    } catch (e) {
      if (e instanceof ApiError && e.status === 422 && (e.body as AccountSaveDto | null)?.issues) return e.body as AccountSaveDto;
      throw e;
    }
  };
  return {
    table: () => api<ChartTableDto>(`${base}/chart`),
    add: (a: AccountInput, preview: boolean) => send("POST", `${base}/accounts`, { ...a, preview }),
    update: (a: AccountInput, preview: boolean) => send("PUT", `${base}/accounts/${a.number}`, { ...a, preview }),
    file: async (): Promise<string> => {
      const { tenantId } = await getSession();
      const r = await fetch(`/api${base}/chart/file`, { headers: { "x-payday-tenant": tenantId } });
      if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`, null);
      return r.text();
    },
  };
}

export interface TaxCodeFileDto {
  fileId: string;
  codes: { id: string; kind: string; label?: Record<string, string>; rates: { from: string; rate: string }[] }[];
}

/** Tax code files with rate periods (PLAN 3.6, A11). A refused save (422) is returned, not thrown. */
export function taxCodesApi(companyId: string) {
  const base = `/companies/${companyId}/tax-code-files`;
  return {
    table: () => api<{ files: TaxCodeFileDto[]; postedUntil: string | null }>(base),
    setRates: async (file: string, code: string, rates: { from: string; rate: string }[], preview: boolean) => {
      try {
        return await api<AccountSaveDto>(`${base}/${file}/codes/${code}/rates`, { method: "PUT", body: { rates, preview } });
      } catch (e) {
        if (e instanceof ApiError && e.status === 422 && (e.body as AccountSaveDto | null)?.issues) return e.body as AccountSaveDto;
        throw e;
      }
    },
  };
}

export const PARTY_ROLES = ["customer", "supplier", "tenant", "lender", "employee", "authority", "other"] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];
export interface PartyDto {
  id: string;
  name: string;
  roles: PartyRole[];
  iban?: string;
  vatId?: string;
  email?: string;
  address?: string;
  debitorNo?: string;
  kreditorNo?: string;
  active: boolean;
  uses: number;
}
export type PartyInput = Omit<PartyDto, "id" | "uses">;
export interface PartySaveDto {
  ok: boolean;
  issues: string[];
  changes: ConfigChangeDto[];
}

/** Contacts / Geschäftspartner (C18). A refused save (422) is returned, not thrown. */
export function partiesApi(companyId: string) {
  const base = `/companies/${companyId}/parties`;
  const refused = (e: unknown) => {
    if (e instanceof ApiError && e.status === 422 && (e.body as PartySaveDto | null)?.issues) return e.body as PartySaveDto;
    throw e;
  };
  return {
    list: () => api<PartyDto[]>(base),
    create: (p: PartyInput) => api<PartyDto>(base, { method: "POST", body: p }).catch(refused),
    update: (id: string, p: PartyInput, preview: boolean) =>
      api<PartySaveDto>(`${base}/${id}`, { method: "PUT", body: { ...p, preview } }).catch(refused),
    remove: (id: string) => api<void>(`${base}/${id}`, { method: "DELETE" }),
  };
}

export const setupApi = {
  catalog: () => api<Catalog>("/catalog"),
  createCompany: (config: Record<string, unknown>) =>
    api<Company>("/companies", { method: "POST", body: { config } }),
};

// ------------------------------------------------------------------ bookkeeping

export interface Account {
  number: string;
  name: string;
  type: "asset" | "liability" | "equity" | "revenue" | "expense" | "closing";
  taxCode?: string;
  auto: boolean;
  active: boolean;
}

export interface TaxCode {
  id: string;
  kind: string;
  rates: { from: string; rate: string }[];
}

/** A draft as sent to the server: amounts as positive cent strings. */
export interface DraftLineDto {
  account: string;
  side: "debit" | "credit";
  amount: string;
  taxCode?: string | null;
  amountIs?: "gross" | "net";
  text?: string;
  partyId?: string;
}
export interface DraftDto {
  id: string;
  date: string;
  text: string;
  lines: DraftLineDto[];
  /** Booking categories (C14): category id → value. */
  categories?: Record<string, string>;
}

export interface JournalLineDto {
  account: string;
  side: "debit" | "credit";
  amount: string;
  kind: "main" | "tax";
  taxCode?: string;
  taxRate?: string;
  text?: string;
  partyId?: string;
}
export interface PreparedDto {
  id: string;
  date: string;
  text: string;
  lines: JournalLineDto[];
  fiscalYear: { start: string; end: string; label: string };
}
export interface PostedDto extends PreparedDto {
  number: number;
  postedAt: string;
  postedBy?: string;
  reverses?: string;
  categories?: Record<string, string>;
  /** May be changed in place now (GobdPolicy on the server; relaxed mode only). */
  editable?: boolean;
}
/** One booking for the drawer: Storno links and, for posted bookings, the draft to edit. */
export interface EntryDetailDto extends PostedDto {
  status: "posted" | "deleted";
  draft?: DraftDto;
  reversedBy?: { id: string; no: string };
  reversesNo?: string;
}
export interface JournalQuery {
  /** Category filters: `cat.<id>` → value. */
  [cat: `cat.${string}`]: string | undefined;
  fy?: string;
  text?: string;
  from?: string;
  to?: string;
  account?: string;
  party?: string;
  min?: string;
  max?: string;
}
export interface TrialBalanceRowDto {
  account: string;
  opening: string;
  debit: string;
  credit: string;
  closing: string;
}
export interface TrialBalanceDto {
  period: { from: string; to: string };
  rows: TrialBalanceRowDto[];
  totals: Omit<TrialBalanceRowDto, "account">;
}
export interface LedgerLineDto {
  entryId: string;
  number: number;
  fiscalYear: string;
  date: string;
  text: string;
  debit: string;
  credit: string;
  balance: string;
  counterAccounts: string[];
  taxCode?: string;
  reverses?: string;
  partyIds?: string[];
  editable?: boolean;
  /** Every line of the booking (multi-line view). */
  entryLines?: JournalLineDto[];
}
export interface AccountLedgerDto {
  account: string;
  period: { from: string; to: string };
  opening: string;
  lines: LedgerLineDto[];
  debit: string;
  credit: string;
  closing: string;
}
export interface BatchChangeDto {
  date?: string;
  text?: string;
  replaceAccounts?: { from: string; to: string }[];
  setTaxCode?: { account: string; code: string | null };
  setParty?: { account: string | null; partyId: string | null };
  categories?: Record<string, string>;
  /** One booking corrected as a whole (drawer, strict mode: Storno + new entry). */
  replace?: { date: string; text: string; lines: DraftLineDto[] };
}
export type BatchActionDto = "unchanged" | "categories" | "in_place" | "storno_and_new";
export interface BatchItemDto {
  entryId: string;
  status: "draft" | "posted";
  number?: number;
  fiscalYear?: string;
  action: BatchActionDto;
  before: { date: string; text: string; lines: { account: string; side: "debit" | "credit"; amount: string; partyId?: string }[] };
  after: { date: string; text: string; lines: { account: string; side: "debit" | "credit"; amount: string; partyId?: string }[] };
  categoriesBefore: Record<string, string>;
  categoriesAfter: Record<string, string>;
  reversal?: { id: string; number: number };
  created?: { id: string; number: number };
  issues: LedgerIssueDto[];
}
export interface BatchResultDto {
  ok: boolean;
  batchId?: string;
  items: BatchItemDto[];
}
export interface BatchInfoDto {
  id: string;
  createdAt: string;
  change: unknown;
  undoes?: string;
  undoneBy?: string;
  items: number;
}
export interface FiscalYearListDto {
  start: string;
  end: string;
  label: string;
  short: boolean;
  closed: boolean;
}

export interface FiscalYearDto {
  start: string;
  end: string;
  label: string;
}
export interface LedgerIssueDto {
  code: string;
  message: string;
  params?: Record<string, string>;
  line?: number;
}
export type PreviewDto = { ok: true; value: PreparedDto } | { ok: false; issues: LedgerIssueDto[] };

export function ledgerApi(companyId: string) {
  const c = (p: string) => `/companies/${companyId}${p}`;
  return {
    accounts: (q = "") => api<Account[]>(c(`/accounts${q ? `?q=${encodeURIComponent(q)}` : ""}`)),
    moneyAccounts: () => api<Account[]>(c("/money-accounts")),
    personalBalances: (from: string, to: string) =>
      api<{ rows: { kind: "debitor" | "kreditor"; partyId: string | null; number?: string; closing: string }[] }>(
        c(`/personal-balances?from=${from}&to=${to}`),
      ),
    collectiveAccounts: () => api<{ debitor: Account | null; kreditor: Account | null }>(c("/collective-accounts")),
    taxCodes: () => api<TaxCode[]>(c("/tax-codes")),
    config: () => api<CompanyConfig>(c("/config")),
    preview: (d: DraftDto) => api<PreviewDto>(c("/preview"), { method: "POST", body: d }),
    saveDraft: (d: DraftDto) => api<{ id: string }>(c(`/drafts/${d.id}`), { method: "PUT", body: d }),
    post: (d: DraftDto) => api<PostedDto>(c("/entries"), { method: "POST", body: d }),
    fiscalYear: (date: string) => api<FiscalYearDto>(c(`/fiscal-year?date=${date}`)),
    fiscalYears: (today: string) => api<FiscalYearListDto[]>(c(`/fiscal-years?date=${today}`)),
    entries: (q: JournalQuery) => {
      const p = new URLSearchParams(Object.entries(q).filter((kv): kv is [string, string] => !!kv[1]));
      return api<PostedDto[]>(c(`/entries${p.size ? `?${p}` : ""}`));
    },
    drafts: () => api<DraftDto[]>(c("/drafts")),
    susa: (from: string, to: string, cats: Record<string, string> = {}) =>
      api<TrialBalanceDto>(c(`/susa?${new URLSearchParams({ from, to, ...catParams(cats) })}`)),
    ledger: (account: string, from: string, to: string, cats: Record<string, string> = {}) =>
      api<AccountLedgerDto>(c(`/accounts/${encodeURIComponent(account)}/ledger?${new URLSearchParams({ from, to, ...catParams(cats) })}`)),
    postDrafts: (ids: string[]) => api<{ posted: number }>(c("/drafts/post"), { method: "POST", body: { ids } }),
    deleteDraft: (id: string) => api<void>(c(`/drafts/${id}`), { method: "DELETE" }),
    previewBatch: (entryIds: string[], change: BatchChangeDto) =>
      api<BatchResultDto>(c("/batches/preview"), { method: "POST", body: { entryIds, change } }),
    applyBatch: (entryIds: string[], change: BatchChangeDto) =>
      api<BatchResultDto>(c("/batches"), { method: "POST", body: { entryIds, change } }),
    batches: () => api<BatchInfoDto[]>(c("/batches")),
    undoBatch: (id: string, preview: boolean) =>
      api<BatchResultDto>(c(`/batches/${id}/undo${preview ? "?preview=1" : ""}`), { method: "POST", body: {} }),
    setCategories: (id: string, values: Record<string, string>) =>
      api<Record<string, string>>(c(`/entries/${id}/categories`), { method: "PUT", body: { values } }),
    setCategoryDefinitions: (categories: unknown[]) =>
      api<unknown[]>(c("/category-definitions"), { method: "PUT", body: { categories } }),
    entry: (id: string) => api<EntryDetailDto>(c(`/entries/${id}`)),
    updateEntry: (d: DraftDto) => api<PostedDto>(c(`/entries/${d.id}`), { method: "PUT", body: d }),
    reverse: (id: string, date: string, text?: string) =>
      api<PostedDto>(c(`/entries/${id}/reverse`), { method: "POST", body: { date, ...(text ? { text } : {}) } }),
  };
}

/** Category filters (C14) as query parameters `cat.<id>=<value>`; empty values are left out. */
export function catParams(cats: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(cats).filter(([, v]) => v.trim()).map(([k, v]) => [`cat.${k}`, v.trim()]));
}

// ---------------------------------------------------------------- bank import (D6, D7)

export interface BankTxDto {
  bookingDate: string;
  valueDate: string;
  /** Cents; + in, − out. */
  amount: string;
  name?: string;
  iban?: string;
  purpose: string;
  bookingText?: string;
}
export interface StoredBankTxDto extends BankTxDto {
  id: string;
  importId: string;
  bankId: string;
  status: "imported" | "uncertain" | "duplicate";
  duplicateOf?: string;
  /** The booking made from it or linked to it. */
  entryId?: string;
  entryStatus?: "draft" | "posted";
  /** The import made the booking by itself. */
  auto?: boolean;
}
/** A bank transaction that isn't booked yet. */
export interface OpenBankTxDto {
  id: string;
  text: string;
  /** A booking made by hand that is probably this transaction; a draft has no number. */
  booked?: { entryId: string; number?: number; fiscalYear?: string; date: string; text: string };
}
/** How many transactions are posted, saved as drafts, or left open. */
export interface ImportBookingsDto {
  posted: number;
  draft: number;
  open: number;
  /** The account "Unzugeordnet". */
  account?: string;
}
export interface BankIssueDto {
  code: string;
  message: string;
  params?: Record<string, string>;
}
interface ImportSummaryDto {
  bankId: string;
  fileName: string;
  format: string;
  from?: string;
  to?: string;
  opening?: string;
  closing?: string;
  counts: { new: number; duplicate: number; uncertain: number; pending: number };
  warnings: BankIssueDto[];
}
export interface ImportReportDto extends ImportSummaryDto {
  importId?: string;
  bookings: ImportBookingsDto;
  items: { transaction: BankTxDto; status: "new" | "duplicate" | "uncertain"; matched?: { bookingDate: string; name?: string; purpose: string } }[];
}
export interface BankImportDto extends ImportSummaryDto {
  id: string;
  duplicates: { bookingDate: string; amount: string; name?: string; purpose: string }[];
  status: "active" | "undone";
  createdAt: string;
  canUndo: boolean;
}
export interface BankFileInput {
  fileName: string;
  /** base64 */
  data: string;
  bankId?: string;
  /** Import configuration to read a CSV with; without it the layout is recognised. */
  configId?: string;
}
export type CsvDelimiter = ";" | "," | "\t";
export interface CsvInspectionDto {
  delimiter: CsvDelimiter;
  rows: string[][];
  headerRow: number;
  dateFormat: string;
  amountFormat: string;
  columns: Record<string, string>;
}
/** Content of an import configuration file (packages/data/banks/*.yaml format). */
export type ImportConfigFile = Record<string, unknown>;
export interface ImportConfigDto {
  id: string;
  name: string;
  bankAccount?: string;
  version: number;
  config: ImportConfigFile;
}
export interface ConfigTrialDto {
  transactions: BankTxDto[];
  count: number;
  opening?: string;
  closing?: string;
}

export function bankApi(companyId: string) {
  const c = `/companies/${companyId}`;
  return {
    preview: (f: BankFileInput) => api<ImportReportDto>(`${c}/bank-imports/preview`, { method: "POST", body: f }),
    import: (f: BankFileInput) => api<ImportReportDto>(`${c}/bank-imports`, { method: "POST", body: f }),
    imports: () => api<BankImportDto[]>(`${c}/bank-imports`),
    undo: (id: string) => api<{ removed: number }>(`${c}/bank-imports/${id}/undo`, { method: "POST", body: {} }),
    configs: () => api<ImportConfigDto[]>(`${c}/import-configs`),
    inspect: (data: string, delimiter?: CsvDelimiter) => api<CsvInspectionDto>(`${c}/import-configs/inspect`, { method: "POST", body: { data, ...(delimiter ? { delimiter } : {}) } }),
    tryConfig: (data: string, config: ImportConfigFile) => api<ConfigTrialDto>(`${c}/import-configs/try`, { method: "POST", body: { data, config } }),
    readConfigFile: (yaml: string) => api<ImportConfigFile>(`${c}/import-configs/read-file`, { method: "POST", body: { yaml } }),
    configFile: (id: string) => api<{ fileName: string; yaml: string }>(`${c}/import-configs/${id}/file`),
    createConfig: (config: ImportConfigFile) => api<ImportConfigDto>(`${c}/import-configs`, { method: "POST", body: { config } }),
    updateConfig: (id: string, config: ImportConfigFile, expectedVersion: number, preview: boolean) =>
      api<{ changes: ConfigChangeDto[] }>(`${c}/import-configs/${id}`, { method: "PUT", body: { config, expectedVersion, preview } }),
    deleteConfig: (id: string) => api<void>(`${c}/import-configs/${id}`, { method: "DELETE" }),
    linkBooked: (id: string, entryId: string) => api<void>(`${c}/bank-transactions/${id}/link`, { method: "POST", body: { entryId } }),
    unlink: (id: string) => api<void>(`${c}/bank-transactions/${id}/unlink`, { method: "POST", body: {} }),
    open: () => api<OpenBankTxDto[]>(`${c}/bank-transactions/open`),
    book: (ids: string[], evenIfBooked: boolean) => api<ImportBookingsDto>(`${c}/bank-transactions/book`, { method: "POST", body: { ids, evenIfBooked } }),
    transactions: () => api<StoredBankTxDto[]>(`${c}/bank-transactions`),
    decide: (ids: string[], decision: "new" | "duplicate") => api<void>(`${c}/bank-transactions/decide`, { method: "POST", body: { ids, decision } }),
  };
}

// ---------------------------------------------------------------- documents (F1, F2, F2d, F2e)

export interface LinkedBookingDto {
  entryId: string;
  status: "draft" | "posted";
  date: string;
  text: string;
  number?: number;
  fiscalYear?: string;
}
export interface DocumentDto {
  id: string;
  name: string;
  sha256: string;
  size: number;
  mime: string;
  createdAt: string;
  version: number;
  /** Name to show instead of the file name. */
  title?: string;
  /** Folder in the tree; none: at the top. */
  folderId?: string;
  /** Contacts besides partyId. */
  partyIds: string[];
  date?: string;
  number?: string;
  amount?: string;
  partyId?: string;
  note?: string;
  /** A copy lies in the archive; false: only linked. */
  archived: boolean;
  /** Where the linked file lies in the shared folder. */
  sourcePath?: string;
  sourceState?: "ok" | "changed" | "missing";
  bookings: LinkedBookingDto[];
}
export interface DocumentFolderDto {
  id: string;
  name: string;
  parentId?: string;
  version: number;
}
export interface DocumentFieldsInput {
  title?: string | undefined;
  partyIds?: string[] | undefined;
  date?: string | undefined;
  number?: string | undefined;
  amount?: string | undefined;
  partyId?: string | undefined;
  note?: string | undefined;
}
export type ExportBasis = "booking" | "document" | "posted";
export interface DocumentExportQuery {
  from: string;
  to: string;
  by: ExportBasis;
  account?: string;
}

export function documentsApi(companyId: string) {
  const c = `/companies/${companyId}/documents`;
  const params = (q: DocumentExportQuery) => new URLSearchParams(Object.entries(q).filter(([, v]) => v !== ""));
  /** Files don't travel as JSON. */
  const raw = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const { tenantId } = await getSession();
    const r = await fetch(`/api${path}`, { ...init, headers: { "x-payday-tenant": tenantId, ...init.headers } });
    if (r.ok) return r;
    const body = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(r.status, body?.error ?? `HTTP ${r.status}`, body);
  };
  return {
    list: () => api<DocumentDto[]>(c),
    upload: async (file: File, to: { entryId?: string | undefined; folderId?: string | undefined } = {}) => {
      const q = new URLSearchParams({ name: file.name, ...(to.entryId ? { entryId: to.entryId } : {}), ...(to.folderId ? { folderId: to.folderId } : {}) });
      const r = await raw(`${c}?${q}`, { method: "POST", body: file, headers: { "content-type": "application/octet-stream" } });
      return (await r.json()) as { document: DocumentDto; existing: boolean };
    },
    content: async (id: string) => (await raw(`${c}/${id}/content`)).blob(),
    update: (id: string, f: DocumentFieldsInput, expectedVersion: number) => api<DocumentDto>(`${c}/${id}`, { method: "PUT", body: { ...f, expectedVersion } }),
    remove: (id: string) => api<void>(`${c}/${id}`, { method: "DELETE" }),
    folders: () => api<DocumentFolderDto[]>(`${c}/folders`),
    addFolder: (f: { name: string; parentId?: string | undefined }) => api<DocumentFolderDto>(`${c}/folders`, { method: "POST", body: f }),
    saveFolder: (id: string, f: { name: string; parentId?: string | undefined }) => api<DocumentFolderDto>(`${c}/folders/${id}`, { method: "PUT", body: f }),
    removeFolder: (id: string) => api<void>(`${c}/folders/${id}`, { method: "DELETE" }),
    move: (id: string, folderId: string | undefined) => api<DocumentDto>(`${c}/${id}/folder`, { method: "PUT", body: { folderId } }),
    proposals: (id: string) => api<(LinkedBookingDto & { amount: string })[]>(`${c}/${id}/proposals`),
    link: (id: string, entryId: string) => api<DocumentDto>(`${c}/${id}/links`, { method: "POST", body: { entryId } }),
    unlink: (id: string, entryId: string) => api<DocumentDto>(`${c}/${id}/links/${entryId}`, { method: "DELETE" }),
    linkFiles: (paths: string[]) => api<{ path: string; document?: DocumentDto; existing?: boolean; issue?: BankIssueDto }[]>(`${c}/link-files`, { method: "POST", body: { paths } }),
    findFile: (id: string) => api<DocumentDto>(`${c}/${id}/find-file`, { method: "POST", body: {} }),
    takeChanged: (id: string) => api<DocumentDto>(`${c}/${id}/take-changed`, { method: "POST", body: {} }),
    exportPreview: (q: DocumentExportQuery) => api<{ files: number; withoutBooking: number; missing: number; names: string[] }>(`${c}/export/preview?${params(q)}`),
    exportZip: async (q: DocumentExportQuery) => (await raw(`${c}/export?${params(q)}`)).blob(),
  };
}

// ---------------------------------------------------------------- watched folders (F5, D6)

export type FolderAction = "link" | "copy" | "bank";
export interface WatchedFolderDto {
  id: string;
  path: string;
  action: FolderAction;
  active: boolean;
  problem?: string;
  checkedAt?: string;
  counts: { done: number; waiting: number; failed: number };
  failed: { id: string; path: string; issue: BankIssueDto }[];
}
export interface FolderListingDto {
  path: string;
  folders: string[];
  files: { path: string; size: number; mtime: string }[];
  total: number;
}
export interface ScanResultDto {
  documents: number;
  imports: number;
  failed: number;
}

export function foldersApi(companyId: string) {
  const c = `/companies/${companyId}/folders`;
  return {
    browse: (path: string) => api<FolderListingDto>(`${c}/browse?${new URLSearchParams({ path })}`),
    list: () => api<WatchedFolderDto[]>(c),
    create: (path: string, action: FolderAction) => api<ScanResultDto>(c, { method: "POST", body: { path, action } }),
    setActive: (id: string, active: boolean) => api<void>(`${c}/${id}`, { method: "PUT", body: { active } }),
    remove: (id: string) => api<void>(`${c}/${id}`, { method: "DELETE" }),
    scan: () => api<ScanResultDto>(`${c}/scan`, { method: "POST", body: {} }),
    retry: (id: string) => api<ScanResultDto>(`${c}/${id}/retry`, { method: "POST", body: {} }),
  };
}
