import { join, resolve } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { bool, flag, type Args } from "../args.js";
import { table, ui } from "../format.js";
import { resolveDirectory } from "../util.js";
import { confirm } from "../prompt.js";
import { getGitInfo, git, listWorktrees } from "../../util/git.js";
import { appPaths, projectName } from "../../util/paths.js";
import { CodeAgentError } from "../../util/errors.js";

export async function worktreeCommand(args: Args): Promise<number> {
  const sub = args.positionals[0] ?? "list";
  const directory = resolveDirectory(flag(args, "directory"));
  const info = await getGitInfo(directory);
  if (!info.isRepo || !info.root) throw new CodeAgentError("USAGE", `${directory} is not a git repository.`);

  if (sub === "list" || sub === "ls") {
    const worktrees = await listWorktrees(info.root);
    if (bool(args, "json")) {
      process.stdout.write(`${JSON.stringify(worktrees, null, 2)}\n`);
      return 0;
    }
    process.stdout.write(
      `${table(
        ["path", "branch", "head"],
        worktrees.map((worktree) => [worktree.path, worktree.branch ?? "(detached)", worktree.head?.slice(0, 10) ?? ""]),
      )}\n`,
    );
    return 0;
  }

  if (sub === "add" || sub === "new") {
    const branch = args.positionals[1];
    if (!branch) throw new CodeAgentError("USAGE", "Usage: ferro worktree add <branch> [path]");
    const target = resolve(
      directory,
      args.positionals[2] ?? join(appPaths().worktreeDir, projectName(info.root), branch.replace(/[^a-zA-Z0-9._-]/g, "-")),
    );
    if (existsSync(target)) throw new CodeAgentError("USAGE", `Path already exists: ${target}`);
    mkdirSync(join(target, ".."), { recursive: true });
    const exists = await git(info.root, ["rev-parse", "--verify", `refs/heads/${branch}`], 10_000);
    const result =
      exists.exitCode === 0
        ? await git(info.root, ["worktree", "add", target, branch], 120_000)
        : await git(info.root, ["worktree", "add", "-b", branch, target], 120_000);
    if (result.exitCode !== 0) {
      throw new CodeAgentError("IO", `git worktree add failed: ${(result.stderr || result.stdout).trim()}`);
    }
    process.stderr.write(`${ui.success("✓")} worktree ${branch} at ${target}\n`);
    process.stdout.write(`${target}\n`);
    return 0;
  }

  if (sub === "remove" || sub === "rm") {
    const target = args.positionals[1];
    if (!target) throw new CodeAgentError("USAGE", "Usage: ferro worktree remove <path> [--force]");
    const absolute = resolve(directory, target);
    if (!bool(args, "yes")) {
      const confirmed = await confirm(`Remove worktree ${absolute}?`);
      if (!confirmed) return 1;
    }
    const result = await git(info.root, ["worktree", "remove", ...(bool(args, "force") ? ["--force"] : []), absolute], 60_000);
    if (result.exitCode !== 0) throw new CodeAgentError("IO", `git worktree remove failed: ${(result.stderr || result.stdout).trim()}`);
    process.stderr.write(`${ui.success("✓")} removed ${absolute}\n`);
    return 0;
  }

  throw new CodeAgentError("USAGE", `Unknown worktree subcommand: ${sub}`, {
    hint: "Use: ferro worktree list | add <branch> [path] | remove <path>",
  });
}

export function worktreeHelp(): string {
  return `Usage: ferro worktree <list|add|remove>

  list                     List git worktrees
  add <branch> [path]      Create a worktree (default under the Ferro data dir)
  remove <path> [--force]  Remove a worktree

Worktrees let you run a second Ferro session on the same repository without
touching your current checkout.`;
}
