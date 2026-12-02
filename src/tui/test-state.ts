import { appendFileSync } from "node:fs";

/**
 * Minimal integration-test seam for real-PTY coverage.
 * Records only structural state (never prompt text or raw key sequences).
 */
export function recordTuiTestState(event: string, details: Record<string, number | string | boolean> = {}): void {
  const path = process.env.CODEAGENT_TUI_TEST_STATE;
  if (!path) return;
  appendFileSync(path, JSON.stringify({ event, ...details }) + "\n", { mode: 0o600 });
}
