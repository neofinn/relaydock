/** Runs once per server start: applies pending DB migrations (disable with RELAYDOCK_AUTO_MIGRATE=false). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.RELAYDOCK_AUTO_MIGRATE === "false" || !process.env.DATABASE_URL) return;
  const { runMigrations } = await import("./instrumentation-node");
  await runMigrations(process.env.DATABASE_URL);
}
