import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "../config/schema.js";
import { loadConfig, type LoadedConfig } from "../config/loader.js";
import { SessionStore } from "../session/db.js";
import { SnapshotStore, type Snapshot } from "../session/snapshots.js";
import type { FilePart, Part, Session, SessionAgentAttachment, SessionFileAttachment, SessionInboxItem, SessionMessage, SessionSkillAttachment, TextPart, ToolPart, TodoItem } from "../session/model.js";
import { ProviderRegistry, type ResolvedModel } from "../providers/registry.js";
import type { ProviderCoreModel } from "../providers/provider-core-runtime.js";
import { getStoredCredential, removeCredential } from "../auth/store.js";
import { createProviderCoreRuntime, type ProviderCoreRuntime } from "../providers/provider-core-runtime.js";
import type { ProviderEvent, ProviderToolCall, StreamRequest } from "../providers/types.js";
import { ToolRegistry, type Tool, type ToolContext, type ToolResult } from "../tools/types.js";
import { createBuiltinTools } from "../tools/index.js";
import { PermissionEngine, type AskHandler } from "../permission/engine.js";
import { McpManager } from "../mcp/manager.js";
import { PluginHost } from "../plugin/host.js";
import { loadAgents, resolveAgent, type AgentDefinition } from "./agents.js";
import { buildSystemPrompt, contextBudget, estimateMessagesTokens, toProviderMessages, toolDefinitions, trimToBudget } from "./prompt.js";
import {
  projectContext,
  extractFileMentions,
  selectFileLines,
  type FileLineRange,
} from "../context/instructions.js";
import { newId } from "../../util/ids.js";
import { AbortedError, CodeAgentError, errorMessage, isCodeAgentError } from "../../util/errors.js";
import { loadCommands, loadSkills, skillsPrompt, type CommandDefinition, type SkillDefinition } from "../commands/loader.js";
import { LspManager } from "../lsp/manager.js";
import { detectImageMediaType, loadImage, isImagePath, MAX_IMAGE_BYTES } from "../attachments.js";
import { createSkillTool } from "../tools/skill.js";
import { createDiagnosticsTool } from "../tools/diagnostics.js";
import { createLogger } from "../../util/log.js";
import { truncateMiddle } from "../../util/text.js";
import { isAbortError } from "../../util/process.js";
import { isWithinDirectory, resolveInDirectory } from "../tools/path-utils.js";
import { EventBus } from "../events/bus.js";

const log = createLogger("agent");

const MODIFYING_TOOLS = new Set(["write", "edit", "multiedit", "apply_patch", "patch"]);

function providerFailureMessage(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 8; depth++) {
    if (current instanceof Error) {
      if (current.cause !== undefined) {
        current = current.cause;
        continue;
      }
      return current.message || current.name;
    }
    if (current && typeof current === "object") {
      const value = current as Record<string, unknown>;
      if (Array.isArray(value.reasons)) {
        const reason = value.reasons.find((item) =>
          typeof item === "object" && item !== null && (item as Record<string, unknown>)._tag === "Fail",
        ) ?? value.reasons[0];
        if (reason && typeof reason === "object") {
          const failure = reason as Record<string, unknown>;
          current = failure.error ?? failure.defect ?? failure.cause ?? reason;
          continue;
        }
      }
      if ("error" in value) { current = value.error; continue; }
      if ("defect" in value) { current = value.defect; continue; }
      if ("cause" in value) { current = value.cause; continue; }
      if (typeof value.message === "string") return value.message;
      if (value.reason && typeof value.reason === "object" &&
        typeof (value.reason as Record<string, unknown>).message === "string") {
        return (value.reason as Record<string, unknown>).message as string;
      }
      const serialized = JSON.stringify(value, (key, item) =>
        /(api[-_]?key|authorization|token|secret|password|cookie)/i.test(key) ? "[redacted]" : item,
      );
      if (serialized) return serialized;
    }
    return String(current);
  }
  return "Provider Core request failed";
}

export type AgentEvent =
  | { type: "session.created"; sessionId: string; session: Session }
  | { type: "session.updated"; sessionId: string; session: Session }
  | { type: "message.started"; sessionId: string; message: SessionMessage }
  | { type: "text.delta"; sessionId: string; messageId: string; partIndex: number; delta: string }
  | { type: "reasoning.delta"; sessionId: string; messageId: string; partIndex: number; delta: string }
  | { type: "tool.started"; sessionId: string; messageId: string; partIndex: number; part: ToolPart }
  | { type: "tool.updated"; sessionId: string; messageId: string; partIndex: number; part: ToolPart }
  | { type: "tool.output"; sessionId: string; messageId: string; partIndex: number; delta: string }
  | { type: "todo.updated"; sessionId: string; todo: TodoItem[] }
  | { type: "message.completed"; sessionId: string; message: SessionMessage }
  | { type: "error"; sessionId: string; error: string; code?: string }
  | { type: "idle"; sessionId: string };

export type PromptFileAttachment = SessionFileAttachment;
export type PromptAgentAttachment = SessionAgentAttachment;
export type PromptSkillAttachment = SessionSkillAttachment;

const MAX_PROMPT_ATTACHMENT_BYTES = 20 * 1024 * 1024;

function decodePromptDataURL(uri: string): { bytes: Buffer; mediaType: string } {
  const comma = uri.indexOf(",");
  if (comma < 0) throw new CodeAgentError("USAGE", "Invalid data URL attachment");
  const metadata = uri.slice(5, comma);
  const mediaType = metadata.split(";")[0] || "text/plain";
  const payload = uri.slice(comma + 1);
  if (metadata.split(";").some((part) => part.toLowerCase() === "base64")) {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
      throw new CodeAgentError("USAGE", "Invalid base64 attachment");
    }
    const bytes = Buffer.from(normalized, "base64");
    if (bytes.toString("base64").replace(/=+$/, "") !== normalized.replace(/=+$/, "")) {
      throw new CodeAgentError("USAGE", "Invalid base64 attachment");
    }
    return { bytes, mediaType };
  }
  try {
    return { bytes: Buffer.from(decodeURIComponent(payload)), mediaType };
  } catch {
    throw new CodeAgentError("USAGE", "Invalid percent-encoded data URL attachment");
  }
}

