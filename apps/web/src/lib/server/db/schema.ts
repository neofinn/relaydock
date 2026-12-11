import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  isOwner: boolean("is_owner").notNull().default(false),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    /** sha256 of the cookie token; the raw token is never stored. */
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * Encrypted secrets (API keys, tokens, gateway HMAC secrets). AES-256-GCM with
 * AAD bound to (user, secret id, kind), so ciphertexts cannot be swapped between rows.
 */
export const secrets = pgTable("secrets", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // provider_api_key | github_token | mcp_token | gateway_secret
  keyVersion: integer("key_version").notNull().default(1),
  iv: text("iv").notNull(),
  ciphertext: text("ciphertext").notNull(),
  tag: text("tag").notNull(),
  hint: text("hint").notNull(), // last 4 chars, for display only
  createdAt: createdAt(),
});

export const providerConfigs = pgTable("provider_configs", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"anthropic" | "openai_compatible">().notNull(),
  label: text("label").notNull(),
  baseUrl: text("base_url"),
  model: text("model").notNull(),
  secretId: uuid("secret_id").references(() => secrets.id, { onDelete: "set null" }),
  isDefault: boolean("is_default").notNull().default(false),
  /** Provider options, e.g. { effort: "high", maxTokens: 64000 }. */
  options: jsonb("options").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

export const githubConnections = pgTable("github_connections", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  login: text("login").notNull(),
  method: text("method").$type<"pat" | "oauth">().notNull(),
  scopes: text("scopes"),
  secretId: uuid("secret_id")
    .notNull()
    .references(() => secrets.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});

export const mcpConnectors = pgTable("mcp_connectors", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  url: text("url").notNull(),
  secretId: uuid("secret_id").references(() => secrets.id, { onDelete: "set null" }),
  enabled: boolean("enabled").notNull().default(true),
  /** Run tools the server marks readOnlyHint without asking. Writes always need approval. */
  autoApproveReads: boolean("auto_approve_reads").notNull().default(true),
  createdAt: createdAt(),
});

export const gateways = pgTable("gateways", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  url: text("url").notNull(),
  secretId: uuid("secret_id")
    .notNull()
    .references(() => secrets.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});

export const projects = pgTable(
  "projects",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    gatewayId: uuid("gateway_id").references(() => gateways.id, { onDelete: "set null" }),
    /** Environment id on the gateway (container rd-<envId>). */
    envId: text("env_id").notNull().unique(),
    envState: text("env_state").notNull().default("missing"),
    image: text("image"),
    cpus: real("cpus"),
    memoryMb: integer("memory_mb"),
    repoUrl: text("repo_url"),
    repoDir: text("repo_dir"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("projects_user_idx").on(t.userId)],
);

export type ThreadStatus = "idle" | "running" | "awaiting_approval" | "error";

export const threads = pgTable(
  "threads",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    providerConfigId: uuid("provider_config_id").references(() => providerConfigs.id, { onDelete: "set null" }),
    /** Provider kind the native history was written in; fixed for the thread's lifetime. */
    providerKind: text("provider_kind").$type<"anthropic" | "openai_compatible">().notNull(),
    title: text("title").notNull().default("New chat"),
    status: text("status").$type<ThreadStatus>().notNull().default("idle"),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("threads_user_idx").on(t.userId, t.updatedAt)],
);

/** Provider-native conversation history (Anthropic MessageParam or OpenAI ChatCompletionMessageParam). */
export const messages = pgTable(
  "messages",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    role: text("role").notNull(),
    native: jsonb("native").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("messages_thread_seq_idx").on(t.threadId, t.seq)],
);

export type Risk = "read" | "write" | "destructive";
export type ToolCallStatus = "pending_approval" | "approved" | "denied" | "running" | "succeeded" | "failed";

export const toolCalls = pgTable(
  "tool_calls",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    /** The assistant message that requested this call. */
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    toolUseId: text("tool_use_id").notNull(),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    input: jsonb("input").notNull(),
    inputError: text("input_error"),
    risk: text("risk").$type<Risk>().notNull(),
    reason: text("reason"),
    status: text("status").$type<ToolCallStatus>().notNull(),
    result: text("result"),
    isError: boolean("is_error").notNull().default(false),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("tool_calls_thread_idx").on(t.threadId), index("tool_calls_message_idx").on(t.messageId)],
);

export const commandRuns = pgTable(
  "command_runs",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    toolCallId: uuid("tool_call_id").references(() => toolCalls.id, { onDelete: "set null" }),
    source: text("source").$type<"agent" | "user">().notNull(),
    command: text("command").notNull(),
    output: text("output").notNull().default(""),
    exitCode: integer("exit_code"),
    timedOut: boolean("timed_out").notNull().default(false),
    startedAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("command_runs_project_idx").on(t.projectId, t.startedAt)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    target: text("target"),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_user_idx").on(t.userId, t.createdAt)],
);
