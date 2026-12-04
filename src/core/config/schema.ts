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
  glob: PermissionValue.optional(),
  grep: PermissionValue.optional(),
  skill: PermissionValue.optional(),
  webfetch: PermissionValue.optional(),
  websearch: PermissionValue.optional(),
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
  package: z.string().optional(),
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
  package: z.string().optional(),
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

export const SessionConfigSchema = z.looseObject({
  sidebar: z.enum(["auto", "hide"]).optional(),
  sidebar_width: z.number().int().min(24).max(72).optional(),
  scrollbar: z.boolean().optional(),
  submit_scroll: z.enum(["bottom", "keep"]).optional(),
  thinking: z.enum(["show", "hide"]).optional(),
  grouping: z.enum(["auto", "none"]).optional(),
  verbosity: z.enum(["low", "medium", "high"]).optional(),
  tool_output: z.enum(["compact", "full"]).optional(),
  image_preview: z.boolean().optional(),
  tps: z.boolean().optional(),
  markdown: z.enum(["source", "rendered"]).optional(),
  new_location: z.enum(["launch", "inherit"]).optional(),
  permissions: z.enum(["prompt", "autoaccept"]).optional(),
});
export type SessionUiConfig = z.infer<typeof SessionConfigSchema>;

export const TabsConfigSchema = z.looseObject({
  mode: z.enum(["auto", "on", "off"]).optional(),
  scope: z.enum(["cwd", "global"]).optional(),
  layout: z.enum(["horizontal", "vertical"]).optional(),
  indicators: z.enum(["status", "numbers"]).optional(),
});
export type TabsUiConfig = z.infer<typeof TabsConfigSchema>;

export const DiffsConfigSchema = z.looseObject({
  style: z.enum(["unified", "compact"]).optional(),
  wrap: z.boolean().optional(),
});
export type DiffsUiConfig = z.infer<typeof DiffsConfigSchema>;

export const PromptConfigSchema = z.looseObject({
  editor: z.boolean().optional(),
  paste: z.enum(["compact", "full"]).optional(),
  image_preview: z.boolean().optional(),
});
export type PromptUiConfig = z.infer<typeof PromptConfigSchema>;

export const AttentionConfigSchema = z.looseObject({
  notifications: z.boolean().optional(),
  sound: z.boolean().optional(),
  volume: z.number().min(0).max(1).optional(),
});
export type AttentionUiConfig = z.infer<typeof AttentionConfigSchema>;

export const TerminalConfigSchema = z.looseObject({
  title: z.boolean().optional(),
  copy: z.enum(["manual", "select"]).optional(),
});
export type TerminalUiConfig = z.infer<typeof TerminalConfigSchema>;

export const ScrollConfigSchema = z.looseObject({
  speed: z.number().min(0.25).max(10).optional(),
  acceleration: z.boolean().optional(),
});
export type ScrollUiConfig = z.infer<typeof ScrollConfigSchema>;

export const LeaderConfigSchema = z.looseObject({
  timeout: z.number().int().min(250).max(10000).optional(),
});

export const DebugConfigSchema = z.looseObject({
  devtools: z.boolean().optional(),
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

const KeyStrokeConfigSchema = z.looseObject({
  name: z.string(),
  ctrl: z.boolean().optional(),
  shift: z.boolean().optional(),
  alt: z.boolean().optional(),
  meta: z.boolean().optional(),
  super: z.boolean().optional(),
  hyper: z.boolean().optional(),
});

const KeybindDescriptorSchema = z.looseObject({
  key: z.union([z.string(), KeyStrokeConfigSchema]),
  event: z.enum(["press", "release"]).optional(),
  preventDefault: z.boolean().optional(),
  fallthrough: z.boolean().optional(),
});

export const KeybindValueSchema = z.union([
  z.string(),
  z.literal(false),
  KeyStrokeConfigSchema,
  KeybindDescriptorSchema,
  z.array(z.union([z.string(), KeyStrokeConfigSchema, KeybindDescriptorSchema])),
]);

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
  sandbox: SandboxConfigSchema.optional(),
  websearch: WebSearchConfigSchema.optional(),
  instructions: z.array(z.string()).optional(),
  theme: z.string().optional(),
  keybinds: z.record(z.string(), KeybindValueSchema).optional(),
  tui: TuiConfigSchema.optional(),
  session: SessionConfigSchema.optional(),
  tabs: TabsConfigSchema.optional(),
  diffs: DiffsConfigSchema.optional(),
  prompt: PromptConfigSchema.optional(),
  attention: AttentionConfigSchema.optional(),
  terminal: TerminalConfigSchema.optional(),
  scroll: ScrollConfigSchema.optional(),
  leader: LeaderConfigSchema.optional(),
  debug: DebugConfigSchema.optional(),
  animations: z.boolean().optional(),
  highlights: z.boolean().optional(),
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
