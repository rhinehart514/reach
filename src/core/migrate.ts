import { readFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "./db";

export async function migrate() {
  const sql = db();
  const ddl = readFileSync(join(process.cwd(), "src/core/schema.sql"), "utf8");
  await sql.unsafe(ddl);
  await sql`insert into principals (id, kind, name) values ('sys_worker', 'system', 'Publisher') on conflict do nothing`;
}