function positiveLine(value: string | null): number | undefined {
  if (value === null) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function promptFileParts(files: PromptFileAttachment[], directory: string): Part[] {
  const parts: Part[] = [];
  for (const file of files) {
    if (!file || typeof file.uri !== "string") throw new CodeAgentError("USAGE", "File attachment uri is required");
    let bytes: Buffer;
    let mediaType = "text/plain";
    let label = file.name ?? file.uri;
    let lineRange: FilePart["lineRange"];
    if (file.uri.startsWith("data:")) {
      const decoded = decodePromptDataURL(file.uri);
      bytes = decoded.bytes;
      mediaType = decoded.mediaType;
      label = file.name ?? "inline attachment";
    } else {
      let url: URL;
      try {
        url = new URL(file.uri);
      } catch {
        throw new CodeAgentError("USAGE", `Invalid attachment URI: ${label}`);
      }
      if (url.protocol !== "file:") {
        throw new CodeAgentError("USAGE", `Unsupported attachment URI: ${label}`);
      }
      const start = positiveLine(url.searchParams.get("start"));
      const end = positiveLine(url.searchParams.get("end"));
      url.search = "";
      url.hash = "";
      let absolute: string;
      try {
        absolute = resolve(fileURLToPath(url));
      } catch {
        throw new CodeAgentError("USAGE", `Invalid file attachment URI: ${label}`);
      }
      if (!isWithinDirectory(directory, absolute)) {
        throw new CodeAgentError("PERMISSION", `Attachment resolves outside the project: ${label}`);
      }
      if (!existsSync(absolute)) throw new CodeAgentError("USAGE", `Attachment not found: ${label}`);
      const info = statSync(absolute);
      const relativePath = relative(directory, absolute).replace(/\\/g, "/");
      label = file.name ?? relativePath;
      if (info.isDirectory()) {
        const listing = readdirSync(absolute, { withFileTypes: true })
          .filter((entry) => entry.isFile() || entry.isDirectory())
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((entry) => entry.name + (entry.isDirectory() ? "/" : ""))
          .join("\n");
        parts.push({ type: "file", path: label, content: listing });
        continue;
      }
      if (!info.isFile()) throw new CodeAgentError("USAGE", `Attachment is not a file: ${label}`);
      if (info.size > MAX_PROMPT_ATTACHMENT_BYTES) throw new CodeAgentError("USAGE", `Attachment exceeds 20 MB: ${label}`);
      bytes = readFileSync(absolute);
      const imageType = detectImageMediaType(bytes);
      if (imageType) mediaType = imageType;
      if (start !== undefined || end !== undefined) {
        const lines = bytes.toString("utf8").split("\n");
        const from = Math.max(0, (start ?? 1) - 1);
        const to = Math.min(lines.length, end ?? lines.length);
        lineRange = { startLine: from + 1, endLine: Math.max(from + 1, to), totalLines: lines.length };
        bytes = Buffer.from(lines.slice(from, to).join("\n"));
      }
    }
    if (bytes.byteLength > MAX_PROMPT_ATTACHMENT_BYTES) {
      throw new CodeAgentError("USAGE", `Attachment exceeds 20 MB: ${label}`);
    }
    const imageType = detectImageMediaType(bytes);
    if (imageType || mediaType.startsWith("image/")) {
      const detected = imageType ?? mediaType;
      if (!imageType) throw new CodeAgentError("USAGE", `Unsupported image attachment: ${label}`);
      if (bytes.byteLength > MAX_IMAGE_BYTES) throw new CodeAgentError("USAGE", `Image attachment exceeds 10 MB: ${label}`);
      parts.push({ type: "image", mediaType: detected, data: bytes.toString("base64"), path: label, bytes: bytes.byteLength });
      continue;
    }
    const content = bytes.toString("utf8");
    if (content.includes("\\0")) throw new CodeAgentError("USAGE", `Unsupported binary attachment: ${label}`);
    parts.push({ type: "file", path: label, content, ...(lineRange ? { lineRange } : {}) });
    if (file.description) parts.push({ type: "text", text: `Attachment description (${label}): ${file.description}` });
  }
  return parts;
}

function promptSkillText(skills: PromptSkillAttachment[], definitions: SkillDefinition[]): string {
  return skills.map((attachment) => {
    const skill = definitions.find((candidate) => candidate.name === attachment.id);
    if (!skill) throw new CodeAgentError("USAGE", `Skill not found: ${attachment.id}`);
    return `<skill name="${skill.name}">\n${skill.body}\n</skill>`;
  }).join("\n\n");
}

export interface RunInput {
  prompt: string;
  sessionId?: string;
  messageId?: string;
  agent?: string;
  model?: string;
  /** Image files (paths, relative to the project) attached to the user message. */
  images?: string[];
  files?: PromptFileAttachment[];
  agents?: PromptAgentAttachment[];
  skills?: PromptSkillAttachment[];
  metadata?: Record<string, unknown>;
  signal?: AbortSignal;
  sandbox?: boolean;
  sandboxNetwork?: boolean;
  allowTask?: boolean;
  onEvent?: (event: AgentEvent) => void;
  onBeforeModelCall?: () => Promise<SessionInboxItem | undefined>;
}

export interface RunResult {
  sessionId: string;
  messageId: string;
  text: string;
  error?: string;
  usage?: { input?: number; output?: number };
  session: Session;
}

export interface ShellRunInput {
  sessionId: string;
  command: string;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
}

export interface AgentRuntimeOptions {
  config: Config;
  loaded?: LoadedConfig;
  directory: string;
  store: SessionStore;
  snapshots: SnapshotStore;
  providers?: ProviderRegistry;
  providerCore?: ProviderCoreRuntime;
  ownsProviderCore?: boolean;
  tools?: ToolRegistry;
  mcpTools?: Tool[];
  mcpManager?: McpManager;
  plugins?: PluginHost;
  ask?: AskHandler;
  autoApprove?: boolean;
  approvals?: Set<string>;
  onEvent?: (event: AgentEvent) => void;
  lsp?: LspManager;
  commands?: CommandDefinition[];
  skills?: SkillDefinition[];
}

function defaultTools(): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of createBuiltinTools()) registry.register(tool);
  return registry;
}

