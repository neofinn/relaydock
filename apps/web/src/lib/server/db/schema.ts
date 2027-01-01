import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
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

/** Raw bytes (Postgres bytea). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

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
  /** Every model this API offers (from its model list), so a chat can switch between them. */
  models: jsonb("models").$type<string[]>().notNull().default([]),
  modelsFetchedAt: timestamp("models_fetched_at", { withTimezone: true }),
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
  /** token: optional bearer token in secretId. oauth: secretId holds the encrypted OAuth state (client, tokens). */
  authType: text("auth_type").$type<"token" | "oauth">().notNull().default("token"),
  /** Random state of a sign-in in progress; the OAuth callback finds the connector by it. */
  oauthState: text("oauth_state"),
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
  /**
   * Server technician on this gateway's host: "off" (no host commands), "ask" (read-only commands run, the rest wait
   * for approval) or "auto" (every command runs except destructive ones, which still wait for approval).
   */
  technicianMode: text("technician_mode").$type<"off" | "ask" | "auto">().notNull().default("ask"),
    /** The technician's own notebook for this server (layout, how to deploy, fixes that worked), in every run. */
    technicianNotes: text("technician_notes").notNull().default(""),
  /**
   * An invited member's access to the owner's own server (the deployment gateway): projects only, with resource
   * limits. Never host commands, the technician, the server terminal or updates.
   */
  shared: boolean("shared").notNull().default(false),
  createdAt: createdAt(),
});

/** Invite links the owner creates; the code is stored hashed and works once. */
export const invites = pgTable("invites", {
  id: id(),
  codeHash: text("code_hash").notNull().unique(),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  note: text("note"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/**
 * Any HTTP API the user gives the assistant (Hostinger, Scalemax, Stripe, an in-house API...): base URL, how to send
 * the key, and its documentation so the model knows the endpoints. The key is injected server-side, never shown.
 */
export const apiConnections = pgTable("api_connections", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  baseUrl: text("base_url").notNull(),
  /** bearer: Authorization: Bearer KEY; header: <authName>: <prefix>KEY; query: ?<authName>=KEY; basic: user:pass; none. */
  authType: text("auth_type").$type<"bearer" | "header" | "query" | "basic" | "none">().notNull().default("bearer"),
  authName: text("auth_name"),
  authPrefix: text("auth_prefix"),
  secretId: uuid("secret_id").references(() => secrets.id, { onDelete: "set null" }),
  description: text("description").notNull().default(""),
  docsUrl: text("docs_url"),
  /** Documentation text (fetched from docsUrl or pasted): Markdown, OpenAPI JSON/YAML or plain text. */
  docs: text("docs").notNull().default(""),
  docsFetchedAt: timestamp("docs_fetched_at", { withTimezone: true }),
  enabled: boolean("enabled").notNull().default(true),
  /** Run GET/HEAD requests without asking. Anything that changes data always needs approval. */
  autoApproveReads: boolean("auto_approve_reads").notNull().default(true),
  createdAt: createdAt(),
});

/**
 * Named secrets the user saves (keys and passwords pasted in a chat, or entered in a secure form the assistant asks
 * for). Project commands get them as environment variables; the model only ever sees the names.
 */
export const userSecrets = pgTable(
  "user_secrets",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Environment-variable name, e.g. GITHUB_TOKEN. */
    name: text("name").notNull(),
    note: text("note").notNull().default(""),
    secretId: uuid("secret_id")
      .notNull()
      .references(() => secrets.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("user_secrets_name_idx").on(t.userId, t.name)],
);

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
    /** "Work on its own": file edits and non-destructive commands in the environment run without asking. */
    autoApprove: boolean("auto_approve").notNull().default(false),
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
    /** A model of that provider picked for this chat; null means the provider's default model. */
    model: text("model"),
    /** How hard the model thinks in this chat (low … max); null means the provider's own setting. */
    effort: text("effort"),
    /** "technician": a chat about a server (gatewayId) with host command tools; "chat": everything else. */
    kind: text("kind").$type<"chat" | "technician">().notNull().default("chat"),
    gatewayId: uuid("gateway_id").references(() => gateways.id, { onDelete: "set null" }),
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

/** Messages the user sent while the chat was busy; each one starts the next run, oldest first. */
export const queuedMessages = pgTable(
  "queued_messages",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    images: jsonb("images").$type<Array<{ mediaType: string; data: string }>>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index("queued_messages_thread_idx").on(t.threadId, t.createdAt)],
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
    /** Null for commands run on a server by the technician. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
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

/** Images and videos the assistant made in chats (generate_image / generate_video), served by /api/media/:id. */
export const media = pgTable(
  "media",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id").references(() => threads.id, { onDelete: "set null" }),
    kind: text("kind").$type<"image" | "video">().notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    bytes: bytea("bytes").notNull(),
    model: text("model").notNull(),
    prompt: text("prompt").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("media_user_idx").on(t.userId, t.createdAt)],
);

/** Things the assistant remembers about a user across all chats (the remember / forget tools, Settings → Memory). */
export const memories = pgTable(
  "memories",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("memories_user_idx").on(t.userId, t.createdAt)],
);
