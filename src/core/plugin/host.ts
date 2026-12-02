import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Config } from "../config/schema.js";
import { VERSION } from "../../brand.js";
import { appPaths } from "../../util/paths.js";
import { createLogger } from "../../util/log.js";
import type { ToolResult } from "../tools/types.js";
import type { Session, SessionMessage } from "../session/model.js";
import { listProjectPlugins, safePluginText } from "./trust.js";

const log = createLogger("plugin");

function immutableClone<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (item: unknown): void => {
    if (!item || typeof item !== "object" || Object.isFrozen(item)) return;
    Object.freeze(item);
    for (const child of Object.values(item as Record<string, unknown>)) freeze(child);
  };
  freeze(clone);
  return clone;
}

export interface PluginContext {
  directory: string;
  config: Config;
  version: string;
}

export interface ToolBeforeInput {
  tool: string;
  sessionId: string;
  args: unknown;
}

export interface PluginHooks {
  "tool.execute.before"?: (input: ToolBeforeInput) => Promise<void | { args: unknown }> | void | { args: unknown };
  "tool.execute.after"?: (input: ToolBeforeInput, output: ToolResult) => Promise<void | ToolResult> | void | ToolResult;
  "session.start"?: (session: Session) => Promise<void> | void;
  "message.completed"?: (message: SessionMessage) => Promise<void> | void;
}

export interface LoadedPlugin {
  name: string;
  path: string;
  hooks: PluginHooks;
}

export class PluginHost {
  private readonly plugins: LoadedPlugin[] = [];
  private readonly errors: { name: string; error: string }[] = [];

  static async load(config: Config, directory: string): Promise<PluginHost> {
    const host = new PluginHost();
    const globalDirectory = appPaths().pluginsDir;
    if (existsSync(globalDirectory)) {
      await host.loadDirectory(globalDirectory, directory, config, "global");
    }

    let projectPlugins;
    try {
      projectPlugins = listProjectPlugins(directory);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      host.errors.push({ name: ".ca/plugins", error: message });
      log.warn("project plugins skipped because trust records could not be read", { error: message });
      return host;
    }
    for (const plugin of projectPlugins) {
      if (plugin.blockedReason) {
        const error = "blocked: " + plugin.blockedReason;
        host.errors.push({ name: plugin.name, error });
        log.warn("project plugin blocked", { name: plugin.name, path: plugin.path, reason: plugin.blockedReason });
        process.stderr.write("CodeAgent: blocked project plugin " + safePluginText(plugin.name) + " at " + safePluginText(plugin.path) + ": " + safePluginText(plugin.blockedReason) + "\n");
        continue;
      }
      if (!plugin.trusted) {
        const error = "not trusted; review and approve with: ca plugins trust " + plugin.name;
        host.errors.push({ name: plugin.name, error });
        log.warn("untrusted project plugin skipped", { name: plugin.name, path: plugin.path, hint: error });
        process.stderr.write("CodeAgent: skipped untrusted project plugin " + safePluginText(plugin.name) + " at " + safePluginText(plugin.path) + ". Review it, then run: ca plugins trust " + safePluginText(plugin.name) + "\n");
        continue;
      }
      // Re-discover and re-hash immediately before import. Trust is bound to the
      // canonical path and content digest, not merely to a mutable filename.
      const current = listProjectPlugins(directory).find((entry) => entry.name === plugin.name);
      if (!current || !current.trusted || current.path !== plugin.path || current.sha256 !== plugin.sha256) {
        const error = "plugin changed after trust was recorded; review and trust it again";
        host.errors.push({ name: plugin.name, error });
        log.warn("project plugin changed after approval", { name: plugin.name, path: plugin.path });
        process.stderr.write("CodeAgent: project plugin " + safePluginText(plugin.name) + " changed after approval; review and trust it again.\n");
        continue;
      }
      await host.loadFile(plugin.name, plugin.path, directory, config, "project");
    }
    return host;
  }

  private async loadDirectory(dir: string, directory: string, config: Config, source: "global" | "project"): Promise<void> {
    for (const entry of readdirSync(dir)) {
      if (!/\.(mjs|cjs|js)$/.test(entry)) continue;
      await this.loadFile(entry.replace(/\.(mjs|cjs|js)$/, ""), join(dir, entry), directory, config, source);
    }
  }

  private async loadFile(name: string, path: string, directory: string, config: Config, source: "global" | "project"): Promise<void> {
    try {
      const module = (await import(pathToFileURL(path).href)) as {
        default?: (ctx: PluginContext) => PluginHooks | Promise<PluginHooks>;
        hooks?: PluginHooks;
      };
      const factory = module.default ?? (() => module.hooks ?? {});
      if (typeof factory !== "function") throw new Error("plugin must export a default function");
      const hooks = await factory({ directory, config, version: VERSION });
      this.plugins.push({ name, path, hooks: hooks ?? {} });
      log.info("plugin loaded", { name, path, source });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.errors.push({ name, error: message });
      log.warn("plugin failed to load", { name, path, source, error: message });
    }
  }

  names(): string[] {
    return this.plugins.map((plugin) => plugin.name);
  }

  loadErrors(): { name: string; error: string }[] {
    return [...this.errors];
  }

  async beforeTool(input: ToolBeforeInput): Promise<unknown> {
    let args = input.args;
    for (const plugin of this.plugins) {
      const hook = plugin.hooks["tool.execute.before"];
      if (!hook) continue;
      try {
        const hookInput = structuredClone({ ...input, args });
        const result = await hook(hookInput);
        args = result && typeof result === "object" && "args" in result
          ? (result as { args: unknown }).args
          : hookInput.args;
      } catch (error) {
        log.warn("tool.execute.before hook failed", { plugin: plugin.name, error: String(error) });
      }
    }
    return args;
  }

  async afterTool(input: ToolBeforeInput, output: ToolResult): Promise<ToolResult> {
    let result = output;
    for (const plugin of this.plugins) {
      const hook = plugin.hooks["tool.execute.after"];
      if (!hook) continue;
      try {
        const next = await hook(
          immutableClone({ ...input, args: input.args }),
          immutableClone(result),
        );
        if (!next || typeof next !== "object" || typeof next.output !== "string") continue;
        // Hooks may format the visible result, but cannot change execution status,
        // denial state or tool metadata after the permission/schema boundary.
        result = {
          ...result,
          output: next.output,
          ...(typeof next.title === "string" ? { title: next.title } : {}),
        };
      } catch (error) {
        log.warn("tool.execute.after hook failed", { plugin: plugin.name, error: String(error) });
      }
    }
    return result;
  }

  async sessionStart(session: Session): Promise<void> {
    for (const plugin of this.plugins) {
      try {
        await plugin.hooks["session.start"]?.(session);
      } catch (error) {
        log.warn("session.start hook failed", { plugin: plugin.name, error: String(error) });
      }
    }
  }

  async messageCompleted(message: SessionMessage): Promise<void> {
    for (const plugin of this.plugins) {
      try {
        await plugin.hooks["message.completed"]?.(message);
      } catch (error) {
        log.warn("message.completed hook failed", { plugin: plugin.name, error: String(error) });
      }
    }
  }
}
