import { flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { promptSecret } from "../prompt.js";
import { loadConfig } from "../../core/config/loader.js";
import { ProviderRegistry } from "../../core/providers/registry.js";
import {
  authFilePath,
  checkAuthFilePermissions,
  credentialSource,
  listCredentials,
  removeCredential,
  saveCredential,
  resolveApiKey,
} from "../../core/auth/store.js";
import { CodeAgentError } from "../../util/errors.js";
import { maskSecret } from "../../util/text.js";
import { BUILTIN_PROVIDERS } from "../../core/providers/registry.js";

export async function authCommand(args: Args): Promise<number> {
  const sub = args.positionals[0] ?? "list";
  const provider = args.positionals[1];
  const loaded = loadConfig({ directory: flag(args, "directory") });
  const registry = new ProviderRegistry(loaded.config);

  if (sub === "list" || sub === "ls") {
    const stored = new Map(listCredentials().map((entry) => [entry.provider, entry]));
    const rows = registry.info().map((info) => {
      const credential = stored.get(info.id);
      const source = credentialSource({
        provider: info.id,
        providerConfig: loaded.config.provider?.[info.id],
        builtinEnv: BUILTIN_PROVIDERS[info.id]?.env,
      });
      return [
        info.id,
        info.name,
        info.configured ? ui.success("yes") : ui.muted("no"),
        credential ? credential.masked : info.configured ? "env/config" : "—",
        source ?? "—",
      ];
    });
    process.stdout.write(`${table(["provider", "name", "key", "stored", "source"], rows)}\n`);
    const warnings = checkAuthFilePermissions();
    for (const warning of warnings) process.stderr.write(`${ui.warning("warning:")} ${warning}\n`);
    process.stdout.write(`${ui.muted(`credentials: ${authFilePath()}`)}\n`);
    return 0;
  }

  if (sub === "login") {
    if (!provider) {
      throw new CodeAgentError("USAGE", "Usage: ferro auth login <provider> [--key KEY]", {
        hint: `Providers: ${registry.providerIds().join(", ")}. Prefer piping the key: printf '%s' \"$KEY\" | ferro auth login ${"openai"}.`,
      });
    }
    if (!registry.providerIds().includes(provider)) {
      throw new CodeAgentError("USAGE", `Unknown provider: ${provider}`, {
        hint: "Define a custom provider in ferro.json under `provider`.",
      });
    }
    let key = flag(args, "key");
    if (!key) {
      if (process.stdin.isTTY) {
        key = await promptSecret(`API key for ${provider} (input hidden): `);
      } else {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
        key = Buffer.concat(chunks).toString("utf8").trim();
      }
    }
    if (!key) throw new CodeAgentError("USAGE", "API key is empty.");
    saveCredential(provider, key);

    const verify = registry.getProvider(provider);
    try {
      const models = await verify.listModels(AbortSignal.timeout(15_000));
      process.stderr.write(`${ui.success("✓")} key saved for ${provider} (${maskSecret(key)}); ${models.length} models available\n`);
    } catch (error) {
      process.stderr.write(
        `${ui.warning("!")} key saved for ${provider} (${maskSecret(key)}), but verification failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
    return 0;
  }

  if (sub === "logout") {
    if (!provider) throw new CodeAgentError("USAGE", "Usage: ferro auth logout <provider>");
    const removed = removeCredential(provider);
    utils(removed, provider);
    return 0;
  }

  throw new CodeAgentError("USAGE", `Unknown auth subcommand: ${sub}`, { hint: "Use: ferro auth list | login <provider> | logout <provider>" });
}

function utils(removed: boolean, provider: string): void {
  process.stderr.write(
    removed ? `${ui.success("✓")} removed stored key for ${provider}\n` : `${ui.muted(`No stored key for ${provider}.`)}\n`,
  );
}

export function authHelp(): string {
  return `Usage: ferro auth <list|login|logout> [provider] [--key KEY]

  login <provider>    Store an API key (0600) for a provider; verifies it against the provider API
  logout <provider>   Remove a stored key
  list                Show providers, credential source and masked keys

Environment variables always win over stored keys: OPENAI_API_KEY, ANTHROPIC_API_KEY,
FERRO_API_KEY_<PROVIDER> and provider-specific variables.`;
}

export { resolveApiKey };
