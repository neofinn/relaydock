import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

export async function runMigrations(url: string) {
  const sql = postgres(url, { max: 1 });
  try {
    await migrate(drizzle(sql), { migrationsFolder: process.env.RELAYDOCK_MIGRATIONS_DIR ?? path.join(process.cwd(), "drizzle") });
    console.log("[relaydock] database migrations applied");
  } finally {
    await sql.end();
  }
}