type AgentResolvedModel = {
  provider: string;
  id: string;
  ref: string;
  name: string;
  contextLimit: number;
  outputLimit: number;
  maxTokens?: number;
  toolCall: boolean;
  reasoning: boolean;
  attachment: boolean;
  providerInstance?: ResolvedModel["providerInstance"];
};

export class AgentRuntime {
  readonly config: Config;
  readonly directory: string;
  readonly store: SessionStore;
  readonly snapshots: SnapshotStore;
  readonly providers?: ProviderRegistry;
  readonly providerCore?: ProviderCoreRuntime;
  private readonly ownsProviderCore: boolean;
  readonly tools: ToolRegistry;
  private readonly mcpTools: Tool[];
  private readonly mcpManager?: McpManager;
  private readonly plugins?: PluginHost;
  private readonly ask?: AskHandler;
  private readonly autoApprove: boolean;
  private readonly approvals: Set<string>;
  private readonly emitEvent?: (event: AgentEvent) => void;
  private readonly eventBus = new EventBus<AgentEvent>((error) => {
    log.warn("event subscriber failed", { error: String(error) });
  });
  private readonly lsp?: LspManager;
  readonly commands: CommandDefinition[];
  readonly skills: SkillDefinition[];
  private projectInstructions?: Awaited<ReturnType<typeof projectContext>>;

  constructor(options: AgentRuntimeOptions) {
    this.config = options.config;
    this.directory = options.directory;
    this.store = options.store;
    this.snapshots = options.snapshots;
    this.providers = options.providers;
    this.providerCore = options.providerCore;
    this.ownsProviderCore = options.ownsProviderCore ?? !options.providerCore;
    this.tools = options.tools ?? defaultTools();
    this.mcpTools = options.mcpTools ?? [];
    this.mcpManager = options.mcpManager;
    this.plugins = options.plugins;
    this.ask = options.ask;
    this.autoApprove = options.autoApprove ?? false;
    this.approvals = options.approvals ?? new Set();
    this.emitEvent = options.onEvent;
    this.lsp = options.lsp;
    this.commands = options.commands ?? [];
    this.skills = options.skills ?? [];
  }

  static async create(options: {
    config?: Config;
    loaded?: LoadedConfig;
    directory?: string;
    store?: SessionStore;
    snapshots?: SnapshotStore;
    onEvent?: (event: AgentEvent) => void;
    ask?: AskHandler;
    autoApprove?: boolean;
    approvals?: Set<string>;
    connectMcp?: boolean;
    plugins?: boolean;
    providerCore?: ProviderCoreRuntime;
  }): Promise<AgentRuntime> {
    const directory = options.directory ?? process.cwd();
    const loaded = options.loaded ?? loadConfig({ directory });
    const config = options.config ?? loaded.config;
    const store = options.store ?? new SessionStore();
    const snapshots = options.snapshots ?? new SnapshotStore(store);
    const ownsProviderCore = !options.providerCore;
    const providerCore = options.providerCore ?? createProviderCoreRuntime({ config, directory, model: config.model });
    // Initialize Provider Core before the TUI accepts provider/model actions.
    // The first managed-layer construction loads the provider and integration catalogs.
    const integrations = await providerCore.listIntegrations().catch((error) => {
      log.warn("Provider Core initialization failed", { error: providerFailureMessage(error) });
      return [];
    });
    // One-time compatibility migration: move legacy auth.json and inline config keys
    // into IntegrationRuntime before the agent starts accepting model requests.
    for (const integration of integrations) {
      const legacyStored = getStoredCredential(integration.id);
      const inline = config.provider?.[integration.id]?.options?.apiKey?.trim();
      const legacy = legacyStored ?? inline;
      if (!legacy) continue;
      try {
        await providerCore.saveKey(integration.id, legacy);
        if (legacyStored) removeCredential(integration.id);
      } catch (error) {
        log.warn("legacy provider credential migration failed", {
          provider: integration.id,
          error: providerFailureMessage(error),
        });
      }
    }
    const commands = loadCommands(directory);
    const skills = loadSkills(directory);
    const lsp = new LspManager(config, directory);
    const registry = new ToolRegistry();
    for (const tool of createBuiltinTools()) registry.register(tool);
    if (skills.length) registry.register(createSkillTool(skills));
    registry.register(createDiagnosticsTool(lsp));

    let mcpTools: Tool[] = [];
    let mcpManager: McpManager | undefined;
    if (options.connectMcp !== false && Object.keys(config.mcp ?? {}).length) {
      try {
        mcpManager = await McpManager.start(config, directory);
        mcpTools = mcpManager.registeredTools();
      } catch (error) {
        log.warn("mcp initialization failed", { error: String(error) });
      }
    }
    const plugins =
      options.plugins === false
        ? undefined
        : await PluginHost.load(config, directory).catch((error) => {
            log.warn("plugin initialization failed", { error: String(error) });
            return undefined;
          });

    return new AgentRuntime({
      config,
      loaded,
      directory,
      store,
      snapshots,
      providerCore,
      ownsProviderCore,
      tools: registry,
      mcpTools,
      mcpManager,
      plugins,
      ask: options.ask,
      autoApprove: options.autoApprove,
      approvals: options.approvals,
      onEvent: options.onEvent,
      lsp,
      commands,
      skills,
    });
  }

