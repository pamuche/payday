import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  type AccountRecord,
  type Party,
  BUILTIN_MODULES,
  Money,
  UUID_V7_PATTERN,
  accountLedger,
  personalBalances,
  personalLedger,
  draftFromPosted,
  checkCategoryValues,
  addDays,
  fiscalYearOf,
  fiscalYearsBetween,
  isIsoDate,
  matchEntry,
  type SearchNames,
  moneyAccounts,
  COLLECTIVE_ROLES,
  type PersonalKind,
  parseCompanyConfig,
  trialBalance,
  type BatchChange,
  type ConfigCatalog,
  type DraftLine,
  type EntryDraft,
  type EntryQuery,
  type IsoDate,
} from "@payday/core";
import { BankFileError } from "@payday/bank";
import type { DataBundle } from "@payday/data";
import { parse as parseYaml, stringify as toYaml } from "yaml";
import { DocumentError, LedgerError, LedgerService, TenantRepo, newId, systemEnv, type Db } from "@payday/db";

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
    // a RangeError in Fastify, but not a wrong value
    if ((err as { code?: string }).code === "FST_ERR_CTP_BODY_TOO_LARGE") return reply.code(413).send({ error: "the file is too large", issues: [{ code: "file_too_large", message: "the file is too large" }] });
    if (err instanceof RangeError) return reply.code(400).send({ error: err.message });
    if (err instanceof DocumentError) return reply.code(422).send({ error: err.message, issues: [err.issue] });
    if (err instanceof BankFileError) return reply.code(422).send({ error: err.message, issues: [err.issue] });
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

  /**
   * Fiscal years to choose from (header pill): from the first booking (or the first fiscal year)
   * to the year after `date` (the client's today) or the last booking, newest first, with
   * whether each is closed.
   */
  app.get("/api/companies/:companyId/fiscal-years", async (req) => {
    const date = dateParam(req, "date", true);
    const svc = ledger(req);
    const id = company(req);
    const cfg = await svc.config(id);
    const { first, last, closed: closedStarts } = await svc.entryDateRange(id);
    const startOf = cfg.fiscalYear.firstYear?.start;
    let from = first && first < date ? first : date;
    if (startOf && from > startOf) from = startOf;
    const next = fiscalYearOf(cfg.fiscalYear, addDays(fiscalYearOf(cfg.fiscalYear, date).end, 1)).end;
    const to = last && last > next ? last : next;
    const closed = new Set<string>(closedStarts);
    return fiscalYearsBetween(cfg.fiscalYear, from, to)
      .map((y) => ({ ...y, closed: closed.has(y.start) }))
      .reverse();
  });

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

  /** Sammelkonten for bookings on account (C18): Forderungen (Debitoren), Verbindlichkeiten (Kreditoren), by role. */
  app.get("/api/companies/:companyId/collective-accounts", async (req) => {
    const { accounts, roles } = await ledger(req).chart(company(req));
    const byNo = new Map(accounts.map((a) => [a.number, a]));
    const pick = (rs: readonly string[]) => rs.map((r) => roles[r]).map((n) => (n ? byNo.get(n) : undefined)).find((a) => a?.active);
    return { debitor: pick(COLLECTIVE_ROLES.debitor) ?? null, kreditor: pick(COLLECTIVE_ROLES.kreditor) ?? null };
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

  app.get("/api/companies/:companyId/drafts", async (req) => {
    const svc = ledger(req);
    const drafts = await svc.listDrafts(company(req));
    const cats = await svc.categories(company(req), drafts.map((d) => d.id));
    return drafts.map((d) => withCategories(d, cats));
  });

  /** Categories sent with a draft or posting are checked before anything is saved. */
  async function checkedCategories(req: FastifyRequest, date: IsoDate): Promise<Record<string, string> | undefined> {
    const raw = (req.body as { categories?: unknown } | undefined)?.categories;
    if (raw === undefined) return undefined;
    const values = categoryValues(raw);
    const cfg = await ledger(req).config(company(req));
    const issues = checkCategoryValues(cfg.categories, date, values);
    if (issues.length)
      throw new LedgerError("invalid category values", issues.map((i) => ({ code: "category", message: i.message })));
    return values;
  }

  app.put("/api/companies/:companyId/drafts/:id", async (req) => {
    const d = draftFromBody(req.body, (req.params as { id: string }).id);
    const cats = await checkedCategories(req, d.date);
    await ledger(req).saveDraft(company(req), d);
    if (cats) await ledger(req).setCategories(company(req), d.id, cats);
    return { id: d.id };
  });

  app.delete("/api/companies/:companyId/drafts/:id", async (req, reply) => {
    await ledger(req).deleteDraft(company(req), (req.params as { id: string }).id);
    return reply.code(204).send();
  });

  /** Post saved drafts together; all or none. */
  app.post("/api/companies/:companyId/drafts/post", async (req, reply) => {
    const { ids } = (req.body ?? {}) as { ids?: unknown };
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000 || !ids.every((i) => typeof i === "string" && UUID_V7_PATTERN.test(i))) throw new RangeError("ids missing or invalid");
    const entries = await ledger(req).postDrafts(company(req), ids as string[]);
    return reply.code(201).send({ posted: entries.length });
  });

  /** Post a draft (new or saved before): the core checks it, the service numbers and chains it. */
  app.post("/api/companies/:companyId/entries", async (req, reply) => {
    const d = draftFromBody(req.body);
    const cats = await checkedCategories(req, d.date);
    const e = await ledger(req).post(company(req), d);
    const categories = cats ? await ledger(req).setCategories(company(req), e.id, cats) : undefined;
    return reply.code(201).send(categories && Object.keys(categories).length ? { ...e, categories } : e);
  });

  // ------------------------------------------------------------ company settings (A11, PLAN 3.13)

  /** The configuration as stored, its version (for saving) and the locked settings with reasons. */
  app.get("/api/companies/:companyId/config/raw", async (req) => ledger(req).rawConfig(company(req)));

  /** The configuration as a company.yaml file (view / export). */
  app.get("/api/companies/:companyId/config/file", async (req, reply) => {
    const r = await ledger(req).rawConfig(company(req));
    return reply.type("text/yaml; charset=utf-8").send(toYaml(r.config));
  });

  /**
   * Save the configuration, from the screens (`config`) or an imported file (`yaml`), after
   * the same checks as the file import plus the locks. `preview` shows the changes only.
   */
  app.put("/api/companies/:companyId/config", async (req, reply) => {
    const b = (req.body ?? {}) as { config?: unknown; yaml?: unknown; expectedVersion?: unknown; preview?: unknown };
    if (!Number.isInteger(b.expectedVersion)) throw new BadRequest("expectedVersion must be a number");
    let raw: unknown = b.config;
    if (typeof b.yaml === "string") {
      try {
        raw = parseYaml(b.yaml);
      } catch (e) {
        throw new BadRequest(`the file is not valid YAML: ${(e as Error).message}`);
      }
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new BadRequest("config must be a mapping");
    const r = await ledger(req).updateConfig(company(req), raw, { expectedVersion: b.expectedVersion as number, preview: b.preview === true });
    return reply.code(r.ok ? 200 : 422).send(r);
  });

  // ------------------------------------------------------------ chart of accounts (B2, A11)

  const positionsOf = (layouts: Record<string, string>) =>
    Object.values(layouts).flatMap((id) => {
      const l = opts.data.layouts.get(id);
      return l ? l.positions.map((p) => ({ id: p.id, label: p.label, statement: l.statement, ...(p.side ? { side: p.side } : {}) })) : [];
    });

  /** Every account with whether it is in use and its system roles, plus the report positions to choose from. */
  app.get("/api/companies/:companyId/chart", async (req) => {
    const t = await ledger(req).chartTable(company(req));
    // Groups only shape the tree view: take them from the current chart file, so a company
    // installed before the groups were extended sees them too.
    // The same for the EÜR assignment (euer-map.yaml): it only feeds the EÜR view for now.
    const file = opts.data.charts.get(t.chartId);
    const groups = file?.manifest.groups ?? t.groups;
    const layouts: Record<string, string> = { ...t.layouts, ...(file?.manifest.layouts.euer ? { euer: file.manifest.layouts.euer } : {}) };
    const euerMap = file?.euerMap ?? [];
    const euerOf = (n: string) => euerMap.find((r) => n.length === r.from.length && n >= r.from && n <= r.to)?.position ?? null;
    const statements = Object.values(layouts).flatMap((id) => {
      const l = opts.data.layouts.get(id);
      return l ? [{ statement: l.statement, name: l.name, title: l.title ?? null, sides: l.sides ?? {}, review: l.review ?? null }] : [];
    });
    return {
      ...t,
      layouts,
      groups,
      statements,
      accounts: t.accounts.map((a) => ({ ...a, euer: euerMap.length ? euerOf(a.number) : null })),
      positions: positionsOf(layouts),
    };
  });

  /** The company's chart as accounts.csv (B1b), in the chart file format (PLAN 3.1). */
  app.get("/api/companies/:companyId/chart/file", async (req, reply) => {
    const t = await ledger(req).chartTable(company(req));
    const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = ["number;name;type;tax_code;auto;report_position;active"];
    for (const a of t.accounts)
      lines.push(
        [a.number, cell(a.name), a.type, a.taxCode ?? "", a.auto ? "true" : "", a.reportPosition ?? "", String(a.active)].join(";"),
      );
    return reply
      .type("text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="accounts.csv"`)
      .send(lines.join("\n") + "\n");
  });

  const saveAccount = async (req: FastifyRequest, reply: FastifyReply, create: boolean) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const str = (k: string) => {
      if (typeof b[k] !== "string") throw new BadRequest(`${k} must be text`);
      return b[k] as string;
    };
    const opt = (k: string) => {
      if (b[k] === undefined || b[k] === null || b[k] === "") return null;
      return str(k);
    };
    const number = create ? str("number") : (req.params as { number: string }).number;
    const input = {
      number,
      name: str("name"),
      type: str("type") as AccountRecord["type"],
      taxCode: opt("taxCode"),
      auto: b.auto === true,
      reportPosition: opt("reportPosition"),
      active: b.active !== false,
      color: opt("color"),
    };
    const svc = ledger(req);
    const id = company(req);
    const t = await svc.chartTable(id);
    const r = await svc.saveAccount(id, input, {
      create,
      positions: new Set(positionsOf(t.layouts).map((p) => p.id)),
      preview: b.preview === true,
    });
    return reply.code(!r.ok ? 422 : create && b.preview !== true ? 201 : 200).send(r);
  };
  app.post("/api/companies/:companyId/accounts", (req, reply) => saveAccount(req, reply, true));
  app.put("/api/companies/:companyId/accounts/:number", (req, reply) => saveAccount(req, reply, false));

  // ------------------------------------------------------------ tax codes (PLAN 3.6, A11)

  app.get("/api/companies/:companyId/tax-code-files", async (req) => ledger(req).taxCodeTable(company(req)));

  /** New rate periods for one code; rates in force on posted dates are locked. */
  app.put("/api/companies/:companyId/tax-code-files/:file/codes/:code/rates", async (req, reply) => {
    const p = req.params as { file: string; code: string };
    const b = (req.body ?? {}) as { rates?: unknown; preview?: unknown };
    if (!Array.isArray(b.rates) || !b.rates.every((r) => r && typeof r === "object" && typeof r.from === "string" && typeof r.rate === "string"))
      throw new BadRequest("rates must be a list of { from, rate } texts");
    const r = await ledger(req).setTaxRates(company(req), p.file, p.code, b.rates as { from: string; rate: string }[], {
      preview: b.preview === true,
    });
    return reply.code(r.ok ? 200 : 422).send(r);
  });

  // ------------------------------------------------------------ contacts (C18)

  const partyBody = (body: unknown): Omit<Party, "id"> => {
    const b = (body ?? {}) as Record<string, unknown>;
    if (typeof b.name !== "string") throw new BadRequest("name must be text");
    if (!Array.isArray(b.roles) || !b.roles.every((r) => typeof r === "string")) throw new BadRequest("roles must be a list");
    const p: Omit<Party, "id"> = { name: b.name, roles: b.roles as Party["roles"], active: b.active !== false };
    // Debitor/Kreditor numbers are never taken from input: they are assigned at posting.
    for (const k of ["iban", "vatId", "email", "address"] as const) {
      const v = b[k];
      if (v === undefined || v === null || v === "") continue;
      if (typeof v !== "string") throw new BadRequest(`${k} must be text`);
      p[k] = k === "iban" || k === "vatId" ? v.replace(/\s+/g, "").toUpperCase() : v.trim();
    }
    return p;
  };

  app.get("/api/companies/:companyId/parties", async (req) => ledger(req).parties(company(req)));

  app.post("/api/companies/:companyId/parties", async (req, reply) => {
    try {
      const id = await ledger(req).createParty(company(req), partyBody(req.body));
      const created = (await ledger(req).parties(company(req))).find((p) => p.id === id);
      return reply.code(201).send(created);
    } catch (e) {
      if (e instanceof LedgerError && /invalid contact/.test(e.message)) return reply.code(422).send({ ok: false, issues: [e.message.replace("invalid contact: ", "")], changes: [] });
      throw e;
    }
  });

  app.put("/api/companies/:companyId/parties/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!UUID_V7_PATTERN.test(id)) throw new BadRequest("invalid contact id");
    const r = await ledger(req).updateParty(company(req), id, partyBody(req.body), {
      preview: (req.body as { preview?: unknown } | null)?.preview === true,
    });
    return reply.code(r.ok ? 200 : 422).send(r);
  });

  app.delete("/api/companies/:companyId/parties/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!UUID_V7_PATTERN.test(id)) throw new BadRequest("invalid contact id");
    await ledger(req).deleteParty(company(req), id);
    return reply.code(204).send();
  });

  // ------------------------------------------------------------ batch editing (C15)

  /** What a batch would do (nothing is saved): action, numbers and lines per booking. */
  app.post("/api/companies/:companyId/batches/preview", async (req) => {
    const { entryIds, change } = batchBody(req.body);
    return ledger(req).previewBatch(company(req), entryIds, change);
  });

  /** Apply a batch: all bookings or none. */
  app.post("/api/companies/:companyId/batches", async (req, reply) => {
    const { entryIds, change } = batchBody(req.body);
    return reply.code(201).send(await ledger(req).applyBatch(company(req), entryIds, change));
  });

  app.get("/api/companies/:companyId/batches", async (req) => ledger(req).listBatches(company(req)));

  app.post("/api/companies/:companyId/batches/:id/undo", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!UUID_V7_PATTERN.test(id)) throw new BadRequest("invalid batch id");
    const preview = (req.query as { preview?: string }).preview === "1";
    const r = await ledger(req).undoBatch(company(req), id, { preview });
    return reply.code(preview ? 200 : 201).send(r);
  });

  // ------------------------------------------------------------ booking categories (C14)

  /** Replace the category definitions of the company (only `categories` in the config changes). */
  app.put("/api/companies/:companyId/category-definitions", async (req, reply) => {
    const raw = (req.body as { categories?: unknown } | undefined)?.categories;
    if (!Array.isArray(raw)) throw new BadRequest("categories must be a list");
    const r = await ledger(req).setCategoryDefinitions(company(req), raw);
    if (!r.ok) return reply.code(422).send({ error: "invalid categories", configIssues: r.issues });
    return (await ledger(req).config(company(req))).categories;
  });

  /** How the app looks for this company (colours, light/dark, lists, language); applies at once. */
  app.put("/api/companies/:companyId/appearance", async (req, reply) => {
    const b = req.body;
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new BadRequest("appearance must be a mapping");
    const r = await ledger(req).setAppearance(company(req), b as Record<string, unknown>);
    if (!r.ok) return reply.code(422).send({ error: "invalid appearance", configIssues: r.issues });
    const c = await ledger(req).config(company(req));
    return { ...c.appearance, locale: c.locale };
  });

  /** Set category values of one booking (draft or posted). An empty value removes it. */
  app.put("/api/companies/:companyId/entries/:id/categories", async (req) => {
    const values = categoryValues((req.body as { values?: unknown } | undefined)?.values);
    return ledger(req).setCategories(company(req), (req.params as { id: string }).id, values);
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

  /**
   * One booking with its categories, whether it may be changed in place (`editable`, from
   * GobdPolicy) and, for posted bookings, the draft that posts it again (for editing).
   */
  app.get("/api/companies/:companyId/entries/:id", async (req, reply) => {
    const svc = ledger(req);
    const id = company(req);
    const e = await svc.getEntry(id, (req.params as { id: string }).id);
    if (!e) return reply.code(404).send({ error: "entry not found" });
    const editable = (await svc.editableIds(id, [e])).has(e.id);
    const cats = await svc.categories(id, [e.id]);
    const d = e.status === "posted" ? draftFromPosted(e) : undefined;
    const reversal = await svc.reversalOf(id, e.id);
    const original = e.reverses ? await svc.getEntry(id, e.reverses) : undefined;
    return {
      ...withCategories(e, cats),
      ...(reversal ? { reversedBy: { id: reversal.id, no: `${reversal.fiscalYear}/${reversal.number}` } } : {}),
      ...(original ? { reversesNo: `${original.fiscalYear.label}/${original.number}` } : {}),
      ...(editable ? { editable: true } : {}),
      ...(d ? { draft: { ...d, lines: d.lines.map((l) => ({ ...l, amount: l.amount.cents.toString() })) } } : {}),
    };
  });

  /** Change a posted booking in place, where GobdPolicy allows it (relaxed mode); else 422. */
  app.put("/api/companies/:companyId/entries/:id", async (req) => {
    const d = draftFromBody(req.body, (req.params as { id: string }).id);
    const cats = await checkedCategories(req, d.date);
    const svc = ledger(req);
    const e = await svc.updatePosted(company(req), d);
    const categories = cats ? await svc.setCategories(company(req), e.id, cats) : undefined;
    return categories && Object.keys(categories).length ? { ...e, categories } : e;
  });

  /** Journal with search: fy (fiscal year start), text, from, to, account, party, min, max (cents). */
  app.get("/api/companies/:companyId/entries", async (req) => {
    const p = req.query as Record<string, string | undefined>;
    const fy = p.fy ? dateParam(req, "fy", true) : undefined;
    const q: EntryQuery = {};
    if (p.text) q.text = p.text;
    if (p.from) q.from = dateParam(req, "from", true);
    if (p.to) q.to = dateParam(req, "to", true);
    if (p.account) q.account = p.account;
    if (p.party) q.partyId = p.party;
    if (p.min) q.minCents = centsParam(p.min, "min");
    if (p.max) q.maxCents = centsParam(p.max, "max");
    const svc = ledger(req);
    const entries = await svc.listEntries(company(req), fy);
    const cats = await svc.categories(company(req));
    const want = categoryFilter(p);
    let names: SearchNames = {};
    if (q.text) {
      const [{ accounts }, parties] = await Promise.all([svc.chart(company(req)), svc.parties(company(req))]);
      const acc = new Map(accounts.map((a) => [a.number, a.name]));
      const par = new Map(parties.map((x) => [x.id, [x.name, x.debitorNo, x.kreditorNo].filter(Boolean).join(" ")]));
      names = { account: (n) => acc.get(n), party: (id) => par.get(id) };
    }
    // a deleted booking (GoBD relaxed) shows only as the missing number
    const shown = entries.filter((e) => e.status === "posted" && matchEntry(e, q, { ...names, categories: Object.values(cats.get(e.id) ?? {}) }) && matchCategories(cats.get(e.id), want));
    const editable = await svc.editableIds(company(req), shown);
    return shown.map((e) => ({ ...withCategories(e, cats), ...(editable.has(e.id) ? { editable: true } : {}) }));
  });

  /** Summen- und Saldenliste for [from, to] (one fiscal year, or several). */
  app.get("/api/companies/:companyId/susa", async (req) => {
    const { entries, period } = await periodEntries(req);
    return trialBalance(entries, period);
  });

  /** Kontoblatt of one account for [from, to] (one fiscal year, or several). */
  app.get("/api/companies/:companyId/accounts/:account/ledger", async (req) => {
    const { entries, period } = await periodEntries(req);
    const number = (req.params as { account: string }).account;
    // a Debitor or Kreditor number is a Personenkonto: its contact's lines on the Sammelkonten
    const personal = await personalAccount(req, number);
    const kb = personal ? personalLedger(entries, { number, ...personal }, period) : accountLedger(entries, number, period);
    const byId = new Map(entries.map((e) => [e.id, e]));
    const editable = await ledger(req).editableIds(company(req), entries.filter((e) => kb.lines.some((l) => l.entryId === e.id)));
    // every line of the booking, for the multi-line view (all accounts, the current one marked)
    return { ...kb, lines: kb.lines.map((l) => ({ ...l, entryLines: byId.get(l.entryId)?.lines ?? [], ...(editable.has(l.entryId) ? { editable: true } : {}) })) };
  });

  /** Sammelkonten (Forderungen or Verbindlichkeiten) of a kind, by role. */
  async function collectiveAccounts(req: FastifyRequest, kind: PersonalKind): Promise<string[]> {
    const { roles } = await ledger(req).chart(company(req));
    return COLLECTIVE_ROLES[kind].flatMap((r) => (roles[r] ? [roles[r]] : []));
  }

  /** The contact and Sammelkonten behind a Personenkonto number, unless the number is a chart account. */
  async function personalAccount(req: FastifyRequest, number: string): Promise<{ partyId: string; collective: string[] } | undefined> {
    const svc = ledger(req);
    const { accounts } = await svc.chart(company(req));
    if (accounts.some((a) => a.number === number)) return undefined;
    const party = (await svc.parties(company(req))).find((x) => x.debitorNo === number || x.kreditorNo === number);
    if (!party) return undefined;
    const kind: PersonalKind = party.debitorNo === number ? "debitor" : "kreditor";
    return { partyId: party.id, collective: await collectiveAccounts(req, kind) };
  }

  /**
   * Saldenliste of the Personenkonten (Debitoren and Kreditoren) for [from, to]: per contact with
   * a number, plus the Sammelkonto lines without a contact, so the Abstimmung is visible.
   */
  app.get("/api/companies/:companyId/personal-balances", async (req) => {
    const { entries, period } = await periodEntries(req);
    const parties = await ledger(req).parties(company(req));
    const out = [];
    for (const kind of ["debitor", "kreditor"] as const) {
      const rows = personalBalances(entries, await collectiveAccounts(req, kind), period);
      for (const r of rows) {
        const p = r.partyId ? parties.find((x) => x.id === r.partyId) : undefined;
        const number = kind === "debitor" ? p?.debitorNo : p?.kreditorNo;
        out.push({ kind, partyId: r.partyId, ...(number ? { number } : {}), opening: r.opening, debit: r.debit, credit: r.credit, closing: r.closing });
      }
    }
    return { period, rows: out };
  });

  async function periodEntries(req: FastifyRequest) {
    const from = dateParam(req, "from", true);
    const to = dateParam(req, "to", true);
    if (to < from) throw new BadRequest("to is before from");
    const id = company(req);
    const svc = ledger(req);
    // The opening balance counts from the start of the fiscal year `from` is in. A period may
    // run over several years ("Alle Jahre"); without a closing (M4) the years then add up.
    const fy = fiscalYearOf((await svc.config(id)).fiscalYear, from);
    const want = categoryFilter(req.query as Record<string, string | undefined>);
    const cats = want.length ? await svc.categories(id) : undefined;
    const all = to > fy.end ? (await svc.listEntries(id)).filter((e) => e.date >= fy.start) : await svc.listEntries(id, fy.start);
    const entries = all.filter((e) => e.status === "posted" && (!cats || matchCategories(cats.get(e.id), want)));
    return { entries, period: { from, to } };
  }
}

/** `cat.<id>=<value>` query parameters: bookings must have every given value. */
function categoryFilter(q: Record<string, string | undefined>): [string, string][] {
  return Object.entries(q)
    .filter((kv): kv is [string, string] => kv[0].startsWith("cat.") && typeof kv[1] === "string" && kv[1] !== "")
    .map(([k, v]) => [k.slice(4), v]);
}

function matchCategories(values: Record<string, string> | undefined, want: [string, string][]): boolean {
  return want.every(([k, v]) => values?.[k] === v);
}

function withCategories<T extends { id: string }>(e: T, cats: Map<string, Record<string, string>>): T & { categories?: Record<string, string> } {
  const c = cats.get(e.id);
  return c ? { ...e, categories: c } : e;
}

/** Body of a batch: the selected bookings and the change. */
function batchBody(body: unknown): { entryIds: string[]; change: BatchChange } {
  const b = (body ?? {}) as { entryIds?: unknown; change?: unknown };
  if (!Array.isArray(b.entryIds) || b.entryIds.length === 0 || b.entryIds.length > 1000 || !b.entryIds.every((x) => typeof x === "string" && UUID_V7_PATTERN.test(x)))
    throw new BadRequest("entryIds must be 1–1000 booking ids");
  const c = (b.change ?? {}) as Record<string, unknown>;
  if (typeof c !== "object" || Array.isArray(c)) throw new BadRequest("change must be an object");
  const change: BatchChange = {};
  for (const k of Object.keys(c))
    if (!["date", "text", "replaceAccounts", "setTaxCode", "setParty", "categories", "replace"].includes(k)) throw new BadRequest(`unknown change ${k}`);
  if (c.replace !== undefined) {
    // one booking corrected as a whole (drawer): same checks as any draft
    if (b.entryIds.length !== 1) throw new BadRequest("replace corrects exactly one booking");
    const d = draftFromBody(c.replace, b.entryIds[0] as string);
    change.replace = { date: d.date, text: d.text, lines: d.lines };
  }
  if (c.date !== undefined) {
    if (!isIsoDate(c.date)) throw new BadRequest("date must be YYYY-MM-DD");
    change.date = c.date;
  }
  if (c.text !== undefined) {
    if (typeof c.text !== "string") throw new BadRequest("text must be a text");
    change.text = c.text;
  }
  if (c.replaceAccounts !== undefined) {
    const r = c.replaceAccounts;
    if (!Array.isArray(r) || !r.every((x) => typeof x?.from === "string" && typeof x?.to === "string"))
      throw new BadRequest("replaceAccounts must be a list of {from, to}");
    change.replaceAccounts = r.map((x: { from: string; to: string }) => ({ from: x.from, to: x.to }));
  }
  if (c.setTaxCode !== undefined) {
    const t = c.setTaxCode as { account?: unknown; code?: unknown };
    if (typeof t?.account !== "string" || !(typeof t.code === "string" || t.code === null))
      throw new BadRequest("setTaxCode must be {account, code (text or null)}");
    change.setTaxCode = { account: t.account, code: t.code };
  }
  if (c.setParty !== undefined) {
    const s = c.setParty as { account?: unknown; partyId?: unknown };
    if (!(typeof s?.account === "string" || s?.account === null) || !(typeof s.partyId === "string" || s.partyId === null))
      throw new BadRequest("setParty must be {account (text or null), partyId (text or null)}");
    change.setParty = { account: s.account, partyId: s.partyId };
  }
  if (c.categories !== undefined) change.categories = categoryValues(c.categories);
  return { entryIds: b.entryIds as string[], change };
}

/** A category → value object of strings. */
function categoryValues(raw: unknown): Record<string, string> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new BadRequest("categories must be an object of texts");
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== "string") throw new BadRequest(`category ${k} must be a text`);
    out[k] = v;
  }
  return out;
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

