import { DatabaseSync } from "node:sqlite";
import pg from "pg";

export type Dialect = "pg" | "sqlite";
export type Param = string | number | bigint | null;

/** Who is asking: every tenant-scoped query runs with this context. */
export interface TenantContext {
  tenantId: string;
  /** "*" = all companies of the tenant, otherwise an explicit list. */
  companyIds: "*" | readonly string[];
  deviceId: string;
  userId?: string;
}

/** Minimal database access used by the repositories. SQL uses `?` placeholders. */
export interface Db {
  readonly dialect: Dialect;
  all<T = Record<string, unknown>>(sql: string, params?: readonly Param[]): Promise<T[]>;
  run(sql: string, params?: readonly Param[]): Promise<void>;
  /**
   * Run fn in a transaction. With a tenant context, Postgres switches to the
   * restricted role payday_app so row-level security applies.
   */
  tx<T>(fn: (db: Db) => Promise<T>, ctx?: TenantContext): Promise<T>;
  close(): Promise<void>;
}

function toPgPlaceholders(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out;
}

class PgClientDb implements Db {
  readonly dialect = "pg" as const;
  constructor(private readonly client: pg.PoolClient) {}
  async all<T>(sql: string, params: readonly Param[] = []): Promise<T[]> {
    const r = await this.client.query(toPgPlaceholders(sql), params as Param[]);
    return r.rows.map(normalizeRow) as T[];
  }
  async run(sql: string, params: readonly Param[] = []): Promise<void> {
    await this.client.query(toPgPlaceholders(sql), params as Param[]);
  }
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    return fn(this); // already inside a transaction
  }
  async close(): Promise<void> {}
}

export class PgDb implements Db {
  readonly dialect = "pg" as const;
  private readonly pool: pg.Pool;
  /** Last error of an idle pooled connection (for diagnostics). */
  lastIdleError: Error | undefined;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString });
    // An idle connection can be closed by the server (restart, admin command). Without a
    // handler, pg raises it as an unhandled error and the process crashes. The pool opens a
    // new connection on the next query, so the error is only remembered.
    this.pool.on("error", (e) => {
      this.lastIdleError = e;
    });
  }

  async all<T>(sql: string, params: readonly Param[] = []): Promise<T[]> {
    const r = await this.pool.query(toPgPlaceholders(sql), params as Param[]);
    return r.rows.map(normalizeRow) as T[];
  }

  async run(sql: string, params: readonly Param[] = []): Promise<void> {
    await this.pool.query(toPgPlaceholders(sql), params as Param[]);
  }

  /** Raw multi-statement SQL (migrations only). */
  async exec(sql: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query(sql);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  async tx<T>(fn: (db: Db) => Promise<T>, ctx?: TenantContext): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (ctx) {
        await client.query("SET LOCAL ROLE payday_app");
        await client.query(
          "SELECT set_config('payday.tenant_id', $1, true), set_config('payday.company_ids', $2, true)",
          [ctx.tenantId, ctx.companyIds === "*" ? "*" : ctx.companyIds.join(",")],
        );
      }
      const result = await fn(new PgClientDb(client));
      await client.query("COMMIT");
      return result;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** The handle passed into a SQLite transaction: nested tx() calls run inside it. */
class SqliteTxDb implements Db {
  readonly dialect = "sqlite" as const;
  constructor(private readonly outer: SqliteDb) {}
  all<T>(sql: string, params?: readonly Param[]): Promise<T[]> {
    return this.outer.all<T>(sql, params);
  }
  run(sql: string, params?: readonly Param[]): Promise<void> {
    return this.outer.run(sql, params);
  }
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async close(): Promise<void> {}
}

export class SqliteDb implements Db {
  readonly dialect = "sqlite" as const;
  private readonly db: DatabaseSync;
  /** One connection: transactions run one after another, never interleaved. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  }

  async all<T>(sql: string, params: readonly Param[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as Param[])) as T[];
  }

  async run(sql: string, params: readonly Param[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as Param[]));
  }

  /** Raw multi-statement SQL (migrations only). */
  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      this.db.exec("BEGIN");
      try {
        const result = await fn(new SqliteTxDb(this));
        this.db.exec("COMMIT");
        return result;
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