  listToolDescriptions() {
    return [...this.tools.all(), ...this.mcpTools].map((tool) => ({ name: tool.name, description: tool.description }));
  }

  mcpServerStatuses() {
    return this.mcpManager?.serverStatuses() ?? [];
  }

  async close(options: { store?: boolean } = {}): Promise<void> {
    this.eventBus.close();
    await this.mcpManager?.close().catch(() => undefined);
    await this.lsp?.close().catch(() => undefined);
    if (this.ownsProviderCore) await this.providerCore?.close().catch(() => undefined);
    if (options.store !== false) this.store.close();
  }

  /** Subscribe to runtime events without replacing the bootstrap callback. */
  subscribe(listener: (event: AgentEvent) => void): () => void {
    return this.eventBus.subscribe(listener);
  }

  private emit(event: AgentEvent, sink?: (event: AgentEvent) => void): void {
    try {
      this.emitEvent?.(event);
    } catch (error) {
      log.warn("event listener failed", { error: String(error) });
    }
    this.eventBus.publish(event);
    if (sink && sink !== this.emitEvent) sink(event);
  }

  private async instructions(): Promise<Awaited<ReturnType<typeof projectContext>>> {
    if (!this.projectInstructions) {
      this.projectInstructions = await projectContext(this.config, this.directory);
    }
    return this.projectInstructions;
  }

  /** Route production model calls through Provider Core; injected legacy runtimes remain usable in unit tests. */
  private async resolveModel(modelRef: string): Promise<AgentResolvedModel> {
    if (this.providerCore) {
      const model: ProviderCoreModel = await this.providerCore.resolveModel(modelRef);
      return {
        provider: model.providerID,
        id: model.id,
        ref: model.ref,
        name: model.name,
        contextLimit: model.context,
        outputLimit: model.output,
        toolCall: model.tools,
        reasoning: this.config.provider?.[model.providerID]?.models?.[model.id]?.reasoning ?? false,
        attachment: model.attachment,
      };
    }
    if (this.providers) return this.providers.resolveModel(modelRef);
    throw new CodeAgentError("PROVIDER", "Provider Core is not initialized.");
  }

  private async streamModel(
    model: AgentResolvedModel,
    request: StreamRequest,
    onEvent: (event: ProviderEvent) => void,
  ): Promise<void> {
    if (!this.providerCore) {
      if (!model.providerInstance) throw new CodeAgentError("PROVIDER", "No provider runtime is available.");
      for await (const event of model.providerInstance.stream(request)) onEvent(event);
      return;
    }
    try {
      const { model: _resolved, ...providerRequest } = request;
      await this.providerCore.streamProvider({
        modelRef: model.ref,
        request: providerRequest,
        onEvent,
      });
    } catch (error) {
      if (request.signal?.aborted || error instanceof AbortedError || isAbortError(error)) throw error;
      throw new CodeAgentError("PROVIDER", providerFailureMessage(error), { cause: error });
    }
  }

  /** Generate a one-shot side answer from session history without saving a message or invoking tools. */
  async askSideQuestion(input: { sessionId: string; prompt: string; signal?: AbortSignal }): Promise<string> {
    const prompt = input.prompt.trim();
    if (!prompt) throw new CodeAgentError("USAGE", "A side question is required.");
    const session = this.store.requireSession(input.sessionId);
    const modelRef = session.model ?? this.config.model;
    if (!modelRef) throw new CodeAgentError("CONFIG", "No model configured for this session.");
    const model = await this.resolveModel(modelRef);
    const messages = toProviderMessages(this.store.listMessages(session.id));
    messages.push({ role: "user", content: [{ type: "text", text: prompt }] });
    const budget = Math.max(1_024, model.contextLimit - model.outputLimit);
    const context = trimToBudget(messages, budget);
    const answer: string[] = [];
    await this.streamModel(model, {
      model,
      system: [
        "The user is asking a quick side question about the current session.",
        "Answer directly and concisely in markdown using only the supplied conversation context.",
        "Do not call tools, make changes, or take actions.",
      ].join(" "),
      messages: context,
      tools: [],
      maxTokens: model.outputLimit,
      signal: input.signal,
    }, (event) => {
      if (event.type === "text" && event.text) answer.push(event.text);
    });
    const result = answer.join("").trim();
    if (!result) throw new Error("The model returned an empty side answer.");
    return result;
  }


