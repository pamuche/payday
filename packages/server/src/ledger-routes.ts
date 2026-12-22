import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  BUILTIN_MODULES,
  Money,
  UUID_V7_PATTERN,
  accountLedger,
  fiscalYearOf,
  isIsoDate,
  matchEntry,
  moneyAccounts,
  parseCompanyConfig,
  trialBalance,
  type ConfigCatalog,
  type DraftLine,
  type EntryDraft,
  type EntryQuery,
  type IsoDate,
} from "@payday/core";
import type { DataBundle } from "@payday/data";
import { LedgerError, LedgerService, TenantRepo, newId, systemEnv, type Db } from "@payday/db";

/**
 * Bookkeeping API for the booking UI (M2). Every route is scoped by the tenant (header)
 * and the company (path); the LedgerService checks that the company belongs to the tenant.
 * Amounts travel as integer cent strings. No bookkeeping or GoBD decision is made here:
 * the core and the LedgerService decide, this file only translates HTTP.
 */
export interface LedgerRouteOptions {
  db: Db;
  data: DataBundle;
  deviceId: string;
}

class BadRequest extends Error {}

export function catalogOf(data: DataBundle): ConfigCatalog {
  const sizeClasses = new Set<string>();
  for (const set of data.sizeClasses.values())
    for (const c of set.classes) sizeClasses.add(c.id);
  return {
    legalForms: new Set(data.legalForms.keys()),
    sizeClasses: sizeClasses.size ? sizeClasses : new Set(["kleinst", "klein", "mittel", "gross"]),
    charts: new Set(data.charts.keys()),
    taxSets: new Set(data.taxSets.keys()),
    modules: BUILTIN_MODULES,
  };
}

