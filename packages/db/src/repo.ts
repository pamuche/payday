import { UUID_V7_PATTERN, uuidv7 } from "@payday/core";
import type { Db, TenantContext } from "./db.js";

/** Time and randomness are injected so tests can control them. */
export interface Env {
  now(): Date;
  random(n: number): Uint8Array;
}

export const systemEnv: Env = {
  now: () => new Date(),
  random: (n) => crypto.getRandomValues(new Uint8Array(n)),
};

/**
 * Monotonic UUIDv7: ids created later in this process always sort after
 * earlier ones, also within the same millisecond (random tail is incremented).
 */
let lastMs = -1n;
let lastRandom: Uint8Array = new Uint8Array(10);

export function newId(env: Env): string {
  let ms = BigInt(env.now().getTime());
  let random: Uint8Array;
  if (ms <= lastMs) {
    ms = lastMs;
    random = Uint8Array.from(lastRandom);
    for (let i = random.length - 1; i >= 0; i--) {
      random[i] = (random[i]! + 1) & 0xff;
      if (random[i] !== 0) break;
    }
  } else {
    random = env.random(10);
    random[0] = random[0]! & 0x07; // leave room to count up within one millisecond
  }
  lastMs = ms;
  lastRandom = random;
  return uuidv7(ms, random);
}

export interface Company {
  id: string;
  tenant_id: string;
  name: string;
  config: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  version: number;
  origin_device: string;
  has_logo: boolean;
}

export interface ChangeLogEntry {
  id: string;
  tenant_id: string;
  company_id: string | null;
  entity: string;
  entity_id: string;
  entity_version: number;
  op: "insert" | "update" | "delete";
  created_at: string;
  origin_device: string;
}

export interface AuditEntry {
  id: string;
  tenant_id: string;
  company_id: string | null;
  actor_user_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
}

export type Role = "owner" | "admin" | "accountant" | "readonly";

function parseJson(v: unknown): Record<string, unknown> {
  return typeof v === "string" ? (JSON.parse(v) as Record<string, unknown>) : (v as Record<string, unknown>);
}

/**
 * Operations outside any tenant (creating tenants and users).
 * Used by setup and admin tooling, never by tenant-facing API routes.
 */
export class AdminRepo {
  constructor(
    private readonly db: Db,
    private readonly deviceId: string,
    private readonly env: Env = systemEnv,
  ) {}

  async createTenant(name: string): Promise<string> {
    const id = newId(this.env);
    const now = this.env.now().toISOString();
    await this.db.run(
      "INSERT INTO tenant (id, name, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?)",
      [id, name, now, now, this.deviceId],
    );
    return id;
  }

  /**
   * The one local tenant of a desktop or single-user install (PLAN 3.4): the oldest tenant,
   * created on first start. Placeholder for the tenant from the login session (M6).
   */
  async ensureLocalTenant(name: string): Promise<string> {
    const [row] = await this.db.all<{ id: string }>("SELECT id FROM tenant ORDER BY id LIMIT 1");
    return row ? String(row.id) : this.createTenant(name);
  }

  async createUser(email: string, displayName: string): Promise<string> {
    const id = newId(this.env);
    const now = this.env.now().toISOString();
    await this.db.run(
      "INSERT INTO app_user (id, email, display_name, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?)",
      [id, email, displayName, now, now, this.deviceId],
    );
    return id;
  }
}

/**
 * Everything a tenant may do. On Postgres, row-level security enforces the
 * isolation; the WHERE clauses below enforce it on SQLite and double-check on Postgres.
 */
