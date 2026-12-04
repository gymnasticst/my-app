import { flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { promptSecret } from "../prompt.js";
import { loadConfig } from "../../core/config/loader.js";
import { createProviderCoreRuntime } from "../../core/providers/provider-core-runtime.js";
import { resolveApiKey } from "../../core/auth/store.js";
import { CodeAgentError } from "../../util/errors.js";

export async function authCommand(args: Args): Promise<number> {
  const sub = args.positionals[0] ?? "list";
  const provider = args.positionals[1];
  const loaded = loadConfig({ directory: flag(args, "directory") });
  const runtime = createProviderCoreRuntime({
    config: loaded.config,
    directory: flag(args, "directory") ?? process.cwd(),
    model: loaded.config.model,
  });
  try {
    const integrations = await runtime.listIntegrations();
    if (sub === "list" || sub === "ls") {
      const rows = integrations.map((integration) => {
        const credentials = integration.connections.filter((connection) => connection.type === "credential");
        const env = integration.connections.filter((connection) => connection.type === "env");
        const sources = [
          ...credentials.map((connection) => connection.method + ":" + connection.label),
          ...env.map((connection) => "env:" + connection.name),
        ];
        return [integration.id, integration.name, credentials.length || env.length ? ui.success("yes") : ui.muted("no"), sources.join(", ") || "—", integration.methods.map((method) => method.type).join(", ") || "—"];
      });
      process.stdout.write(table(["provider", "name", "connected", "credential source", "methods"], rows) + "\n");
      return 0;
    }
    if (sub === "login") {
      if (!provider) throw new CodeAgentError("USAGE", "Usage: ca auth login <provider> [--key KEY]", { hint: "Providers: " + integrations.map((item) => item.id).join(", ") + ". Pipe a key with stdin or pass --key." });
      if (!integrations.some((integration) => integration.id === provider)) throw new CodeAgentError("USAGE", "Unknown provider: " + provider, { hint: "Define a custom provider in ca.json under provider." });
      let key = flag(args, "key");
      if (!key) {
        if (process.stdin.isTTY) key = await promptSecret("API key for " + provider + " (input hidden): ");
        else {
          const chunks: Buffer[] = [];
          for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
          key = Buffer.concat(chunks).toString("utf8").trim();
        }
      }
      if (!key?.trim()) throw new CodeAgentError("USAGE", "API key is empty.");
      await runtime.saveKey(provider, key);
      const available = await runtime.listModels(provider);
      process.stderr.write(ui.success("✓") + " credential saved for " + provider + "; " + available.length + " models in Provider Core catalog\n");
      return 0;
    }
    if (sub === "logout") {
      if (!provider) throw new CodeAgentError("USAGE", "Usage: ca auth logout <provider>");
      utils(await runtime.disconnect(provider), provider);
      return 0;
    }
    throw new CodeAgentError("USAGE", "Unknown auth subcommand: " + sub, { hint: "Use: ca auth list | login <provider> | logout <provider>" });
  } finally {
    await runtime.close();
  }
}

function utils(removed: boolean, provider: string): void {
  process.stderr.write(
    removed ? `${ui.success("✓")} removed stored key for ${provider}\n` : `${ui.muted(`No stored key for ${provider}.`)}\n`,
  );
}

export function authHelp(): string {
  return `Usage: ca auth <list|login|logout> [provider] [--key KEY]

  login <provider>    Store an API key (0600) for a provider; verifies it against the provider API
  logout <provider>   Remove a stored key
  list                Show providers, credential source and masked keys

Environment variables always win over stored keys: OPENAI_API_KEY, ANTHROPIC_API_KEY,
CODEAGENT_API_KEY_<PROVIDER> and provider-specific variables.`;
}

export { resolveApiKey };