  /** Execute a user-entered shell command through the same permissioned bash tool as agent runs. */
  async runShellCommand(input: ShellRunInput): Promise<RunResult> {
    const command = input.command.trim();
    if (!command) throw new CodeAgentError("USAGE", "A shell command is required.");
    throwIfAborted(input.signal);

    const currentSession = this.store.requireSession(input.sessionId);
    const agents = loadAgents(this.config, this.directory);
    const agentName = currentSession.agent ?? this.config.default_agent ?? "build";
    const agent = resolveAgent(agents, agentName, this.config);
    if (agent.tools?.bash === false) {
      throw new CodeAgentError("PERMISSION", "The current agent is not allowed to run shell commands.");
    }
    const tool = this.tools.get("bash");
    if (!tool) throw new CodeAgentError("TOOL", "The bash tool is not available.");

    const { permissions, ask } = this.createPermissionContext(currentSession.id, agent);
    const assistant: SessionMessage = {
      id: newId("msg"),
      sessionId: currentSession.id,
      role: "assistant",
      agent: agent.name,
      model: currentSession.model,
      parts: [],
      createdAt: Date.now(),
    };
    const part: ToolPart = {
      type: "tool",
      callId: newId("call"),
      name: "bash",
      input: { command },
      status: "running",
      startedAt: Date.now(),
    };
    assistant.parts.push(part);
    this.store.appendMessage(assistant);
    this.emit({ type: "message.started", sessionId: currentSession.id, message: assistant }, input.onEvent);
    this.emit({ type: "tool.started", sessionId: currentSession.id, messageId: assistant.id, partIndex: 0, part }, input.onEvent);

    const todo = (): TodoItem[] => this.store.getSession(currentSession.id)?.todo ?? [];
    const setTodo = (todos: TodoItem[]) => {
      this.store.setTodo(currentSession.id, todos);
      this.emit({ type: "todo.updated", sessionId: currentSession.id, todo: todos }, input.onEvent);
      const updated = this.store.getSession(currentSession.id);
      if (updated) this.emit({ type: "session.updated", sessionId: currentSession.id, session: updated }, input.onEvent);
    };
    const context: ToolContext = {
      directory: this.directory,
      sessionId: currentSession.id,
      signal: input.signal,
      sandbox: this.config.sandbox?.enabled ?? false,
      sandboxNetwork: this.config.sandbox?.network ?? false,
      config: this.config,
      permissions,
      logger: log.child({ sessionId: currentSession.id }),
      snapshots: this.snapshots,
      ask,
      getTodo: todo,
      setTodo,
      onOutput: (chunk) => this.emit({
        type: "tool.output",
        sessionId: currentSession.id,
        messageId: assistant.id,
        partIndex: 0,
        delta: chunk,
      }, input.onEvent),
    };

    let result: ToolResult;
    let aborted = false;
    try {
      let args: unknown = tool.parse({ command });
      if (this.plugins) args = await this.plugins.beforeTool({ tool: tool.name, sessionId: currentSession.id, args });
      result = await tool.execute(tool.parse(args), context);
      if (this.plugins) {
        result = await this.plugins.afterTool({ tool: tool.name, sessionId: currentSession.id, args }, result);
      }
    } catch (error) {
      aborted = error instanceof AbortedError || isAbortError(error) || Boolean(input.signal?.aborted);
      result = {
        title: "bash",
        output: aborted ? "Aborted by user" : errorMessage(error),
        isError: true,
      };
    }

    part.endedAt = Date.now();
    part.status = result.denied ? "denied" : result.isError ? "error" : "completed";
    part.title = result.title ?? command;
    part.output = truncateMiddle(result.output, 60_000);
    part.error = part.status === "error" ? result.output.split("\n")[0] : undefined;
    if (result.metadata) part.metadata = result.metadata;
    if (result.isError && !result.denied) assistant.error = result.output;
    assistant.completedAt = Date.now();
    this.store.updateMessage(assistant);
    this.emit({
      type: "tool.updated",
      sessionId: currentSession.id,
      messageId: assistant.id,
      partIndex: 0,
      part,
    }, input.onEvent);
    this.emit({ type: "message.completed", sessionId: currentSession.id, message: assistant }, input.onEvent);
    await this.plugins?.messageCompleted(assistant);
    const updatedSession = this.store.getSession(currentSession.id) ?? currentSession;
    this.emit({ type: "session.updated", sessionId: currentSession.id, session: updatedSession }, input.onEvent);
    this.emit({ type: "idle", sessionId: currentSession.id }, input.onEvent);

    return {
      sessionId: currentSession.id,
      messageId: assistant.id,
      text: result.output,
      error: result.isError && !result.denied && !aborted ? result.output : undefined,
      session: updatedSession,
    };
  }

  private createPermissionContext(sessionId: string, agent: AgentDefinition | undefined) {
    const ask: AskHandler | undefined = this.ask
      ? async (request) => {
          const answer = await this.ask!(request);
          if (answer === "always") {
            const target = request.sessionId ?? sessionId;
            this.approvals.add(`${target}:${request.action}:${request.resource}`);
          }
          return answer;
        }
      : undefined;
    return {
      ask,
      permissions: PermissionEngine.forSession(this.config, agent, this.approvals, {
        sessionId,
        ask,
        autoApprove: this.autoApprove,
      }),
    };
  }

