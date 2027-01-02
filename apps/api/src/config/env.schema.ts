import { z } from "zod";

// Reusable helper for boolean env vars. Avoid z.coerce.boolean() — it calls
// Boolean(input), and Boolean("false") === true (every non-empty string is
// truthy). This helper accepts either a native boolean (for in-process use)
// or the exact strings "true"/"false" from process.env; anything else
// (typos, "TRUE", "yes", "1", "") throws a ZodError at startup so a
// misconfigured deployment fails loudly instead of silently flipping.
const envBoolean = z
  .union([z.boolean(), z.enum(["true", "false"])], {
    errorMap: () => ({ message: 'must be true, false, "true", or "false"' }),
  })
  .transform((v) => (typeof v === "boolean" ? v : v === "true"));

// Schema is uniformly required across all envs since #223. Test isolation
// lives at the loading layer (apps/api/.env.test, loaded by AppConfigModule
// when NODE_ENV=test) — matches NestJS sample / Spring Boot profile / Rails
// environments convention. Truly optional fields (BENCHMARK_PROCESSOR,
// KUBECONFIG, MCP_*, APP_BASE_URL, prometheus fetcher knobs) stay .optional().
export const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info"),

  // CORS in non-production — comma-separated origin list
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((s) =>
      s
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean),
    ),

  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().positive().default(7),
  // 32-byte base64-encoded AES-256 key used to encrypt user-supplied API
  // keys at rest. Decrypted on-demand when assembling per-run Secrets
  // (k8s-job-manifest.ts) and when an adapter needs the cleartext key.
  CONNECTION_API_KEY_ENCRYPTION_KEY: z.string().refine(
    (v) => {
      // Reject obviously non-base64 input. Buffer.from is permissive (it
      // silently drops invalid chars) so we lint with a regex first.
      if (!/^[A-Za-z0-9+/=]+$/.test(v)) return false;
      return Buffer.from(v, "base64").length === 32;
    },
    { message: "must be a base64 string that decodes to exactly 32 bytes" },
  ),
  DISABLE_FIRST_USER_ADMIN: envBoolean.default(false),

  // Optional web-app base URL used in outbound notification templates
  // (e.g. the "查看详情" link in dingtalk alert markdown). Leave unset in
  // dev to suppress the link entirely — message body still renders, it
  // just doesn't carry a clickable detail link. In prod, set to the
  // public origin, e.g. https://modeldoctor.example.com.
  APP_BASE_URL: z.string().url().optional(),

  // --- Prometheus fetcher hardening (issue #200) ---
  // Defense-in-depth knobs for the PrometheusFetcherService outbound
  // HTTP. All three are opt-in: the default behaviour preserves the
  // pre-#200 fetch semantics so existing LAN-only deploys aren't broken
  // by an upgrade. See prometheus-fetcher.guard.ts for the policy
  // precedence.
  //
  // When non-empty (comma-separated hostnames), this list IS the policy:
  // anything outside it is rejected and the private-IP check is
  // bypassed (the operator made an explicit choice). Empty / unset
  // means "no allow-list, fall through to PROMETHEUS_FETCH_BLOCK_PRIVATE".
  PROMETHEUS_FETCH_ALLOW_HOSTS: z.string().optional(),
  // When true, reject any URL whose host resolves to a private /
  // loopback / link-local IP. Default false because ModelDoctor
  // typically runs Prometheus on an internal LAN.
  PROMETHEUS_FETCH_BLOCK_PRIVATE: envBoolean.default(false),
  // Upper bound on a single Prometheus response body in bytes. The
  // query_range endpoint streams JSON, so we cap cumulative bytes
  // before parsing to avoid a malicious / misconfigured datasource
  // OOMing the api worker. Default 5 MiB — a 15-minute window at 15s
  // step with 5 series fits in tens of KB, so this is generous.
  PROMETHEUS_FETCH_MAX_BODY_BYTES: z.coerce.number().int().positive().default(5_242_880),

  // --- Alertmanager webhook receiver (P0 closed loop) ---
  // Shared secret for Alertmanager → ModelDoctor webhook. Verified per
  // request via HMAC-SHA256 in the X-ModelDoctor-Signature header.
  // 32-byte minimum — same minimum we historically used for HMAC secrets.
  ALERTMANAGER_WEBHOOK_SECRET: z.string().min(32),

  // --- MCP server (V1) ---
  // Both must be set together to enable /mcp. When either is unset the
  // MCP route returns 503 ("not configured"). See apps/api/.env.example
  // and apps/api/src/modules/mcp/README.md for bootstrap instructions.
  MCP_BEARER_TOKEN: z.string().min(32).optional(),
  // User ids are Prisma cuid()s, not UUIDs — just require a non-empty
  // string and let the first tool call surface a 404 if it doesn't match.
  MCP_USER_ID: z.string().min(1).optional(),
  // Gate the execute-class MCP tools (run_quality_gate). They
  // use a dry-run + confirm-token handshake but still let an agent spend GPU;
  // set false for a read-only MCP deployment.
  MCP_ALLOW_EXECUTE: envBoolean.default(true),
});

export type Env = z.infer<typeof EnvSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = EnvSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return result.data;
}
