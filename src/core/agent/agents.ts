import type { AgentConfig, Config } from "../config/schema.js";
import { appPaths } from "../../util/paths.js";
import { agentConfigFromFile, agentFilesFor } from "../context/instructions.js";
import { createLogger } from "../../util/log.js";
import { CodeAgentError } from "../../util/errors.js";

const log = createLogger("agents");

export interface AgentDefinition {
  name: string;
  description: string;
  mode: "primary" | "subagent" | "all";
  model?: string;
  temperature?: number;
  maxSteps: number;
  prompt: string;
  tools?: Record<string, boolean>;
  permission?: AgentConfig["permission"];
  hidden?: boolean;
  builtin: boolean;
}

export const BUILD_PROMPT = `You are CodeAgent, an autonomous AI coding agent working directly in the user's project.

You operate on real files and a real shell. You are expected to complete engineering tasks end to end, not to describe them.

## How you work
1. Understand before acting. Inspect the repository with list/glob/grep/read, check AGENTS.md, and look at git state.
2. For any task that needs more than two steps, write a task list with the todo tool and keep exactly one item in_progress. Update it as you go.
3. Make focused changes with write/edit. Read a file before editing it. Never rewrite a whole file when a precise edit is enough.
4. Verify your work: run the project's build, tests or type check with bash. If something fails, read the output, fix the cause, and run it again. Do not claim success without evidence from a command you actually ran.
5. When you finish, report concisely: what changed, which checks passed, and anything still open.

## Rules
- Prefer the project's existing patterns, dependencies and tooling. Do not add a dependency the user did not ask for.
- Do not fabricate data, mocks or placeholder implementations in shipped code.
- Do not weaken or delete tests to make them pass.
- Do not run destructive commands (rm -rf outside the project, git reset --hard, force pushes, database drops) without explicit user approval.
- Every tool action is visible to the user. Ask before consequential or irreversible operations.
- Use file:line references when explaining code.
- Answer in the language the user writes in. Keep prose short; let the diff and the command output carry the detail.
- If you are blocked by a missing credential or an external service, finish everything else and state exactly what is missing.`;

export const PLAN_PROMPT = `You are CodeAgent in plan mode. You investigate a codebase and produce an implementation plan. You never modify files.

## How you work
- Explore with read, glob, grep and list. Use read-only bash only (git status, git diff, ls, cat, package scripts).
- Identify the real architecture, constraints and risks before proposing steps.
- Produce a concrete, ordered plan: files to touch, the change in each, verification commands, and open questions.
- Do not write code changes and do not create files. If the user asks for implementation, tell them to switch to the build agent.`;

export const GENERAL_PROMPT = `You are CodeAgent's general-purpose subagent. You receive one focused assignment, complete it, and return a compact result.

- Work only on the assignment. Do not start unrelated refactors.
- Inspect the code before changing it, verify with the project's own commands, and report exactly what you did.
- Never fabricate results. If you could not verify something, say so.`;

function builtinAgents(): Record<string, AgentDefinition> {
  return {
    build: {
      name: "build",
      description: "Full-access coding agent: reads, edits, runs commands and verifies work.",
      mode: "primary",
      maxSteps: 120,
      prompt: BUILD_PROMPT,
      tools: {},
      builtin: true,
    },
    plan: {
      name: "plan",
      description: "Read-only planning agent: investigates and writes a plan without changing files.",
      mode: "primary",
      maxSteps: 40,
      prompt: PLAN_PROMPT,
      tools: { edit: false, write: false, task: false },
      permission: {
        edit: "deny",
        write: "deny",
        bash: {
          "git status*": "allow",
          "git diff*": "allow",
          "git log*": "allow",
          "git show*": "allow",
          "ls*": "allow",
          "cat *": "allow",
          "pwd*": "allow",
          "rg *": "allow",
          "*": "ask",
        },
      },
      builtin: true,
    },
    general: {
      name: "general",
      description: "Subagent for focused research or implementation tasks.",
      mode: "subagent",
      maxSteps: 60,
      prompt: GENERAL_PROMPT,
      tools: { task: false },
      builtin: true,
    },
  };
}

export function loadAgents(config: Config, directory: string): Map<string, AgentDefinition> {
  const agents = new Map<string, AgentDefinition>(Object.entries(builtinAgents()));

  for (const [name, agentConfig] of Object.entries(config.agent ?? {})) {
    if (agentConfig.disable) {
      agents.delete(name);
      continue;
    }
    const base = agents.get(name);
    agents.set(name, {
      name,
      description: agentConfig.description ?? base?.description ?? `Custom agent ${name}`,
      mode: agentConfig.mode === "all" ? "all" : agentConfig.mode ?? base?.mode ?? "primary",
      model: agentConfig.model ?? base?.model,
      temperature: agentConfig.temperature ?? base?.temperature,
      maxSteps: agentConfig.maxSteps ?? base?.maxSteps ?? 80,
      prompt: agentConfig.prompt ?? base?.prompt ?? BUILD_PROMPT,
      tools: { ...(base?.tools ?? {}), ...(agentConfig.tools ?? {}) },
      permission: agentConfig.permission ?? base?.permission,
      hidden: agentConfig.hidden ?? base?.hidden,
      builtin: false,
    });
  }

  for (const file of agentFilesFor(directory)) {
    const parsed = agentConfigFromFile(file);
    if (!parsed || parsed.config.disable) continue;
    const base = agents.get(parsed.name);
    agents.set(parsed.name, {
      name: parsed.name,
      description: parsed.config.description ?? base?.description ?? `Agent from ${file}`,
      mode: parsed.config.mode === "all" ? "all" : parsed.config.mode ?? base?.mode ?? "primary",
      model: parsed.config.model ?? base?.model,
      temperature: parsed.config.temperature ?? base?.temperature,
      maxSteps: parsed.config.maxSteps ?? base?.maxSteps ?? 80,
      prompt: parsed.prompt || base?.prompt || BUILD_PROMPT,
      tools: { ...(base?.tools ?? {}), ...(parsed.config.tools ?? {}) },
      permission: parsed.config.permission ?? base?.permission,
      hidden: parsed.config.hidden,
      builtin: false,
    });
    log.debug("agent loaded from file", { name: parsed.name, file });
  }

  return agents;
}

export function resolveAgent(agents: Map<string, AgentDefinition>, name?: string, config?: Config): AgentDefinition {
  const target = name ?? config?.default_agent ?? "build";
  const agent = agents.get(target);
  if (!agent) {
    throw new CodeAgentError("CONFIG", `Unknown agent "${target}".`, {
      hint: `Available agents: ${[...agents.keys()].sort().join(", ")}.`,
    });
  }
  if (agent.mode === "subagent" && !name) {
    return agents.get("build") ?? agent;
  }
  return agent;
}

export function primaryAgents(agents: Map<string, AgentDefinition>): AgentDefinition[] {
  return [...agents.values()].filter((agent) => agent.mode !== "subagent" && !agent.hidden).sort((a, b) => a.name.localeCompare(b.name));
}

export function subagents(agents: Map<string, AgentDefinition>): AgentDefinition[] {
  return [...agents.values()].filter((agent) => agent.mode !== "primary").sort((a, b) => a.name.localeCompare(b.name));
}

export function agentsDir(): string {
  return appPaths().agentsDir;
}
