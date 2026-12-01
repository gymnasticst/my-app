import { z } from "zod";

export const EffectSchema = z.enum(["allow", "ask", "deny"]);
export type Effect = z.infer<typeof EffectSchema>;

const PermissionValue = z.union([EffectSchema, z.record(z.string(), EffectSchema)]);
export type PermissionValue = z.infer<typeof PermissionValue>;

export const PermissionSchema = z.looseObject({
  edit: PermissionValue.optional(),
  write: PermissionValue.optional(),
  bash: PermissionValue.optional(),
  read: PermissionValue.optional(),
  webfetch: PermissionValue.optional(),\n  websearch: PermissionValue.optional(),
  external_directory: PermissionValue.optional(),
  mcp: PermissionValue.optional(),
  task: PermissionValue.optional(),
});
export type PermissionConfig = z.infer<typeof PermissionSchema>;

export const ModelConfigSchema = z.looseObject({
  name: z.string().optional(),
  attachment: z.boolean().optional(),
  reasoning: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().positive().optional(),
  toolCall: z.boolean().optional(),
  limit: z
    .looseObject({
      context: z.number().int().positive().optional(),
      output: z.number().int().positive().optional(),
    })
    .optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});
export type ModelConfig = z.infer<typeof ModelConfigSchema>;

export const ProviderConfigSchema = z.looseObject({
  name: z.string().optional(),
  api: z.enum(["openai", "anthropic"]).optional(),
  options: z
    .looseObject({
      baseURL: z.string().optional(),
      apiKey: z.string().optional(),
      headers: z.record(z.string(), z.string()).optional(),
      timeout: z.number().int().positive().optional(),
      maxRetries: z.number().int().min(0).max(10).optional(),
    })
    .optional(),
  env: z.array(z.string()).optional(),
  models: z.record(z.string(), ModelConfigSchema).optional(),
});
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

export const AgentConfigSchema = z.looseObject({
  description: z.string().optional(),
  mode: z.enum(["primary", "subagent", "all"]).optional(),
  model: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  prompt: z.string().optional(),
  tools: z.record(z.string(), z.boolean()).optional(),
  permission: PermissionSchema.optional(),
  maxSteps: z.number().int().positive().max(1000).optional(),
  disable: z.boolean().optional(),
  hidden: z.boolean().optional(),
});
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export const McpServerSchema = z.looseObject({
  type: z.enum(["local", "remote"]).default("local"),
  command: z.array(z.string()).optional(),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  environment: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().default(true),
  timeout: z.number().int().positive().optional(),
});
export type McpServerConfig = z.infer<typeof McpServerSchema>;

export const LspServerSchema = z.looseObject({
  command: z.array(z.string()).min(1),
  extensions: z.array(z.string()).optional(),
  root: z.string().optional(),
  initOptions: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().default(true),
  timeout: z.number().int().positive().max(120_000).optional(),
});
export type LspServerConfig = z.infer<typeof LspServerSchema>;

export const PricingSchema = z.looseObject({
  input: z.number().min(0),
  output: z.number().min(0),
  cacheRead: z.number().min(0).optional(),
  cacheWrite: z.number().min(0).optional(),
});
export type ModelPriceConfig = z.infer<typeof PricingSchema>;

export const TuiConfigSchema = z.looseObject({
  theme: z.string().optional(),
  mouse: z.boolean().optional(),
  diffStyle: z.enum(["inline", "none"]).optional(),
  showReasoning: z.boolean().optional(),
  scrollStep: z.number().int().positive().max(200).optional(),
});

export const WebSearchConfigSchema = z.looseObject({
  provider: z.literal("brave").optional(),
  apiKey: z.string().optional(),
  baseURL: z.string().url().optional(),
  country: z.string().regex(/^(?:[A-Za-z]{2}|ALL)$/).optional(),
  searchLang: z.string().min(2).max(8).optional(),
  uiLang: z.string().min(2).max(12).optional(),
  safeSearch: z.enum(["off", "moderate", "strict"]).optional(),
});
export type WebSearchConfig = z.infer<typeof WebSearchConfigSchema>;

export const SandboxConfigSchema = z.looseObject({
  enabled: z.boolean().optional(),
  network: z.boolean().optional(),
});
export type SandboxConfig = z.infer<typeof SandboxConfigSchema>;

export const ConfigSchema = z.looseObject({
  $schema: z.string().optional(),
  model: z.string().optional(),
  small_model: z.string().optional(),
  default_agent: z.string().optional(),
  provider: z.record(z.string(), ProviderConfigSchema).optional(),
  agent: z.record(z.string(), AgentConfigSchema).optional(),
  permission: PermissionSchema.optional(),
  mcp: z.record(z.string(), McpServerSchema).optional(),
  lsp: z.record(z.string(), LspServerSchema).optional(),
  pricing: z.record(z.string(), PricingSchema).optional(),
  sandbox: SandboxConfigSchema.optional(),\n  websearch: WebSearchConfigSchema.optional(),
  instructions: z.array(z.string()).optional(),
  theme: z.string().optional(),
  keybinds: z.record(z.string(), z.string()).optional(),
  tui: TuiConfigSchema.optional(),
  autoupdate: z.enum(["notify", "auto", "disable"]).optional(),
  username: z.string().optional(),
  shell: z.string().optional(),
  log_level: z.enum(["debug", "info", "warn", "error", "silent"]).optional(),
  disabled_providers: z.array(z.string()).optional(),
  enabled_providers: z.array(z.string()).optional(),
  experimental: z.record(z.string(), z.unknown()).optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

export function formatConfigIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `- ${issue.path.length ? issue.path.join(".") : "<root>"}: ${issue.message}`)
    .join("\n");
}

export const DEFAULT_AGENT = "build";

export const DANGEROUS_BASH: { pattern: string; effect: Effect }[] = [
  { pattern: "*rm -rf*", effect: "ask" },
  { pattern: "*rm -fr*", effect: "ask" },
  { pattern: "*git push*", effect: "ask" },
  { pattern: "*git reset --hard*", effect: "ask" },
  { pattern: "*git clean -fd*", effect: "ask" },
  { pattern: "sudo *", effect: "ask" },
  { pattern: "*mkfs*", effect: "ask" },
  { pattern: "*shutdown*", effect: "ask" },
  { pattern: "*dd if=*", effect: "ask" },
  { pattern: "chmod 777 *", effect: "ask" },
  { pattern: "*curl * | *sh*", effect: "ask" },
];
