import type { FastifyInstance, FastifyRequest } from "fastify";
import { UUID_V7_PATTERN } from "@payday/core";
import { BankInboxService } from "@payday/db";
import { catalogOf, type LedgerRouteOptions } from "./ledger-routes.js";

// The bank transactions the import left open ("Offene Umsätze", PLAN E6). Amounts are cent strings.

export function registerInboxRoutes(app: FastifyInstance, opts: LedgerRouteOptions): void {
  const catalog = catalogOf(opts.data);
  const service = (req: FastifyRequest) => new BankInboxService(opts.db, { tenantId: req.tenantId!, companyIds: "*", deviceId: opts.deviceId }, catalog, opts.data.charts);
  const uuid = (v: unknown, name: string): string => {
    if (typeof v !== "string" || !UUID_V7_PATTERN.test(v)) throw new RangeError(`invalid ${name}`);
    return v;
  };
  const company = (req: FastifyRequest) => uuid((req.params as { companyId: string }).companyId, "company id");
  const txId = (req: FastifyRequest) => uuid((req.params as { txId: string }).txId, "transaction id");
  const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;
  const base = "/api/companies/:companyId/bank-transactions";

  app.get(`${base}/open`, async (req) =>
    (await service(req).open(company(req))).map((o) => ({
      ...o,
      ...(o.booked ? { booked: { ...o.booked, amount: o.booked.amount.cents.toString() } } : {}),
    })),
  );
  app.post(`${base}/:txId/link`, async (req, reply) => {
    await service(req).linkBooked(company(req), txId(req), uuid(body(req).entryId, "entry id"));
    return reply.code(204).send();
  });
  app.post(`${base}/:txId/unlink`, async (req, reply) => {
    await service(req).unlink(company(req), txId(req));
    return reply.code(204).send();
  });
  app.post(`${base}/book`, async (req, reply) => {
    const { ids, evenIfBooked } = body(req);
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000) throw new RangeError("ids missing or too many");
    const r = await service(req).book(company(req), ids.map((i) => uuid(i, "transaction id")), evenIfBooked === true);
    return reply.code(201).send(r);
  });
}
