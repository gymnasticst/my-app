import { bool, flag, type Args } from "../args.js";
import { confirm } from "../prompt.js";
import { table, ui } from "../format.js";
import { listProjectPlugins, revokeProjectPlugin, safePluginText, trustProjectPlugin } from "../../core/plugin/trust.js";
import { resolveDirectory } from "../util.js";
import { CodeAgentError } from "../../util/errors.js";

export async function pluginsCommand(args: Args): Promise<number> {
  const subcommand = args.positionals[0] ?? "list";
  const directory = resolveDirectory(flag(args, "directory"));

  if (subcommand === "list" || subcommand === "ls") {
    const plugins = listProjectPlugins(directory);
    if (!plugins.length) {
      process.stdout.write(ui.muted("No project-local plugins found in .ca/plugins/.") + "\n");
      return 0;
    }
    process.stdout.write(table(
      ["plugin", "trust", "SHA-256", "canonical path"],
      plugins.map((plugin) => [
        safePluginText(plugin.name),
        plugin.blockedReason ? ui.error("blocked") : plugin.trusted ? ui.success("trusted") : ui.warning("untrusted"),
        plugin.sha256 ?? "—",
        safePluginText(plugin.path) + (plugin.blockedReason ? "\n" + ui.muted(safePluginText(plugin.blockedReason)) : ""),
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
      "  name: " + safePluginText(candidate.name) + "\n" +
      "  canonical path: " + safePluginText(candidate.path) + "\n" +
      "  SHA-256: " + candidate.sha256 + "\n" +
      "  scope: this project and this exact file content\n",
    );
    if (process.stdin.isTTY) {
      const approvedByUser = await confirm("Trust this exact plugin file?");
      if (!approvedByUser) {
        process.stdout.write(ui.muted("Approval cancelled; plugin remains untrusted.") + "\n");
        return 1;
      }
    } else if (!bool(args, "yes")) {
      process.stdout.write(ui.warning("No trust decision recorded. After reviewing the path and digest, repeat with --yes.") + "\n");
      return 2;
    }
    const approved = trustProjectPlugin(directory, name, { path: candidate.path, sha256: candidate.sha256 });
    process.stdout.write(ui.success("Trusted " + safePluginText(approved.name) + ". Restart CodeAgent to load it.") + "\n");
    return 0;
  }

  if (subcommand === "revoke" || subcommand === "untrust") {
    const revoked = revokeProjectPlugin(directory, name);
    process.stdout.write(
      revoked
        ? ui.success("Revoked trust for " + safePluginText(name) + ". It will not execute in subsequent runtimes.") + "\n"
        : ui.muted("No trust record found for " + safePluginText(name) + " in this project.") + "\n",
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
    "  trust <name> [--yes] Approve one exact plugin path and SHA-256 for this project\n" +
    "  revoke <name>        Revoke the project's trust decision\n\n" +
    "Project-local JavaScript is never imported until explicitly trusted. User-global\n" +
    "plugins in the CodeAgent config directory remain trusted as user-installed code.\n" +
    "A content or canonical-path change invalidates project trust. Non-interactive trust requires --yes.";
}
