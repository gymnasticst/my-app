import { runCommand } from "./process.js";

export interface GitInfo {
  isRepo: boolean;
  root?: string;
  branch?: string;
  status?: string;
  changedFiles?: string[];
  recentCommits?: string[];
}

export async function git(directory: string, args: string[], timeoutMs = 15_000) {
  return runCommand({
    command: `git ${args.map(shellQuote).join(" ")}`,
    cwd: directory,
    timeoutMs,
    env: { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  });
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export async function getGitInfo(directory: string): Promise<GitInfo> {
  const root = await git(directory, ["rev-parse", "--show-toplevel"], 5000);
  if (root.exitCode !== 0) return { isRepo: false };
  const repo = root.stdout.trim();
  const [branch, status, log] = await Promise.all([
    git(repo, ["rev-parse", "--abbrev-ref", "HEAD"], 5000),
    git(repo, ["status", "--porcelain=v1", "--untracked-files=normal"], 5000),
    git(repo, ["log", "--oneline", "-5", "--no-decorate"], 5000),
  ]);
  const statusText = status.exitCode === 0 ? status.stdout.trim() : "";
  return {
    isRepo: true,
    root: repo,
    branch: branch.exitCode === 0 ? branch.stdout.trim() : undefined,
    status: statusText || "clean",
    changedFiles: statusText
      ? statusText
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => line.slice(3).trim())
      : [],
    recentCommits:
      log.exitCode === 0 ? log.stdout.split(/\r?\n/).filter(Boolean) : [],
  };
}

export async function gitDiffStat(directory: string): Promise<string> {
  const result = await git(directory, ["diff", "--stat"], 10_000);
  return result.exitCode === 0 ? result.stdout.trim() : "";
}

export interface Worktree {
  path: string;
  branch?: string;
  head?: string;
}

export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const result = await git(repo, ["worktree", "list", "--porcelain"], 10_000);
  if (result.exitCode !== 0) return [];
  const items: Worktree[] = [];
  let current: Worktree | undefined;
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      if (current) items.push(current);
      current = { path: line.slice(9).trim() };
    } else if (line.startsWith("branch ") && current) {
      current.branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
    } else if (line.startsWith("HEAD ") && current) {
      current.head = line.slice(5).trim();
    }
  }
  if (current) items.push(current);
  return items;
}
