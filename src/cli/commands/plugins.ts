import { flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { listProjectPlugins, revokeProjectPlugin, trustProjectPlugin } from "../../core/plugin/trust.js";
import { resolveDirectory } from "../util.js";
import { CodeAgentError } from "../../util/errors.js";

export function pluginsCommand(args: Args): number {
  const subcommand = args.positionals[0] ?? "list";
  const directory = resolveDirectory(flag(args, "directory"));

  if (subcommand === "list" || subcommand === "ls") {
    const plugins = listProjectPlugins(directory);
    if (!plugins.length) {
      process.stdout.write(ui.muted("No project-local plugins found in .ca/plugins/.") + "\n");
      return 0;
    }
    process.stdout.write(table(
      ["plugin", "trust", "canonical path"],
      plugins.map((plugin) => [
        plugin.name,
        plugin.blockedReason ? ui.error("blocked") : plugin.trusted ? ui.success("trusted") : ui.warning("untrusted"),
        plugin.path + (plugin.blockedReason ? "\n" + ui.muted(plugin.blockedReason) : ""),
      ]),
    ) + "\n");
    return 0;
  }

  const name = args.positionals[1];
  if (!name) throw new CodeAgentError("USAGE", "Usage: ca plugins trust <name> | revoke <name> | list");

  if (subcommand === "trust" || subcommand === "approve") {
    const candidate = listProjectPlugins(directory).find((plugin) => plugin.name === name);
    if (!candidate) throw new CodeAgentError("USAGE", "Project plugin not found: " + name);
    if (candidate.blockedReason || !candidate.sha256) {
      throw new CodeAgentError("PERMISSION", "Cannot trust " + name + ": " + (candidate.blockedReason ?? "invalid plugin file"));
    }
    process.stdout.write(
      "Review this project plugin before approving it:\n" +
      "  name: " + candidate.name + "\n" +
      "  canonical path: " + candidate.path + "\n" +
      "  SHA-256: " + candidate.sha256 + "\n" +
      "  scope: this project and this exact file content\n",
    );
    const approved = trustProjectPlugin(directory, name);
    process.stdout.write(ui.success("Trusted " + approved.name + ". Restart CodeAgent to load it.") + "\n");
    return 0;
  }

  if (subcommand === "revoke" || subcommand === "untrust") {
    const revoked = revokeProjectPlugin(directory, name);
    process.stdout.write(
      revoked
        ? ui.success("Revoked trust for " + name + ". It will not execute in subsequent runtimes.") + "\n"
        : ui.muted("No trust record found for " + name + " in this project.") + "\n",
    );
    return 0;
  }

  throw new CodeAgentError("USAGE", "Unknown plugins subcommand: " + subcommand, {
    hint: "Use: ca plugins list | trust <name> | revoke <name>",
  });
}

export function pluginsHelp(): string {
  return "Usage: ca plugins <list|trust|revoke> [name]\n\n" +
    "  list                 Show project plugins, trust status and canonical paths\n" +
    "  trust <name>         Approve one exact plugin path and SHA-256 for this project\n" +
    "  revoke <name>        Revoke the project's trust decision\n\n" +
    "Project-local JavaScript is never imported until explicitly trusted. User-global\n" +
    "plugins in the CodeAgent config directory remain trusted as user-installed code.\n" +
    "A content or canonical-path change invalidates project trust.";
}