  async run(input: RunInput): Promise<RunResult> {
    const prompt = input.prompt ?? "";
    const sink = input.onEvent;
    const sessionId = input.sessionId;
    let session: Session | undefined;
    if (sessionId) {
      session = this.store.requireSession(sessionId);
    }

    const agents = loadAgents(this.config, this.directory);
    const agentName = input.agent ?? session?.agent ?? this.config.default_agent ?? "build";
    const agent = resolveAgent(agents, agentName, this.config);
    const modelRef = input.model ?? session?.model ?? agent.model ?? this.config.model;
    if (!modelRef) {
      throw new CodeAgentError("CONFIG", "No model configured.", {
        hint: "Set `model` in codeagent.json (e.g. \"openai/gpt-4o\"), run `ca models`, or pass --model provider/model.",
      });
    }
    const model = await this.resolveModel(modelRef);

    const parts: Part[] = [];
    const images: Part[] = [];
    const seenImages = new Set<string>();
    const addImage = (imagePath: string) => {
      const absolute = resolveInDirectory(this.directory, imagePath);
      if (!isWithinDirectory(this.directory, absolute)) {
        throw new CodeAgentError("PERMISSION", `Image path resolves outside the project: ${imagePath}`);
      }
      if (seenImages.has(absolute)) return;
      seenImages.add(absolute);
      images.push(loadImage(absolute, this.directory));
    };
    for (const imagePath of input.images ?? []) addImage(imagePath);
    if (prompt.trim()) parts.push({ type: "text", text: prompt });
    parts.push(...promptFileParts(input.files ?? [], this.directory));
    const attachedSkillText = promptSkillText(input.skills ?? [], this.skills);
    const mentions = extractFileMentions(prompt, this.directory);
    for (const mention of mentions) {
      if (isImagePath(mention.path)) {
        addImage(mention.path);
        continue;
      }
      const filePart = readMention(mention.path, mention.token, this.directory, mention.lineRange);
      if (filePart) parts.push(filePart);
    }
    if ((images.length || parts.some((part) => part.type === "image")) && !model.attachment) {
      throw new CodeAgentError("CONFIG", `Model ${model.ref} does not accept image attachments.`, {
        hint: "Choose a vision-capable model, or remove the image.",
      });
    }
    parts.unshift(...images);
    if (!parts.length) {
      throw new CodeAgentError("USAGE", "Message is empty");
    }

    if (!session) {
      session = this.store.createSession({
        directory: this.directory,
        agent: agent.name,
        model: model.ref,
        title:
          prompt.replace(/\s+/g, " ").trim().slice(0, 72) ||
          (images.length ? `Image: ${input.images?.[0] ?? "attachment"}` : "New session"),
      });
      this.emit({ type: "session.created", sessionId: session.id, session }, sink);
      await this.plugins?.sessionStart(session);
    } else {
      session = this.store.updateSession(session.id, { agent: agent.name, model: model.ref });
      this.emit({ type: "session.updated", sessionId: session.id, session }, sink);
    }
    const currentSession = session;
    const signal = input.signal;
    throwIfAborted(signal);

    const userMessage: SessionMessage = {
      id: input.messageId ?? newId("msg"),
      sessionId: currentSession.id,
      role: "user",
      agent: agent.name,
      model: model.ref,
      parts,
      text: prompt,
      createdAt: Date.now(),
      completedAt: Date.now(),
      deliveryStatus: "sent",
      ...(input.files?.length ? { files: input.files } : {}),
      ...(input.agents?.length ? { agents: input.agents } : {}),
      ...(input.skills?.length ? { skills: input.skills } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    };
    this.store.appendMessage(userMessage);

    const assistant: SessionMessage = {
      id: newId("msg"),
      sessionId: currentSession.id,
      role: "assistant",
      agent: agent.name,
      model: model.ref,
      parts: [],
      createdAt: Date.now(),
    };
    this.store.appendMessage(assistant);
    this.emit({ type: "message.started", sessionId: currentSession.id, message: assistant }, sink);

    const { permissions, ask: askWrapper } = this.createPermissionContext(currentSession.id, agent);

    const context = await this.instructions();
    const goal = this.store.getGoal(currentSession.id);
    let system = buildSystemPrompt({
      config: this.config,
      agent,
      modelRef: model.ref,
      directory: this.directory,
      gitText: context.git,
      instructions: context.instructions,
      skills: skillsPrompt(this.skills),
    }) + (goal?.status === "active"
      ? "\n\nSESSION GOAL\n" + goal.objective + "\nKeep actions and final verification focused on achieving this objective."
      : "");
    if (attachedSkillText) system += "\n\n" + attachedSkillText;

    const snapshot = this.snapshots.create(currentSession.id, this.directory, assistant.id);
    const maxSteps = agent.maxSteps > 0 ? agent.maxSteps : 80;
    let aborted = false;
    let hadError: string | undefined;
    let saveTimer: NodeJS.Timeout | undefined;

    const saveNow = () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
      }
      try {
        this.store.updateMessage(assistant);
      } catch (error) {
        log.warn("cannot persist assistant message", { error: String(error) });
      }
    };
    const scheduleSave = () => {
      if (saveTimer) return;
      saveTimer = setTimeout(() => {
        saveTimer = undefined;
        try {
          this.store.updateMessage(assistant);
        } catch {
          // best effort
        }
      }, 500);
      saveTimer.unref?.();
    };

    const todo = (): TodoItem[] => this.store.getSession(currentSession.id)?.todo ?? [];
    const setTodo = (todos: TodoItem[]) => {
      this.store.setTodo(currentSession.id, todos);
      this.emit({ type: "todo.updated", sessionId: currentSession.id, todo: todos }, sink);
      const updated = this.store.getSession(currentSession.id)!;
      this.emit({ type: "session.updated", sessionId: currentSession.id, session: updated }, sink);
    };

    const toolContext = (): ToolContext => ({
      directory: this.directory,
      sessionId: currentSession.id,
      signal,
      sandbox: input.sandbox ?? this.config.sandbox?.enabled ?? false,
      sandboxNetwork: input.sandboxNetwork ?? this.config.sandbox?.network ?? false,
      config: this.config,
      permissions,
      logger: log.child({ sessionId: currentSession.id }),
      snapshots: this.snapshots,
      snapshot,
      ask: askWrapper,
      getTodo: todo,
      setTodo,
      spawnSubagent: async ({ agent: subAgentName, prompt: subPrompt, description }) => {
        const subAgent = resolveAgent(agents, subAgentName ?? "general", this.config);
        const subSession = this.store.createSession({
          directory: this.directory,
          parentId: currentSession.id,
          title: description,
          agent: subAgent.name,
          model: model.ref,
        });
        this.emit({ type: "session.created", sessionId: subSession.id, session: subSession }, sink);
        const result = await this.run({
          prompt: subPrompt,
          sessionId: subSession.id,
          agent: subAgent.name,
          model: model.ref,
          signal,
          sandbox: input.sandbox,
          sandboxNetwork: input.sandboxNetwork,
          allowTask: false,
          onEvent: (event) => {
            if (event.sessionId === subSession.id && event.type === "text.delta") {
              // text is collected by run() itself
            }
          },
        });
        return result.text;
      },
    });