export function registerLedgerRoutes(app: FastifyInstance, opts: LedgerRouteOptions): void {
  const catalog = catalogOf(opts.data);
  const ctx = (req: FastifyRequest) => ({
    tenantId: req.tenantId!,
    companyIds: "*" as const,
    deviceId: opts.deviceId,
  });
  const ledger = (req: FastifyRequest) => new LedgerService(opts.db, ctx(req), catalog);
  const company = (req: FastifyRequest) => {
    const id = (req.params as { companyId: string }).companyId;
    if (!UUID_V7_PATTERN.test(id)) throw new BadRequest("invalid company id");
    return id;
  };

  app.setErrorHandler((err: unknown, _req, reply: FastifyReply) => {
    if (err instanceof BadRequest) return reply.code(400).send({ error: err.message });
    if (err instanceof RangeError) return reply.code(400).send({ error: err.message });
    if (err instanceof LedgerError) {
      const notFound = /not (found|accessible)/.test(err.message);
      return reply.code(notFound ? 404 : 422).send({ error: err.message, issues: err.issues });
    }
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    app.log.error(err);
    return reply.code(500).send({ error: "internal error" });
  });

  // ------------------------------------------------------------ setup (wizard)

  /** Choices for the setup wizard and settings screens, with display names. */
  app.get("/api/catalog", async () => ({
    legalForms: [...opts.data.legalForms.values()].map((l) => ({ id: l.id, name: l.name })),
    sizeClasses: [...catalog.sizeClasses].map((id) => ({ id, name: id })),
    charts: [...opts.data.charts.values()].map((c) => ({ id: c.manifest.id, name: c.manifest.name })),
    taxSets: [...opts.data.taxSets.keys()].map((id) => ({ id, name: id })),
  }));

  /** Create a company from a configuration (the wizard's result) and install its chart. */
  app.post("/api/companies", async (req, reply) => {
    const body = req.body as { config?: Record<string, unknown> } | undefined;
    const raw = body?.config;
    if (!raw || typeof raw !== "object") throw new BadRequest("config missing");
    const parsed = parseCompanyConfig(raw, catalog);
    if (!parsed.ok) return reply.code(422).send({ error: "invalid configuration", configIssues: parsed.issues });
    const cfg = parsed.value;
    const chart = opts.data.charts.get(cfg.chart);
    if (!chart) throw new BadRequest(`unknown chart ${cfg.chart}`);
    const taxSets = [...new Set(cfg.vat.map((v) => v.taxCodes).filter((t): t is string => !!t))]
      .map((id) => opts.data.taxSets.get(id)!)
      .filter(Boolean);
    const id = await new TenantRepo(opts.db, ctx(req)).createCompany(cfg.name, raw);
    await ledger(req).installChart(id, chart, taxSets);
    return reply.code(201).send({ id, name: cfg.name });
  });

  app.get("/api/companies/:companyId/config", async (req) => ledger(req).config(company(req)));

  /** The fiscal year containing `date` (default: today's date as sent by the client). */
  app.get("/api/companies/:companyId/fiscal-year", async (req) => {
    const date = dateParam(req, "date", true);
    const cfg = await ledger(req).config(company(req));
    return fiscalYearOf(cfg.fiscalYear, date);
  });

  // ------------------------------------------------------------ master data

  app.get("/api/companies/:companyId/accounts", async (req) => {
    const q = String((req.query as { q?: string }).q ?? "").trim().toLowerCase();
    const { accounts } = await ledger(req).chart(company(req));
    return accounts.filter(
      (a) => !q || a.number.startsWith(q) || a.name.toLowerCase().includes(q),
    );
  });

  /** Bank and cash accounts for the simple booking dialog (configured banks first, then by role). */
  app.get("/api/companies/:companyId/money-accounts", async (req) => {
    const id = company(req);
    const svc = ledger(req);
    const [{ accounts, roles }, config] = await Promise.all([svc.chart(id), svc.config(id)]);
    const byNo = new Map(accounts.map((a) => [a.number, a]));
    return moneyAccounts({ accounts: byNo, roles }, config).map((n) => byNo.get(n)!);
  });

  app.get("/api/companies/:companyId/tax-codes", async (req) =>
    (await ledger(req).taxCodes(company(req))).map((c) => ({
      ...c,
      rates: c.rates.map((r) => ({ from: r.from, rate: r.rate.toString() })),
    })),
  );

  // ------------------------------------------------------------ booking

  app.post("/api/companies/:companyId/preview", async (req) => {
    const r = await ledger(req).preview(company(req), draftFromBody(req.body));
    return r;
  });

  app.get("/api/companies/:companyId/drafts", async (req) => ledger(req).listDrafts(company(req)));

  app.put("/api/companies/:companyId/drafts/:id", async (req) => {
    const d = draftFromBody(req.body, (req.params as { id: string }).id);
    await ledger(req).saveDraft(company(req), d);
    return { id: d.id };
  });

  app.delete("/api/companies/:companyId/drafts/:id", async (req, reply) => {
    await ledger(req).deleteDraft(company(req), (req.params as { id: string }).id);
    return reply.code(204).send();
  });

  /** Post a draft (new or saved before): the core checks it, the service numbers and chains it. */
  app.post("/api/companies/:companyId/entries", async (req, reply) => {
    const e = await ledger(req).post(company(req), draftFromBody(req.body));
    return reply.code(201).send(e);
  });

  app.post("/api/companies/:companyId/entries/:id/reverse", async (req, reply) => {
    const b = (req.body ?? {}) as { date?: unknown; text?: unknown };
    if (!isIsoDate(b.date)) throw new BadRequest("date must be YYYY-MM-DD");
    const e = await ledger(req).reverse(company(req), (req.params as { id: string }).id, {
      date: b.date,
      ...(typeof b.text === "string" && b.text ? { text: b.text } : {}),
    });
    return reply.code(201).send(e);
  });

  // ------------------------------------------------------------ journal and reports

  app.get("/api/companies/:companyId/entries/:id", async (req, reply) => {
    const e = await ledger(req).getEntry(company(req), (req.params as { id: string }).id);
    return e ?? reply.code(404).send({ error: "entry not found" });
  });

  /** Journal with search: fy (fiscal year start), text, from, to, account, min, max (cents). */
  app.get("/api/companies/:companyId/entries", async (req) => {
    const p = req.query as Record<string, string | undefined>;
    const fy = p.fy ? dateParam(req, "fy", true) : undefined;
    const q: EntryQuery = {};
    if (p.text) q.text = p.text;
    if (p.from) q.from = dateParam(req, "from", true);
    if (p.to) q.to = dateParam(req, "to", true);
    if (p.account) q.account = p.account;
    if (p.min) q.minCents = centsParam(p.min, "min");
    if (p.max) q.maxCents = centsParam(p.max, "max");
    const entries = await ledger(req).listEntries(company(req), fy);
    return entries.filter((e) => matchEntry(e, q));
  });

  /** Summen- und Saldenliste for [from, to] within one fiscal year. */
  app.get("/api/companies/:companyId/susa", async (req) => {
    const { entries, period } = await periodEntries(req);
    return trialBalance(entries, period);
  });

  /** Kontoblatt of one account for [from, to] within one fiscal year. */
  app.get("/api/companies/:companyId/accounts/:account/ledger", async (req) => {
    const { entries, period } = await periodEntries(req);
    return accountLedger(entries, (req.params as { account: string }).account, period);
  });

  async function periodEntries(req: FastifyRequest) {
    const from = dateParam(req, "from", true);
    const to = dateParam(req, "to", true);
    if (to < from) throw new BadRequest("to is before from");
    const id = company(req);
    const svc = ledger(req);
    const fy = fiscalYearOf((await svc.config(id)).fiscalYear, from);
    if (to > fy.end) throw new BadRequest(`the period must end within the fiscal year ${fy.label} (${fy.end})`);
    const entries = (await svc.listEntries(id, fy.start)).filter((e) => e.status === "posted");
    return { entries, period: { from, to } };
  }
}