export class TenantRepo {
  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    private readonly env: Env = systemEnv,
  ) {
    if (!UUID_V7_PATTERN.test(ctx.tenantId)) throw new RangeError("invalid tenant id");
  }

  private companyFilter(column: string): { sql: string; params: string[] } {
    if (this.ctx.companyIds === "*") return { sql: "", params: [] };
    if (this.ctx.companyIds.length === 0) return { sql: ` AND ${column} IS NULL`, params: [] };
    const marks = this.ctx.companyIds.map(() => "?").join(", ");
    return { sql: ` AND (${column} IS NULL OR ${column} IN (${marks}))`, params: [...this.ctx.companyIds] };
  }

  /** @internal used by LedgerService */
  assertCompanyAllowed(companyId: string | null): void {
    if (companyId === null || this.ctx.companyIds === "*") return;
    if (!this.ctx.companyIds.includes(companyId)) throw new Error("company not accessible");
  }

  private tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    return this.db.tx(fn, this.ctx);
  }

  /** @internal used by LedgerService */
  async logChange(
    db: Db,
    companyId: string | null,
    entity: string,
    entityId: string,
    entityVersion: number,
    op: ChangeLogEntry["op"],
  ): Promise<void> {
    const now = this.env.now().toISOString();
    await db.run(
      `INSERT INTO change_log (id, tenant_id, company_id, entity, entity_id, entity_version, op,
         created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [newId(this.env), this.ctx.tenantId, companyId, entity, entityId, entityVersion, op, now, now, this.ctx.deviceId],
    );
  }

  createCompany(name: string, config: Record<string, unknown> = {}): Promise<string> {
    return this.tx(async (db) => {
      const id = newId(this.env);
      const now = this.env.now().toISOString();
      await db.run(
        `INSERT INTO company (id, tenant_id, name, config, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, this.ctx.tenantId, name, JSON.stringify(config), now, now, this.ctx.deviceId],
      );
      await this.logChange(db, id, "company", id, 1, "insert");
      await this.appendAuditIn(db, { companyId: id, action: "create", entity: "company", entityId: id, data: { name } });
      return id;
    });
  }

  listCompanies(): Promise<Company[]> {
    return this.tx(async (db) => {
      const f = this.companyFilter("id");
      const rows = await db.all<Omit<Company, "has_logo"> & { logo_mime: string | null }>(
        `SELECT id, tenant_id, name, config, created_at, updated_at, version, origin_device, logo_mime
         FROM company WHERE tenant_id = ?${f.sql} ORDER BY name`,
        [this.ctx.tenantId, ...f.params],
      );
      return rows.map(({ logo_mime, ...r }) => ({
        ...r,
        config: parseJson(r.config),
        version: Number(r.version),
        has_logo: logo_mime !== null && logo_mime !== undefined,
      }));
    });
  }

  /** The company's logo (base64) or undefined. */
  async getCompanyLogo(id: string): Promise<{ mime: string; data: string } | undefined> {
    this.assertCompanyAllowed(id);
    return this.tx(async (db) => {
      const [row] = await db.all<{ logo_mime: string | null; logo_data: string | null }>(
        "SELECT logo_mime, logo_data FROM company WHERE id = ? AND tenant_id = ?",
        [id, this.ctx.tenantId],
      );
      return row?.logo_mime && row.logo_data ? { mime: row.logo_mime, data: row.logo_data } : undefined;
    });
  }

  /** Set or (with null) remove the logo. The caller has checked the file. Change log + audit. */
  async setCompanyLogo(id: string, logo: { mime: string; data: string; sha256: string } | null): Promise<void> {
    this.assertCompanyAllowed(id);
    return this.tx(async (db) => {
      const now = this.env.now().toISOString();
      const rows = await db.all<{ version: number }>(
        `UPDATE company SET logo_mime = ?, logo_data = ?, updated_at = ?, version = version + 1, origin_device = ?
         WHERE id = ? AND tenant_id = ? RETURNING version`,
        [logo?.mime ?? null, logo?.data ?? null, now, this.ctx.deviceId, id, this.ctx.tenantId],
      );
      if (rows.length !== 1) throw new Error("company not found");
      await this.logChange(db, id, "company", id, Number(rows[0]!.version), "update");
      await this.appendAuditIn(db, {
        companyId: id,
        action: logo ? "set_logo" : "remove_logo",
        entity: "company",
        entityId: id,
        data: logo ? { mime: logo.mime, sha256: logo.sha256 } : {},
      });
    });
  }

  async getCompany(id: string): Promise<Company | undefined> {
    return (await this.listCompanies()).find((c) => c.id === id);
  }

  /** Optimistic locking: the caller passes the version it has seen. */
  async renameCompany(id: string, name: string, expectedVersion: number): Promise<void> {
    this.assertCompanyAllowed(id);
    return this.tx(async (db) => {
      const now = this.env.now().toISOString();
      const rows = await db.all<{ version: number }>(
        `UPDATE company SET name = ?, updated_at = ?, version = version + 1, origin_device = ?
         WHERE id = ? AND tenant_id = ? AND version = ? RETURNING version`,
        [name, now, this.ctx.deviceId, id, this.ctx.tenantId, expectedVersion],
      );
      if (rows.length !== 1) throw new Error("company not found or changed by someone else");
      await this.logChange(db, id, "company", id, Number(rows[0]!.version), "update");
      await this.appendAuditIn(db, { companyId: id, action: "rename", entity: "company", entityId: id, data: { name } });
    });
  }

  async addMembership(userId: string, role: Role, companyId: string | null): Promise<string> {
    this.assertCompanyAllowed(companyId);
    return this.tx(async (db) => {
      const id = newId(this.env);
      const now = this.env.now().toISOString();
      await db.run(
        `INSERT INTO membership (id, tenant_id, company_id, user_id, role, created_at, updated_at, origin_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, this.ctx.tenantId, companyId, userId, role, now, now, this.ctx.deviceId],
      );
      await this.logChange(db, companyId, "membership", id, 1, "insert");
      return id;
    });
  }

  /** @internal used by LedgerService */
  async appendAuditIn(
    db: Db,
    e: { companyId: string | null; action: string; entity: string; entityId: string | null; data?: Record<string, unknown> },
  ): Promise<void> {
    const now = this.env.now().toISOString();
    await db.run(
      `INSERT INTO audit_log (id, tenant_id, company_id, actor_user_id, action, entity, entity_id, data,
         created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(this.env), this.ctx.tenantId, e.companyId, this.ctx.userId ?? null, e.action, e.entity,
        e.entityId, JSON.stringify(e.data ?? {}), now, now, this.ctx.deviceId,
      ],
    );
  }

  listAudit(): Promise<AuditEntry[]> {
    return this.tx(async (db) => {
      const f = this.companyFilter("company_id");
      const rows = await db.all<AuditEntry>(
        `SELECT id, tenant_id, company_id, actor_user_id, action, entity, entity_id, data, created_at
         FROM audit_log WHERE tenant_id = ?${f.sql} ORDER BY id`,
        [this.ctx.tenantId, ...f.params],
      );
      return rows.map((r) => ({ ...r, data: parseJson(r.data) }));
    });
  }

  listChanges(afterId = "00000000-0000-0000-0000-000000000000"): Promise<ChangeLogEntry[]> {
    return this.tx(async (db) => {
      const f = this.companyFilter("company_id");
      const rows = await db.all<ChangeLogEntry>(
        `SELECT id, tenant_id, company_id, entity, entity_id, entity_version, op, created_at, origin_device
         FROM change_log WHERE tenant_id = ? AND id > ?${f.sql} ORDER BY id`,
        [this.ctx.tenantId, afterId, ...f.params],
      );
      return rows.map((r) => ({ ...r, entity_version: Number(r.entity_version) }));
    });
  }
}
