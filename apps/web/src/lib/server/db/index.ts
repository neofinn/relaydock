import "server-only";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../env";
import * as schema from "./schema";

type DB = PostgresJsDatabase<typeof schema>;
const g = globalThis as unknown as { __rdDb?: DB };

/** Created on first use so builds and imports don't need DATABASE_URL. */
function instance(): DB {
  return (g.__rdDb ??= drizzle(postgres(env.databaseUrl, { max: 10 }), { schema }));
}

export const db = new Proxy({} as DB, {
  get(_t, prop) {
    const inst = instance();
    const v = Reflect.get(inst, prop, inst);
    return typeof v === "function" ? v.bind(inst) : v;
  },
});
export { schema };
