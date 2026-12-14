import postgres from "postgres";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sql = postgres.Sql<any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Tx = postgres.TransactionSql<any> | Sql;

const g = globalThis as unknown as { __reachSql?: Sql };

export function db(): Sql {
  if (!g.__reachSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    g.__reachSql = postgres(url, {
      max: Number(process.env.DB_POOL ?? 10),
      onnotice: () => {},
      // Parse numeric columns as numbers: predictions and ages are measurements, not money.
      types: { numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: (x: string) => parseFloat(x) } },
    });
  }
  return g.__reachSql!;
}

export async function closeDb() {
  if (g.__reachSql) {
    await g.__reachSql.end({ timeout: 2 });
    g.__reachSql = undefined;
  }
}
