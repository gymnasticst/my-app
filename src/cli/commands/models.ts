import { bool, flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { loadConfig } from "../../core/config/loader.js";
import { ProviderRegistry, DEFAULT_CONTEXT, DEFAULT_OUTPUT } from "../../core/providers/registry.js";
import { CodeAgentError } from "../../util/errors.js";

export async function modelsCommand(args: Args): Promise<number> {
  const loaded = loadConfig({ directory: flag(args, "directory") });
  const registry = new ProviderRegistry(loaded.config);
  const providerId = args.positionals[0];
  const refresh = bool(args, "refresh");

  if (providerId) {
    const info = registry.info().find((item) => item.id === providerId);
    if (!info) throw new CodeAgentError("USAGE", `Unknown provider: ${providerId}`, { hint: `Known: ${registry.providerIds().join(", ")}` });
    const configured = registry.configuredModels().filter((model) => model.provider === providerId);
    let live: string[] = [];
    try {
      const cached = registry.cachedModels(providerId);
      if (cached && !refresh) live = cached.models;
      else live = await registry.listModels(providerId, { refresh });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!configured.length) throw error;
      process.stderr.write(`${ui.warning("warning:")} could not list models from ${providerId}: ${message}\n`);
      if (cached(registry, providerId)) live = registry.cachedModels(providerId)!.models;
    }
    if (bool(args, "json")) {
      process.stdout.write(`${JSON.stringify({ provider: providerId, configured, available: live }, null, 2)}\n`);
      return 0;
    }
    const rows = live.map((model) => [
      model,
      configured.some((item) => item.id === model) ? ui.success("configured") : "",
      configured.find((item) => item.id === model)?.contextLimit.toString() ?? "",
    ]);
    process.stdout.write(`${table(["model", "config", "context"], rows)}\n`);
    if (!live.length) {
      process.stdout.write(
        `${ui.muted("No models returned. Add models under provider." + providerId + ".models in ferro.json, or run with --refresh.")}\n`,
      );
    }
    return 0;
  }

  if (bool(args, "json")) {
    process.stdout.write(`${JSON.stringify({ providers: registry.info(), models: registry.configuredModels() }, null, 2)}\n`);
    return 0;
  }

  const infos = registry.info();
  const providers = infos.map((info) => [
    info.id,
    info.name,
    info.api,
    info.configured ? ui.success("key") : ui.muted("no key"),
    info.models.length ? String(info.models.length) : "—",
    info.builtin ? "" : "custom",
  ]);
  process.stdout.write(`${table(["provider", "name", "api", "auth", "models", "kind"], providers)}\n`);

  const configured = registry.configuredModels();
  if (configured.length) {
    process.stdout.write("\n");
    process.stdout.write(
      `${table(
        ["model", "context", "output", "reasoning"],
        configured.map((model) => [
          ui.accent(model.ref),
          String(model.contextLimit),
          String(model.outputLimit),
          model.reasoning ? "yes" : "no",
        ]),
      )}\n`,
    );
  }
  const current = loaded.config.model;
  process.stdout.write(
    `\n${current ? `model: ${ui.accent(current)}` : ui.warning("No model configured. Set `model` in ferro.json.")}\n`,
  );
  process.stdout.write(
    `${ui.muted(`Defaults for unconfigured limits: context ${DEFAULT_CONTEXT}, output ${DEFAULT_OUTPUT}.`)}\n`,
  );
  process.stdout.write(`${ui.muted("List a provider's live models: ferro models openai --refresh")}\n`);
  return 0;
}

function cached(registry: ProviderRegistry, providerId: string): boolean {
  return Boolean(registry.cachedModels(providerId));
}

export function modelsHelp(): string {
  return `Usage: ferro models [provider] [--refresh] [--json]

Without arguments: providers, configured models and the current model.
With a provider: live model ids from the provider's API (cached for 24h; --refresh bypasses cache).`;
}
