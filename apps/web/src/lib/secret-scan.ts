/**
 * Spots API keys, tokens and passwords pasted into a chat message, so they can be saved as encrypted secrets instead of
 * being sent to the model. Used by the message box (to warn before sending) and by the server (which saves and
 * replaces them). Pure: no I/O, safe on the client and the server.
 */

export interface FoundSecret {
  /** The secret itself, exactly as it appears in the text. */
  value: string;
  /** A suggested environment-variable name, e.g. GITHUB_TOKEN. */
  name: string;
  /** What it looks like, for the user, e.g. "GitHub token". */
  service: string;
}

interface Pattern {
  re: RegExp;
  name: string;
  service: string;
}

/** Well-known key formats. The whole match is the secret. */
const PATTERNS: Pattern[] = [
  { re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, name: "ANTHROPIC_API_KEY", service: "Anthropic API key" },
  { re: /\bsk-or-v1-[A-Za-z0-9]{32,}/g, name: "OPENROUTER_API_KEY", service: "OpenRouter key" },
  { re: /\bsk-proj-[A-Za-z0-9_-]{20,}/g, name: "OPENAI_API_KEY", service: "OpenAI key" },
  { re: /\bsk_live_[A-Za-z0-9]{20,}/g, name: "STRIPE_SECRET_KEY", service: "Stripe secret key" },
  { re: /\brk_live_[A-Za-z0-9]{20,}/g, name: "STRIPE_RESTRICTED_KEY", service: "Stripe restricted key" },
  { re: /\bsk_test_[A-Za-z0-9]{20,}/g, name: "STRIPE_TEST_KEY", service: "Stripe test key" },
  { re: /\bwhsec_[A-Za-z0-9]{20,}/g, name: "STRIPE_WEBHOOK_SECRET", service: "Stripe webhook secret" },
  { re: /\bsk-[A-Za-z0-9_-]{32,}/g, name: "API_KEY", service: "API key (sk-…)" },
  { re: /\bgithub_pat_[A-Za-z0-9_]{40,}/g, name: "GITHUB_TOKEN", service: "GitHub token" },
  { re: /\bgh[pousr]_[A-Za-z0-9]{30,}/g, name: "GITHUB_TOKEN", service: "GitHub token" },
  { re: /\bglpat-[A-Za-z0-9_-]{20,}/g, name: "GITLAB_TOKEN", service: "GitLab token" },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, name: "AWS_ACCESS_KEY_ID", service: "AWS access key id" },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/g, name: "GOOGLE_API_KEY", service: "Google API key" },
  { re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, name: "SLACK_TOKEN", service: "Slack token" },
  { re: /\bhf_[A-Za-z0-9]{30,}/g, name: "HF_TOKEN", service: "Hugging Face token" },
  { re: /\bxai-[A-Za-z0-9]{40,}/g, name: "XAI_API_KEY", service: "xAI key" },
  { re: /\bgsk_[A-Za-z0-9]{40,}/g, name: "GROQ_API_KEY", service: "Groq key" },
  { re: /\bnpm_[A-Za-z0-9]{36}\b/g, name: "NPM_TOKEN", service: "npm token" },
  { re: /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g, name: "SENDGRID_API_KEY", service: "SendGrid key" },
  { re: /\bdop_v1_[a-f0-9]{64}\b/g, name: "DIGITALOCEAN_TOKEN", service: "DigitalOcean token" },
  { re: /\bvercel_[A-Za-z0-9]{24,}/g, name: "VERCEL_TOKEN", service: "Vercel token" },
  { re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, name: "RESEND_API_KEY", service: "Resend key" },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, name: "JWT_TOKEN", service: "token (JWT)" },
  { re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]+?-----END (?:[A-Z]+ )?PRIVATE KEY-----/g, name: "PRIVATE_KEY", service: "private key" },
];

/** `SOME_API_KEY=value`, `"token": "value"`, `password: value` — the value after a secret-sounding name. */
const ASSIGNMENT =
  /\b((?:[A-Za-z][A-Za-z0-9_.-]{0,60}?)?(?:api[_-]?key|apikey|secret|token|password|passwd|pwd|access[_-]?key|private[_-]?key|auth))["']?\s*[:=]\s*["']?([^\s"'`,;]{8,})/gi;

/** A long random-looking token on its own (no known prefix): at least 32 characters mixing letters and digits. */
const BARE = /(?<![\w/.:@-])[A-Za-z0-9_-]{32,}(?![\w/.@-])/g;

function envName(raw: string) {
  const n = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return /^[A-Z_]/.test(n) ? n.slice(0, 60) : `KEY_${n}`.slice(0, 60);
}

/** Letters and digits both present and few repeats: looks random rather than a word, a path or a hash-like id in prose. */
function looksRandom(s: string) {
  if (!/[a-z]/i.test(s) || !/\d/.test(s)) return false;
  if (/^[a-f0-9]+$/i.test(s) && s.length === 40) return false; // a git commit sha
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return false; // a UUID
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) h -= (n / s.length) * Math.log2(n / s.length);
  return h >= 3.5;
}

/** Inside a URL or a fenced code block's path? Bare tokens there are ids, not keys. */
function inUrl(text: string, index: number) {
  const before = text.slice(Math.max(0, index - 200), index);
  return /https?:\/\/\S*$/.test(before);
}

/** Every secret in `text`, longest first, each value once. Names are made unique (GITHUB_TOKEN, GITHUB_TOKEN_2…). */
export function findSecrets(text: string): FoundSecret[] {
  const found = new Map<string, FoundSecret>();
  const add = (value: string, name: string, service: string) => {
    if (value.length < 8 || found.has(value)) return;
    for (const v of found.keys()) if (v.includes(value)) return;
    found.set(value, { value, name, service });
  };
  for (const p of PATTERNS) for (const m of text.matchAll(p.re)) add(m[0], p.name, p.service);
  for (const m of text.matchAll(ASSIGNMENT)) {
    const value = m[2]!;
    if (/^(true|false|null|undefined|none|example|changeme|your[_-]?\w*|x{4,}|\*+|<[^>]*>|\$\{?\w+\}?)$/i.test(value)) continue;
    if (/^https?:\/\//.test(value)) continue;
    add(value, envName(m[1]!), /pass|pwd/i.test(m[1]!) ? "password" : "secret");
  }
  for (const m of text.matchAll(BARE)) if (!inUrl(text, m.index ?? 0) && looksRandom(m[0])) add(m[0], "API_KEY", "key or token");

  const used = new Map<string, number>();
  return [...found.values()]
    .sort((a, b) => b.value.length - a.value.length)
    .map((s) => {
      const n = (used.get(s.name) ?? 0) + 1;
      used.set(s.name, n);
      return n === 1 ? s : { ...s, name: `${s.name}_${n}` };
    });
}

/** `text` with each secret replaced by its name, e.g. "use ghp_abc…" → "use $GITHUB_TOKEN". */
export function redactSecrets(text: string, secrets: Array<{ value: string; name: string }>) {
  let out = text;
  for (const s of [...secrets].sort((a, b) => b.value.length - a.value.length)) out = out.split(s.value).join(`$${s.name}`);
  return out;
}

/** A URL in the text, if any: with a key, the message is probably "here's an API, use it". */
export function firstUrl(text: string) {
  return /https?:\/\/[^\s<>"'`)]+/.exec(text)?.[0] ?? null;
}

export const SECRET_NAME_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
