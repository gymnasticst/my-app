import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Config } from "../config/schema.js";
import { appPaths } from "../../util/paths.js";
import { createLogger } from "../../util/log.js";
import type { ToolResult } from "../tools/types.js";
import type { Session, SessionMessage } from "../session/model.js";

const log = createLogger("plugin");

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
    const dirs = [appPaths().pluginsDir, join(directory, ".ferro", "plugins")];
    for (const dir of dirs) {
      if (!existsSync(dir)) continue;
      for (const entry of readdirSync(dir)) {
        if (!/\.(mjs|cjs|js)$/.test(entry)) continue;
        const path = join(dir, entry);
        const name = entry.replace(/\.(mjs|cjs|js)$/, "");
        try {
          const module = (await import(pathToFileURL(path).href)) as {
            default?: (ctx: PluginContext) => PluginHooks | Promise<PluginHooks>;
            hooks?: PluginHooks;
          };
          const factory = module.default ?? (() => module.hooks ?? {});
          if (typeof factory !== "function") throw new Error("plugin must export a default function");
          const hooks = await factory({ directory, config, version: "0.1.0" });
          host.plugins.push({ name, path, hooks: hooks ?? {} });
          log.info("plugin loaded", { name, path });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          host.errors.push({ name, error: message });
          log.warn("plugin failed to load", { name, path, error: message });
        }
      }
    }
    return host;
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
        const result = await hook({ ...input, args });
        if (result && typeof result === "object" && "args" in result) args = (result as { args: unknown }).args;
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
        const next = await hook({ ...input, args: input.args }, result);
        if (next && typeof next === "object" && "output" in next) result = next as ToolResult;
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
