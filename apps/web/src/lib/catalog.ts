/**
 * Built-in catalog of popular model providers and remote MCP servers, shown as one-tap options in Settings.
 * Shared by the browser and the server (no secrets, no server imports).
 * MCP sign-in types were checked against each server: "oauth" servers support open client registration, so
 * RelayDock can sign in to them without a pre-registered app.
 */

export interface LlmService {
  id: string;
  name: string;
  /** Protocol for every model, except "scalemax", which picks it per model. */
  kind: "anthropic" | "openai_compatible";
  /** OpenAI-compatible base URL (…/v1) or, for anthropic, the origin (null = api.anthropic.com). */
  baseUrl: string | null;
  keyPrefixes?: string[];
  keyUrl: string;
  /** Endpoint that proves the key works, for services whose model list is public. */
  verifyPath?: string;
  /** The service answers a bad key and a good one the same way until a real request: say so instead of claiming it works. */
  unverifiable?: boolean;
  /** Used when the service has no model list endpoint. */
  models?: string[];
  blurb: string;
}

export const LLM_SERVICES: LlmService[] = [
  { id: "scalemax", name: "ScaleMax", kind: "anthropic", baseUrl: "https://api.scalemax.pro", keyUrl: "https://dashboard.scalemax.pro", blurb: "One prepaid key for Claude, GPT, Gemini, Grok, DeepSeek, Qwen and more" },
  { id: "anthropic", name: "Anthropic (Claude)", kind: "anthropic", baseUrl: null, keyPrefixes: ["sk-ant-"], keyUrl: "https://console.anthropic.com/settings/keys", blurb: "Claude Opus, Sonnet and Haiku" },
  { id: "openai", name: "OpenAI", kind: "openai_compatible", baseUrl: "https://api.openai.com/v1", keyPrefixes: ["sk-proj-", "sk-svcacct-", "sk-admin-"], keyUrl: "https://platform.openai.com/api-keys", blurb: "GPT models" },
  { id: "gemini", name: "Google Gemini", kind: "openai_compatible", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyPrefixes: ["AIza"], keyUrl: "https://aistudio.google.com/apikey", blurb: "Gemini models (OpenAI-compatible endpoint)" },
  { id: "xai", name: "xAI (Grok)", kind: "openai_compatible", baseUrl: "https://api.x.ai/v1", keyPrefixes: ["xai-"], keyUrl: "https://console.x.ai", blurb: "Grok models" },
  { id: "openrouter", name: "OpenRouter", kind: "openai_compatible", baseUrl: "https://openrouter.ai/api/v1", keyPrefixes: ["sk-or-"], keyUrl: "https://openrouter.ai/keys", verifyPath: "/key", blurb: "Hundreds of models behind one key" },
  { id: "deepseek", name: "DeepSeek", kind: "openai_compatible", baseUrl: "https://api.deepseek.com/v1", keyUrl: "https://platform.deepseek.com/api_keys", blurb: "DeepSeek chat and reasoning models" },
  { id: "mistral", name: "Mistral", kind: "openai_compatible", baseUrl: "https://api.mistral.ai/v1", keyUrl: "https://console.mistral.ai/api-keys", blurb: "Mistral and Codestral" },
  { id: "groq", name: "Groq", kind: "openai_compatible", baseUrl: "https://api.groq.com/openai/v1", keyPrefixes: ["gsk_"], keyUrl: "https://console.groq.com/keys", blurb: "Very fast open models" },
  { id: "together", name: "Together AI", kind: "openai_compatible", baseUrl: "https://api.together.xyz/v1", keyUrl: "https://api.together.ai/settings/api-keys", blurb: "Open models (Llama, Qwen, DeepSeek, …)" },
  { id: "fireworks", name: "Fireworks AI", kind: "openai_compatible", baseUrl: "https://api.fireworks.ai/inference/v1", keyPrefixes: ["fw_"], keyUrl: "https://fireworks.ai/account/api-keys", blurb: "Fast open models" },
  { id: "cerebras", name: "Cerebras", kind: "openai_compatible", baseUrl: "https://api.cerebras.ai/v1", keyPrefixes: ["csk-"], keyUrl: "https://cloud.cerebras.ai", blurb: "Very fast open models" },
  { id: "perplexity", name: "Perplexity", kind: "openai_compatible", baseUrl: "https://api.perplexity.ai", keyPrefixes: ["pplx-"], keyUrl: "https://www.perplexity.ai/account/api/keys", models: ["sonar-pro", "sonar", "sonar-reasoning-pro", "sonar-deep-research"], blurb: "Answers with live web search" },
  { id: "moonshot", name: "Moonshot (Kimi)", kind: "openai_compatible", baseUrl: "https://api.moonshot.ai/v1", keyUrl: "https://platform.moonshot.ai/console/api-keys", blurb: "Kimi models" },
  { id: "qwen", name: "Alibaba Qwen", kind: "openai_compatible", baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", keyUrl: "https://modelstudio.console.alibabacloud.com", blurb: "Qwen models (Model Studio)" },
  { id: "zai", name: "Z.ai (GLM)", kind: "openai_compatible", baseUrl: "https://api.z.ai/api/paas/v4", keyUrl: "https://z.ai/manage-apikey/apikey-list", blurb: "GLM models" },
  { id: "minimax", name: "MiniMax", kind: "openai_compatible", baseUrl: "https://api.minimax.io/v1", keyUrl: "https://platform.minimax.io", blurb: "MiniMax models" },
  { id: "cohere", name: "Cohere", kind: "openai_compatible", baseUrl: "https://api.cohere.ai/compatibility/v1", keyUrl: "https://dashboard.cohere.com/api-keys", blurb: "Command models" },
  { id: "nvidia", name: "NVIDIA NIM", kind: "openai_compatible", baseUrl: "https://integrate.api.nvidia.com/v1", keyPrefixes: ["nvapi-"], keyUrl: "https://build.nvidia.com", unverifiable: true, blurb: "Hosted open models" },
  { id: "huggingface", name: "Hugging Face", kind: "openai_compatible", baseUrl: "https://router.huggingface.co/v1", keyPrefixes: ["hf_"], keyUrl: "https://huggingface.co/settings/tokens", blurb: "Inference Providers router" },
  { id: "sambanova", name: "SambaNova", kind: "openai_compatible", baseUrl: "https://api.sambanova.ai/v1", keyUrl: "https://cloud.sambanova.ai/apis", unverifiable: true, blurb: "Fast open models" },
];

export interface McpServer {
  id: string;
  name: string;
  url: string;
  auth: "none" | "oauth" | "token";
  category: "Code & dev" | "Docs & search" | "Work & notes" | "Cloud & data" | "Business" | "Markets & trading" | "Design";
  blurb: string;
  /** For auth "token": what to paste and where to get it. */
  tokenHelp?: string;
  tokenOptional?: boolean;
}

export const MCP_SERVERS: McpServer[] = [
  // Code & dev
  { id: "github", name: "GitHub", url: "https://api.githubcopilot.com/mcp/", auth: "token", category: "Code & dev", blurb: "Repos, issues, pull requests, Actions", tokenHelp: "A GitHub personal access token (github.com/settings/tokens)" },
  { id: "gitlab", name: "GitLab", url: "https://gitlab.com/api/v4/mcp", auth: "oauth", category: "Code & dev", blurb: "Projects, issues, merge requests" },
  { id: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", auth: "oauth", category: "Code & dev", blurb: "Errors, issues and releases" },
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", auth: "oauth", category: "Code & dev", blurb: "Issues, projects, cycles" },
  { id: "vercel", name: "Vercel", url: "https://mcp.vercel.com", auth: "oauth", category: "Code & dev", blurb: "Deployments, projects, logs" },
  { id: "netlify", name: "Netlify", url: "https://mcp.netlify.com/mcp", auth: "oauth", category: "Code & dev", blurb: "Sites, deploys, forms" },
  { id: "railway", name: "Railway", url: "https://mcp.railway.com/mcp", auth: "oauth", category: "Code & dev", blurb: "Services, deploys, variables" },
  { id: "render", name: "Render", url: "https://mcp.render.com/mcp", auth: "token", category: "Code & dev", blurb: "Services, deploys, logs, databases", tokenHelp: "A Render API key (dashboard → Account settings → API keys)" },
  { id: "buildkite", name: "Buildkite", url: "https://mcp.buildkite.com/mcp", auth: "oauth", category: "Code & dev", blurb: "Pipelines and builds" },
  { id: "semgrep", name: "Semgrep", url: "https://mcp.semgrep.ai/mcp", auth: "oauth", category: "Code & dev", blurb: "Security scanning" },
  { id: "jam", name: "Jam", url: "https://mcp.jam.dev/mcp", auth: "oauth", category: "Code & dev", blurb: "Bug reports with console and network logs" },
  { id: "posthog", name: "PostHog", url: "https://mcp.posthog.com/mcp", auth: "oauth", category: "Code & dev", blurb: "Product analytics, feature flags" },
  { id: "grafana", name: "Grafana Cloud", url: "https://mcp.grafana.com/mcp", auth: "oauth", category: "Code & dev", blurb: "Dashboards, metrics, logs" },
  { id: "honeycomb", name: "Honeycomb", url: "https://mcp.honeycomb.io/mcp", auth: "oauth", category: "Code & dev", blurb: "Observability queries" },
  // Docs & search
  { id: "context7", name: "Context7", url: "https://mcp.context7.com/mcp", auth: "none", category: "Docs & search", blurb: "Up-to-date docs for any library" },
  { id: "deepwiki", name: "DeepWiki", url: "https://mcp.deepwiki.com/mcp", auth: "none", category: "Docs & search", blurb: "Ask questions about any public GitHub repo" },
  { id: "mslearn", name: "Microsoft Learn", url: "https://learn.microsoft.com/api/mcp", auth: "none", category: "Docs & search", blurb: "Microsoft and Azure docs" },
  { id: "awsdocs", name: "AWS Knowledge", url: "https://knowledge-mcp.global.api.aws", auth: "none", category: "Docs & search", blurb: "AWS docs and guidance" },
  { id: "cfdocs", name: "Cloudflare Docs", url: "https://docs.mcp.cloudflare.com/mcp", auth: "none", category: "Docs & search", blurb: "Cloudflare documentation" },
  { id: "exa", name: "Exa", url: "https://mcp.exa.ai/mcp", auth: "none", category: "Docs & search", blurb: "Web and code search" },
  { id: "tavily", name: "Tavily", url: "https://mcp.tavily.com/mcp/", auth: "oauth", category: "Docs & search", blurb: "Web search and extraction" },
  { id: "huggingface", name: "Hugging Face", url: "https://huggingface.co/mcp", auth: "token", tokenOptional: true, category: "Docs & search", blurb: "Models, datasets, Spaces, papers", tokenHelp: "Optional: a Hugging Face token (huggingface.co/settings/tokens) for your own Spaces and higher limits" },
  { id: "apify", name: "Apify", url: "https://mcp.apify.com", auth: "oauth", category: "Docs & search", blurb: "Web scrapers and automation actors" },
  // Work & notes
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", auth: "oauth", category: "Work & notes", blurb: "Pages and databases" },
  { id: "atlassian", name: "Atlassian (Jira, Confluence)", url: "https://mcp.atlassian.com/v1/mcp", auth: "oauth", category: "Work & notes", blurb: "Jira issues and Confluence pages" },
  { id: "clickup", name: "ClickUp", url: "https://mcp.clickup.com/mcp", auth: "oauth", category: "Work & notes", blurb: "Tasks, docs, spaces" },
  { id: "monday", name: "monday.com", url: "https://mcp.monday.com/mcp", auth: "oauth", category: "Work & notes", blurb: "Boards and items" },
  { id: "airtable", name: "Airtable", url: "https://mcp.airtable.com/mcp", auth: "oauth", category: "Work & notes", blurb: "Bases, tables, records" },
  { id: "miro", name: "Miro", url: "https://mcp.miro.com/", auth: "oauth", category: "Work & notes", blurb: "Boards and diagrams" },
  { id: "granola", name: "Granola", url: "https://mcp.granola.ai/mcp", auth: "oauth", category: "Work & notes", blurb: "Meeting notes" },
  { id: "dropbox", name: "Dropbox", url: "https://mcp.dropbox.com/mcp", auth: "oauth", category: "Work & notes", blurb: "Files and folders" },
  { id: "zapier", name: "Zapier", url: "https://mcp.zapier.com/api/mcp/mcp", auth: "oauth", category: "Work & notes", blurb: "Actions in 8,000+ apps" },
  { id: "intercom", name: "Intercom", url: "https://mcp.intercom.com/mcp", auth: "oauth", category: "Work & notes", blurb: "Conversations and contacts" },
  // Cloud & data
  { id: "supabase", name: "Supabase", url: "https://mcp.supabase.com/mcp", auth: "oauth", category: "Cloud & data", blurb: "Databases, SQL, edge functions" },
  { id: "neon", name: "Neon", url: "https://mcp.neon.tech/mcp", auth: "oauth", category: "Cloud & data", blurb: "Serverless Postgres" },
  { id: "prisma", name: "Prisma Postgres", url: "https://mcp.prisma.io/mcp", auth: "oauth", category: "Cloud & data", blurb: "Databases and migrations" },
  { id: "cfbindings", name: "Cloudflare Workers", url: "https://bindings.mcp.cloudflare.com/mcp", auth: "oauth", category: "Cloud & data", blurb: "Workers, KV, R2, D1" },
  { id: "cfobs", name: "Cloudflare Observability", url: "https://observability.mcp.cloudflare.com/mcp", auth: "oauth", category: "Cloud & data", blurb: "Worker logs and analytics" },
  // Business
  { id: "stripe", name: "Stripe", url: "https://mcp.stripe.com", auth: "oauth", category: "Business", blurb: "Customers, payments, invoices" },
  { id: "paypal", name: "PayPal", url: "https://mcp.paypal.com/mcp", auth: "oauth", category: "Business", blurb: "Invoices, orders, disputes" },
  { id: "square", name: "Square", url: "https://mcp.squareup.com/sse", auth: "oauth", category: "Business", blurb: "Payments, catalog, orders" },
  { id: "plaid", name: "Plaid", url: "https://mcp.plaid.com/mcp", auth: "oauth", category: "Business", blurb: "Plaid integration insights" },
  // Design
  { id: "nse-live", name: "NSE India: live market", url: "https://mcp.nseindia.in/cmmkt/mcp", auth: "none", category: "Markets & trading", blurb: "Official NSE: live quotes, indices, gainers and losers, market wrap" },
  { id: "nse-history", name: "NSE India: history (Bhavcopy)", url: "https://mcp.nseindia.in/bhavcopy/cm/mcp", auth: "none", category: "Markets & trading", blurb: "Official NSE: 5 years of daily prices, breadth, movers, index valuation" },

  { id: "figma", name: "Figma", url: "https://mcp.figma.com/mcp", auth: "oauth", category: "Design", blurb: "Designs, components, variables" },
  { id: "canva", name: "Canva", url: "https://mcp.canva.com/mcp", auth: "oauth", category: "Design", blurb: "Designs and brand assets" },
  { id: "webflow", name: "Webflow", url: "https://mcp.webflow.com/mcp", auth: "oauth", category: "Design", blurb: "Sites, CMS, pages" },
  { id: "wix", name: "Wix", url: "https://mcp.wix.com/mcp", auth: "oauth", category: "Design", blurb: "Sites, stores, bookings" },
];

export const MCP_CATEGORIES = ["Code & dev", "Docs & search", "Work & notes", "Cloud & data", "Business", "Markets & trading", "Design"] as const;

export function llmServiceForKey(key: string): LlmService | undefined {
  return LLM_SERVICES.find((s) => s.keyPrefixes?.some((p) => key.startsWith(p)));
}