    let finalText = "";

    try {
      for (let step = 0; step < maxSteps; step++) {
        throwIfAborted(signal);
        if (step > 0 && input.onBeforeModelCall) {
          const pending = await input.onBeforeModelCall();
          if (pending) {
            const pendingText = typeof pending.payload.text === "string" ? pending.payload.text : "";
            const pendingParts: Part[] = [];
            if (pendingText.trim()) pendingParts.push({ type: "text", text: pendingText });
            const pendingFiles = Array.isArray(pending.payload.files)
              ? pending.payload.files as PromptFileAttachment[]
              : [];
            const pendingSkills = Array.isArray(pending.payload.skills)
              ? pending.payload.skills as PromptSkillAttachment[]
              : [];
            pendingParts.push(...promptFileParts(pendingFiles, this.directory));
            const pendingSkillText = promptSkillText(pendingSkills, this.skills);
            if (pendingSkillText) system += "\n\n" + pendingSkillText;
            const pendingImages = Array.isArray(pending.payload.images)
              ? pending.payload.images.filter((value: unknown): value is string => typeof value === "string")
              : [];
            for (const imagePath of pendingImages) {
              const absolute = resolveInDirectory(this.directory, imagePath);
              if (!isWithinDirectory(this.directory, absolute)) {
                throw new CodeAgentError("PERMISSION", `Image path resolves outside the project: ${imagePath}`);
              }
              if (!model.attachment) {
                throw new CodeAgentError("CONFIG", `Model ${model.ref} does not accept image attachments.`);
              }
              pendingParts.push(loadImage(absolute, this.directory));
            }
            if (pendingParts.length) {
              this.store.appendMessage({
                id: pending.id,
                sessionId: currentSession.id,
                role: "user",
                agent: agent.name,
                model: model.ref,
                parts: pendingParts,
                text: pendingText,
                createdAt: pending.createdAt,
                completedAt: Date.now(),
                deliveryStatus: "sent",
                ...(pendingFiles.length ? { files: pendingFiles } : {}),
                ...(Array.isArray(pending.payload.agents) ? { agents: pending.payload.agents as PromptAgentAttachment[] } : {}),
                ...(pendingSkills.length ? { skills: pendingSkills } : {}),
                ...(pending.payload.metadata && typeof pending.payload.metadata === "object"
                  ? { metadata: pending.payload.metadata as Record<string, unknown> }
                  : {}),
              });
            }
          }
        }
        const history = this.store
          .listMessages(currentSession.id)
          .filter((message) => !(message.id === assistant.id && message.parts.length === 0));
        const providerMessages = toProviderMessages(history);
        const budget = Math.max(
          2000,
          contextBudget(this.config, model.contextLimit, model.outputLimit) - estimateMessagesTokens([{ role: "user", content: [{ type: "text", text: system }] }]),
        );
        const trimmed = trimToBudget(providerMessages, budget);
        const tools = this.availableTools(agent, input.allowTask !== false);
        const request = {
          model,
          system,
          messages: trimmed,
          tools: model.toolCall ? toolDefinitions(tools) : [],
          temperature: agent.temperature,
          maxTokens: model.maxTokens,
          signal,
        };

        let currentPart: TextPart | undefined;
        let currentReasoning: Extract<Part, { type: "reasoning" }> | undefined;
        const calls: ProviderToolCall[] = [];
        let stepError: unknown;

        try {
          await this.streamModel(model, request, (event) => {
            if (signal?.aborted) throw new AbortedError();
            if (event.type === "text") {
              if (!currentPart) {
                currentPart = { type: "text", text: "" };
                assistant.parts.push(currentPart);
              }
              currentPart.text += event.text;
              finalText += event.text;
              const index = assistant.parts.indexOf(currentPart);
              this.emit(
                { type: "text.delta", sessionId: currentSession.id, messageId: assistant.id, partIndex: index, delta: event.text },
                sink,
              );
              scheduleSave();
            } else if (event.type === "reasoning") {
              if (!currentReasoning) {
                currentReasoning = { type: "reasoning", text: "" };
                assistant.parts.push(currentReasoning);
              }
              currentReasoning.text += event.text;
              const index = assistant.parts.indexOf(currentReasoning);
              this.emit(
                { type: "reasoning.delta", sessionId: currentSession.id, messageId: assistant.id, partIndex: index, delta: event.text },
                sink,
              );
              scheduleSave();
            } else if (event.type === "tool_call") {
              calls.push(event.call);
            } else if (event.type === "usage") {
              assistant.usage = {
                input: (assistant.usage?.input ?? 0) + (event.input ?? 0),
                output: (assistant.usage?.output ?? 0) + (event.output ?? 0),
              };
            }
          });
        } catch (error) {
          stepError = error;
        }

        if (currentReasoning) currentReasoning.done = true;
        saveNow();

        if (stepError) {
          if (signal?.aborted || stepError instanceof AbortedError || isAbortError(stepError)) {
            aborted = true;
            hadError = "Aborted by user";
            assistant.error = hadError;
            this.emit({ type: "error", sessionId: currentSession.id, error: hadError, code: "ABORTED" }, sink);
          } else {
            hadError = errorMessage(stepError);
            assistant.error = hadError;
            this.emit({
              type: "error",
              sessionId: currentSession.id,
              error: hadError,
              code: isCodeAgentError(stepError) ? stepError.code : "PROVIDER",
            }, sink);
          }
          break;
        }

        if (!calls.length) break;

        for (const call of calls) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          const part: ToolPart = {
            type: "tool",
            callId: call.id,
            name: call.name,
            input: call.input,
            status: "running",
            startedAt: Date.now(),
          };
          assistant.parts.push(part);
          const partIndex = assistant.parts.length - 1;
          this.emit({ type: "tool.started", sessionId: currentSession.id, messageId: assistant.id, partIndex, part }, sink);
          saveNow();

          const tool = tools.find((candidate) => candidate.name === call.name);
          let result: ToolResult;
          if (!tool) {
            result = { title: call.name, output: `Unknown tool "${call.name}". Available tools: ${tools.map((t) => t.name).join(", ")}`, isError: true };
          } else {
            const ctx = toolContext();
            ctx.onOutput = (chunk: string) => {
              this.emit(
                { type: "tool.output", sessionId: currentSession.id, messageId: assistant.id, partIndex, delta: chunk },
                sink,
              );
            };
            try {
              let args = call.input;
              if (this.plugins) args = await this.plugins.beforeTool({ tool: tool.name, sessionId: currentSession.id, args });
              const parsed = tool.parse(args);
              result = await tool.execute(parsed, ctx);
              if (this.plugins) {
                result = await this.plugins.afterTool({ tool: tool.name, sessionId: currentSession.id, args }, result);
              }
            } catch (error) {
              if (error instanceof AbortedError || isAbortError(error) || signal?.aborted) {
                result = { title: call.name, output: "Aborted by user", isError: true };
                aborted = true;
              } else {
                result = { title: call.name, output: errorMessage(error), isError: true };
              }
            }
          }

          if (this.lsp?.enabled && !result.denied && !result.isError && MODIFYING_TOOLS.has(call.name)) {
            const input = call.input as { path?: unknown; filePath?: unknown } | undefined;
            const changedPath = input?.path ?? input?.filePath;
            if (typeof changedPath === "string" && changedPath.length) {
              const diagnosticText = await this.lsp.checkFiles([changedPath]);
              if (diagnosticText) {
                result = { ...result, output: `${result.output}\n\n${diagnosticText}` };
                this.emit(
                  { type: "tool.output", sessionId: currentSession.id, messageId: assistant.id, partIndex, delta: `\n\n${diagnosticText}` },
                  sink,
                );
              }
            }
          }

          part.endedAt = Date.now();
          part.status = result.denied ? "denied" : result.isError ? "error" : "completed";
          part.title = result.title ?? part.title;
          part.output = truncateMiddle(result.output, 60_000);
          part.error = part.status === "error" ? result.output.split("\n")[0] : undefined;
          if (result.metadata) part.metadata = result.metadata;
          this.emit(
            { type: "tool.updated", sessionId: currentSession.id, messageId: assistant.id, partIndex, part },
            sink,
          );
          saveNow();
          if (aborted) break;
        }
        if (aborted) break;
      }
    } catch (error) {
      if (error instanceof AbortedError || signal?.aborted) {
        aborted = true;
        hadError = "Aborted by user";
      } else {
        hadError = errorMessage(error);
      }
      assistant.error = hadError;
      this.emit({
        type: "error",
        sessionId: currentSession.id,
        error: hadError,
        code: isCodeAgentError(error) ? error.code : "INTERNAL",
      }, sink);
    } finally {
      saveNow();
    }

    if (!assistant.completedAt) assistant.completedAt = Date.now();
    if (aborted) assistant.error = hadError ?? "Aborted by user";
    try {
      this.store.updateMessage(assistant);
    } catch (error) {
      log.warn("cannot persist final assistant message", { error: String(error) });
    }
    if (snapshot.files.length) {
      this.snapshots.finalize(snapshot);
    } else {
      this.snapshots.discard(snapshot);
    }

    this.emit({ type: "message.completed", sessionId: currentSession.id, message: assistant }, sink);
    await this.plugins?.messageCompleted(assistant);
    const updatedSession = this.store.getSession(currentSession.id) ?? currentSession;
    this.emit({ type: "session.updated", sessionId: currentSession.id, session: updatedSession }, sink);
    this.emit({ type: "idle", sessionId: currentSession.id }, sink);

    return {
      sessionId: currentSession.id,
      messageId: assistant.id,
      text: finalText,
      error: hadError,
      usage: assistant.usage,
      session: updatedSession,
    };
  }

  private availableTools(agent: AgentDefinition, allowTask: boolean): Tool[] {
    const builtin = this.tools.allowed(agent.tools);
    const external = this.mcpTools.filter((tool) => agent.tools?.[tool.name] !== false);
    const all = [...builtin, ...external];
    return allowTask ? all : all.filter((tool) => tool.name !== "task");
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortedError();
}

function readMention(
  path: string,
  token: string,
  directory: string,
  lineRange?: FileLineRange,
): FilePart | undefined {
  try {
    const absolute = resolveInDirectory(directory, path);
    if (!isWithinDirectory(directory, absolute)) {
      return { type: "file", path: token, error: "File resolves outside the project and was not attached." };
    }
    if (!existsSync(absolute)) return undefined;
    const stat = statSync(absolute);
    if (!stat.isFile()) return undefined;
    if (stat.size > 512 * 1024) {
      return { type: "file", path: token, error: "File is larger than 512KB and was not attached." };
    }
    const buffer = readFileSync(absolute);
    if (buffer.includes(0)) {
      return { type: "file", path: token, error: "Binary file was not attached." };
    }
    const fullContent = buffer.toString("utf8");
    const selected = selectFileLines(fullContent, lineRange);
    if (selected.error) {
      return { type: "file", path: token, error: selected.error, lineRange };
    }
    return {
      type: "file",
      path: token,
      content: truncateMiddle(selected.content, 60_000),
      truncated: selected.content.length > 60_000,
      ...(selected.lineRange ? { lineRange: selected.lineRange } : {}),
    };
  } catch (error) {
    return { type: "file", path: token, error: errorMessage(error) };
  }
}
