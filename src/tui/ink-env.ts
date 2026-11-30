// Ink picks its renderer when the module loads: with CI set it only prints
// static output, which leaves an interactive TUI blank even on a real
// terminal. Import this module before "ink" so a TTY always gets the
// interactive renderer, then restore the variable for child processes.

const interactive = Boolean(process.stdout.isTTY && process.stdin.isTTY);
const inheritedCi = process.env.CI;

if (interactive && inheritedCi !== undefined) delete process.env.CI;

export function restoreCiEnv(): void {
  if (interactive && inheritedCi !== undefined && process.env.CI === undefined) {
    process.env.CI = inheritedCi;
  }
}
