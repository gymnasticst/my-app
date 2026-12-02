import type { Config, Effect, PermissionConfig, PermissionValue } from "../config/schema.js";
import { DANGEROUS_BASH } from "../config/schema.js";
import { createLogger } from "../../util/log.js";

const log = createLogger("permission");

export type PermissionAction = "edit" | "write" | "read" | "glob" | "grep" | "skill" | "bash" | "webfetch" | "websearch" | "external_directory" | "mcp" | "task";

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
  glob: "allow",
  grep: "allow",
  skill: "allow",
  // Commands, network requests and external MCP tools can execute arbitrary
  // code or access data outside the project. Require an explicit approval.
  bash: "ask",
  webfetch: "ask",
  websearch: "ask",
  external_directory: "ask",
  mcp: "ask",
  task: "allow",
};

type PermissionRule = { pattern: string; effect: Effect };
type PermissionRules = Record<PermissionAction, PermissionRule[]>;

const ACTIONS: PermissionAction[] = [
  "edit", "write", "read", "glob", "grep", "skill", "bash", "webfetch", "websearch", "external_directory", "mcp", "task",
];

function entries(value: PermissionValue | undefined): PermissionRule[] {
  if (value === undefined) return [];
  if (typeof value === "string") return [{ pattern: "*", effect: value }];
  return Object.entries(value).map(([pattern, effect]) => ({ pattern, effect }));
}

/**
 * Preserve rule order across layers: global rules first, then agent rules.
 * Object entry order is policy order; the last matching rule wins.
 */
function mergePermission(global: PermissionConfig | undefined, agent: PermissionConfig | undefined): PermissionRules {
  return Object.fromEntries(
    ACTIONS.map((action) => [action, [...entries(global?.[action]), ...entries(agent?.[action])]]),
  ) as PermissionRules;
}

export function globToRegExp(pattern: string): RegExp {
  const optionalCommandArguments = pattern.endsWith(" *");
  const sourcePattern = optionalCommandArguments ? pattern.slice(0, -2) : pattern;
  let out = "^";
  for (let i = 0; i < sourcePattern.length; i++) {
    const char = sourcePattern[i]!;
    if (char === "*") {
      out += ".*";
    } else if (char === "?") {
      out += ".";
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  if (optionalCommandArguments) out += "(?: .*)?";
  out += "$";
  return new RegExp(out, "s");
}

const PATH_ACTIONS = new Set<PermissionAction>(["external_directory", "read", "edit"]);
const WINDOWS_PATH = /^(?:[a-z][a-z0-9-]{1,62}:)?(?:[A-Za-z]:[\\/]|\/\/|\\\\)/i;

function matches(action: PermissionAction, pattern: string, resource: string): boolean {
  const isPath = PATH_ACTIONS.has(action);
  const ignoreCase = isPath && (
    process.platform === "darwin" ||
    process.platform === "win32" ||
    WINDOWS_PATH.test(resource)
  );
  const normalizedPattern = isPath ? pattern.replace(/\\/g, "/") : pattern;
  const normalizedResource = isPath ? resource.replace(/\\/g, "/") : resource;
  try {
    const regex = globToRegExp(normalizedPattern);
    return new RegExp(regex.source, ignoreCase ? "is" : "s").test(normalizedResource);
  } catch {
    return false;
  }
}

export interface PermissionEngineOptions {
  sessionId?: string;
  ask?: AskHandler;
  autoApprove?: boolean;
}

export class PermissionEngine {
  private readonly rules: PermissionRules;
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
    const configured = this.rules[action].findLast((rule) => matches(action, rule.pattern, resource));
    let effect = configured?.effect;

    if (effect === undefined && action === "bash") {
      effect = DANGEROUS_BASH.find((danger) => matches(action, danger.pattern, resource))?.effect;
    }
    effect ??= DEFAULTS[action];

    // Saved approvals settle an otherwise-ask decision; they never override
    // an explicit configured allow or deny.
    if (effect === "ask") {
      for (const rule of this.always) {
        if (rule.action === action && matches(action, rule.pattern, resource)) return "allow";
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
