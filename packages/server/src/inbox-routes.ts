import type { FastifyInstance, FastifyRequest } from "fastify";
import { UUID_V7_PATTERN } from "@payday/core";
import { BankInboxService, type BookItem } from "@payday/db";
import { catalogOf, type LedgerRouteOptions } from "./ledger-routes.js";

// Booking the open bank transactions ("Zu buchen", PLAN E6). Amounts are cent strings.

export function registerInboxRoutes(app: FastifyInstance, opts: LedgerRouteOptions): void {
  const catalog = catalogOf(opts.data);
  const service = (req: FastifyRequest) => new BankInboxService(opts.db, { tenantId: req.tenantId!, companyIds: "*", deviceId: opts.deviceId }, catalog);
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
      ...(o.split ? { split: { interest: o.split.interest.cents.toString(), principal: o.split.principal.cents.toString() } } : {}),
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
          ...(i.interestAccount !== undefined ? { interestAccount: i.interestAccount } : {}),
          ...(i.evenIfBooked === true ? { evenIfBooked: true } : {}),
        };
      }),
    );
    return reply.code(201).send(entries.map((e) => ({ id: e.id, number: e.number, fiscalYear: e.fiscalYear.label })));
  });
}
