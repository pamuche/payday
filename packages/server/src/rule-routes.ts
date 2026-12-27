import type { FastifyInstance, FastifyRequest } from "fastify";
import { UUID_V7_PATTERN } from "@payday/core";
import { BankRuleService, type BookItem } from "@payday/db";
import { catalogOf, type LedgerRouteOptions } from "./ledger-routes.js";

// Rules and inbox for bank transactions (PLAN E1 to E4, E6). Amounts are cent strings; a rule's
// amount limits are decimal text, as stored (packages/core, rules.ts).

export function registerRuleRoutes(app: FastifyInstance, opts: LedgerRouteOptions): void {
  const catalog = catalogOf(opts.data);
  const service = (req: FastifyRequest) => new BankRuleService(opts.db, { tenantId: req.tenantId!, companyIds: "*", deviceId: opts.deviceId }, catalog);
  const uuid = (v: unknown, name: string): string => {
    if (typeof v !== "string" || !UUID_V7_PATTERN.test(v)) throw new RangeError(`invalid ${name}`);
    return v;
  };
  const company = (req: FastifyRequest) => uuid((req.params as { companyId: string }).companyId, "company id");
  const ruleId = (req: FastifyRequest) => uuid((req.params as { ruleId: string }).ruleId, "rule id");
  const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;
  const base = "/api/companies/:companyId";

  app.get(`${base}/bank-rules`, async (req) => service(req).rules(company(req)));
  app.post(`${base}/bank-rules`, async (req, reply) => reply.code(201).send(await service(req).createRule(company(req), body(req).rule)));
  app.post(`${base}/bank-rules/try`, async (req) => {
    const b = body(req);
    const r = await service(req).tryRule(company(req), b.rule, b.id === undefined ? undefined : uuid(b.id, "rule id"));
    return { ...r, transactions: r.transactions.map((t) => ({ ...t, amount: t.amount.cents.toString() })) };
  });
  app.post(`${base}/bank-rules/order`, async (req, reply) => {
    const { ids } = body(req);
    if (!Array.isArray(ids)) throw new RangeError("ids missing");
    await service(req).orderRules(company(req), ids.map((i) => uuid(i, "rule id")));
    return reply.code(204).send();
  });
  app.put(`${base}/bank-rules/:ruleId`, async (req) => {
    const b = body(req);
    if (typeof b.expectedVersion !== "number") throw new RangeError("expectedVersion missing");
    return service(req).updateRule(company(req), ruleId(req), b.rule, { expectedVersion: b.expectedVersion, preview: b.preview === true });
  });
  app.delete(`${base}/bank-rules/:ruleId`, async (req, reply) => {
    await service(req).deleteRule(company(req), ruleId(req));
    return reply.code(204).send();
  });

  app.get(`${base}/bank-proposals`, async (req) =>
    (await service(req).proposals(company(req))).map((p) => ({
      ...p,
      ...(p.split ? { split: { account: p.split.account, interest: p.split.interest.cents.toString(), principal: p.split.principal.cents.toString() } } : {}),
      ...(p.booked ? { booked: { ...p.booked, amount: p.booked.amount.cents.toString() } } : {}),
    })),
  );
  const txId = (req: FastifyRequest) => uuid((req.params as { txId: string }).txId, "transaction id");
  app.post(`${base}/bank-transactions/:txId/link`, async (req, reply) => {
    await service(req).linkBooked(company(req), txId(req), uuid(body(req).entryId, "entry id"));
    return reply.code(204).send();
  });
  app.post(`${base}/bank-transactions/:txId/unlink`, async (req, reply) => {
    await service(req).unlink(company(req), txId(req));
    return reply.code(204).send();
  });
  app.post(`${base}/bank-transactions/book`, async (req, reply) => {
    const { items } = body(req);
    if (!Array.isArray(items) || items.length === 0 || items.length > 1000) throw new RangeError("items missing or too many");
    const entries = await service(req).book(
      company(req),
      items.map((x): BookItem => {
        const i = (x ?? {}) as Record<string, unknown>;
        if (typeof i.account !== "string" || !i.account) throw new RangeError("account missing");
        if (i.taxCode !== undefined && i.taxCode !== null && typeof i.taxCode !== "string") throw new RangeError("invalid taxCode");
        if (i.text !== undefined && (typeof i.text !== "string" || i.text.length > 500)) throw new RangeError("invalid text");
        if (i.interestAccount !== undefined && (typeof i.interestAccount !== "string" || !i.interestAccount)) throw new RangeError("invalid interestAccount");
        return {
          id: uuid(i.id, "transaction id"),
          account: i.account,
          text: i.text ?? "",
          ...(i.taxCode !== undefined ? { taxCode: i.taxCode } : {}),
          ...(i.ruleId !== undefined ? { ruleId: uuid(i.ruleId, "rule id") } : {}),
          ...(i.interestAccount !== undefined ? { interestAccount: i.interestAccount } : {}),
          ...(i.evenIfBooked === true ? { evenIfBooked: true } : {}),
        };
      }),
    );
    return reply.code(201).send(entries.map((e) => ({ id: e.id, number: e.number, fiscalYear: e.fiscalYear.label })));
  });
}
