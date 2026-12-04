import { bool, flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { loadConfig } from "../../core/config/loader.js";
import { createProviderCoreRuntime } from "../../core/providers/provider-core-runtime.js";
import { CodeAgentError } from "../../util/errors.js";

export async function modelsCommand(args: Args): Promise<number> {
  const loaded = loadConfig({ directory: flag(args, "directory") });
  const runtime = createProviderCoreRuntime({
    config: loaded.config,
    directory: flag(args, "directory") ?? process.cwd(),
    model: loaded.config.model,
  });
  const providerId = args.positionals[0];
  try {
    const integrations = await runtime.listIntegrations();
    const models = await runtime.listModels();
    if (providerId) {
      const integration = integrations.find((item) => item.id === providerId);
      if (!integration) throw new CodeAgentError("USAGE", "Unknown provider: " + providerId, { hint: "Known: " + integrations.map((item) => item.id).join(", ") });
      const available = models.filter((model) => model.providerID === providerId);
      if (bool(args, "json")) {
        process.stdout.write(JSON.stringify({ provider: providerId, available }, null, 2) + "\n");
        return 0;
      }
      const configured = new Set(Object.keys(loaded.config.provider?.[providerId]?.models ?? {}));
      const rows = available.map((model) => [model.id, configured.has(model.id) ? ui.success("configured") : "", String(model.context), String(model.output), model.tools ? "yes" : "no", model.attachment ? "yes" : "no"]);
      process.stdout.write(table(["model", "config", "context", "output", "tools", "images"], rows) + "\n");
      if (!available.length) process.stdout.write(ui.muted("No models are registered for this provider in Provider Core.") + "\n");
      return 0;
    }
    if (bool(args, "json")) {
      process.stdout.write(JSON.stringify({ providers: integrations, models }, null, 2) + "\n");
      return 0;
    }
    const providers = integrations.map((integration) => [
      integration.id,
      integration.name,
      integration.methods.map((method) => method.type).join(", ") || "—",
      integration.connections.length ? ui.success("connected") : ui.muted("not connected"),
      String(models.filter((model) => model.providerID === integration.id).length),
    ]);
    process.stdout.write(table(["provider", "name", "methods", "auth", "models"], providers) + "\n");
    if (models.length) {
      process.stdout.write("\n");
      process.stdout.write(table(["model", "context", "output", "tools", "images"], models.map((model) => [ui.accent(model.ref), String(model.context), String(model.output), model.tools ? "yes" : "no", model.attachment ? "yes" : "no"])) + "\n");
    }
    const current = loaded.config.model;
    process.stdout.write("\n" + (current ? "model: " + ui.accent(current) : ui.warning("No model configured. Set model in ca.json.")) + "\n");
    process.stdout.write(ui.muted("Provider and model information is read from Provider Core.") + "\n");
    return 0;
  } finally {
    await runtime.close();
  }
}

export function modelsHelp(): string {
  return `Usage: ca models [provider] [--refresh] [--json]

Without arguments: providers, configured models and the current model.
With a provider: live model ids from the provider's API (cached for 24h; --refresh bypasses cache).`;
}