function dateParam(req: FastifyRequest, name: string, required: true): IsoDate {
  const v = (req.query as Record<string, unknown>)[name];
  if (!isIsoDate(v)) {
    if (required) throw new BadRequest(`${name} must be YYYY-MM-DD`);
  }
  return v as IsoDate;
}

function centsParam(v: string, name: string): bigint {
  if (!/^-?\d+$/.test(v)) throw new BadRequest(`${name} must be an amount in cents`);
  return BigInt(v);
}

/** An EntryDraft from JSON: amounts as positive integer cent strings. */
export function draftFromBody(body: unknown, id?: string): EntryDraft {
  const b = (body ?? {}) as Record<string, unknown>;
  const draftId = id ?? (typeof b.id === "string" ? b.id : newId(systemEnv));
  if (!UUID_V7_PATTERN.test(draftId)) throw new BadRequest("id must be a UUIDv7");
  if (!isIsoDate(b.date)) throw new BadRequest("date must be YYYY-MM-DD");
  if (!Array.isArray(b.lines)) throw new BadRequest("lines missing");
  const lines = b.lines.map((raw, i): DraftLine => {
    const l = (raw ?? {}) as Record<string, unknown>;
    if (typeof l.account !== "string") throw new BadRequest(`line ${i + 1}: account missing`);
    if (l.side !== "debit" && l.side !== "credit") throw new BadRequest(`line ${i + 1}: side must be debit or credit`);
    if (typeof l.amount !== "string" || !/^\d+$/.test(l.amount))
      throw new BadRequest(`line ${i + 1}: amount must be a string of cents`);
    const line: DraftLine = { account: l.account, side: l.side, amount: Money.fromCents(BigInt(l.amount)) };
    if (l.taxCode === null || typeof l.taxCode === "string") line.taxCode = l.taxCode;
    if (l.amountIs === "gross" || l.amountIs === "net") line.amountIs = l.amountIs;
    for (const k of ["text", "partyId", "contractRef", "objectId", "costCategory"] as const)
      if (typeof l[k] === "string" && l[k]) line[k] = l[k];
    return line;
  });
  const d: EntryDraft = { id: draftId, date: b.date, text: typeof b.text === "string" ? b.text : "", lines };
  if (Array.isArray(b.documentIds)) d.documentIds = b.documentIds.filter((x): x is string => typeof x === "string");
  return d;
}

