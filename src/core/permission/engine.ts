import type { AgentConfig, Config, Effect, PermissionConfig, PermissionValue } from "../config/schema.js";
import { DANGEROUS_BASH } from "../config/schema.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("permission");

export type PermissionAction = "edit" | "write" | "read" | "bash" | "webfetch" | "websearch" | "external_directory" | "mcp" | "task";

export interface PermissionRequest {
  sessionId?: string;
  action: PermissionAction;
  resource: string;
  title: string;
  details?: string;
}

export type PermissionAnswer = "allow" | "deny" | "always";
export type AskHandler = (request: PermissionRequest) => Promise<PermissionAnswer>;

const DEFAULTS: Record<PermissionAction, Effect> = {
  edit: "allow",
  write: "allow",
  read: "allow",
  // Commands, network requests and external MCP tools can execute arbitrary
  // code or access data outside the project. Require an explicit approval.
  bash: "ask",
  webfetch: "ask",
  websearch: "ask",
  external_directory: "ask",
  mcp: "ask",
  task: "allow",
};

export function globToRegExp(pattern: string): RegExp {
  let out = "^";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]!;
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        out += ".*";
        i++;
      } else {
        out += ".*";
      }
    } else if (char === "?") {
      out += ".";
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  out += "$";
  return new RegExp(out, "s");
}

function matches(pattern: string, value: string): boolean {
  try {
    return globToRegExp(pattern).test(value);
  } catch {
    return false;
  }
}

function mergePermission(global: PermissionConfig | undefined, agent: PermissionConfig | undefined): PermissionConfig {
  const actions: PermissionAction[] = ["edit", "write", "read", "bash", "webfetch", "websearch", "external_directory", "mcp", "task"];
  const merged: Record<string, PermissionValue | undefined> = {};
  for (const action of actions) {
    const agentValue = agent?.[action];
    const globalValue = global?.[action];
    merged[action] = agentValue ?? globalValue;
  }
  return merged as PermissionConfig;
}

export interface PermissionEngineOptions {
  sessionId?: string;
  ask?: AskHandler;
  autoApprove?: boolean;
}

export class PermissionEngine {
  private readonly rules: PermissionConfig;
  private readonly ask?: AskHandler;
  private readonly autoApprove: boolean;
  private readonly sessionId?: string;
  private readonly always: { action: PermissionAction; pattern: string }[] = [];
  private readonly sessionApprovals = new Set<string>();

  constructor(config: Config, agent?: { permission?: PermissionConfig }, options: PermissionEngineOptions = {}) {
    this.rules = mergePermission(config.permission, agent?.permission);
    this.ask = options.ask;
    this.autoApprove = options.autoApprove ?? false;
    this.sessionId = options.sessionId;
  }

  static forSession(
    config: Config,
    agent: { permission?: PermissionConfig } | undefined,
    approvals: Set<string>,
    options: PermissionEngineOptions = {},
  ): PermissionEngine {
    const engine = new PermissionEngine(config, agent, options);
    const prefix = options.sessionId ? `${options.sessionId}:` : undefined;
    if (!prefix) return engine;
    for (const key of approvals) {
      if (!key.startsWith(prefix)) continue;
      const [action, ...rest] = key.slice(prefix.length).split(":");
      if (rest.length) engine.always.push({ action: action as PermissionAction, pattern: rest.join(":") });
    }
    return engine;
  }

  resolve(action: PermissionAction, resource: string): Effect {
    const config = this.rules[action];
    let effect: Effect | undefined;
    if (typeof config === "string") {
      effect = config;
    } else if (config) {
      for (const [pattern, candidate] of Object.entries(config)) {
        if (matches(pattern, resource)) {
          effect = candidate;
          break;
        }
      }
    }

    if (effect === undefined && action === "bash") {
      effect = DANGEROUS_BASH.find((danger) => matches(danger.pattern, resource))?.effect;
    }
    effect ??= DEFAULTS[action];

    // An "always" approval only settles an otherwise-ask decision. It must
    // never override an explicit allow or deny policy.
    if (effect === "ask") {
      for (const rule of this.always) {
        if (rule.action === action && matches(rule.pattern, resource)) return "allow";
      }
    }
    return effect;
  }

  needsApproval(action: PermissionAction, resource: string): boolean {
    return this.resolve(action, resource) === "ask" && !this.sessionApprovals.has(`${action}:${resource}`);
  }

  approveAlways(action: PermissionAction, pattern: string): void {
    this.always.push({ action, pattern });
    this.sessionApprovals.add(`${action}:${pattern}`);
  }

  async ensure(request: PermissionRequest & { allowAlwaysPattern?: string }): Promise<{ allowed: boolean; effect: Effect }> {
    const effect = this.resolve(request.action, request.resource);
    if (effect === "allow") return { allowed: true, effect };
    if (effect === "deny") {
      log.info("permission denied by policy", { action: request.action, resource: request.resource });
      return { allowed: false, effect };
    }
    if (this.autoApprove) {
      log.info("permission auto-approved (non-interactive)", { action: request.action, resource: request.resource });
      return { allowed: true, effect };
    }
    if (!this.ask) {
      log.info("permission denied (no interactive approver)", { action: request.action, resource: request.resource });
      return { allowed: false, effect };
    }
    const answer = await this.ask({ ...request, sessionId: request.sessionId ?? this.sessionId });
    if (answer === "deny") return { allowed: false, effect };
    if (answer === "always") {
      this.approveAlways(request.action, request.allowAlwaysPattern ?? request.resource);
    } else {
      this.sessionApprovals.add(`${request.action}:${request.resource}`);
    }
    return { allowed: true, effect };
  }
}
