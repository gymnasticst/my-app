import type { Config } from "../core/config/schema.js";
import type { SessionStore } from "../core/session/db.js";
import type { SnapshotStore } from "../core/session/snapshots.js";
import type { ProviderRegistry } from "../core/providers/registry.js";
import type { AgentDefinition } from "../core/agent/agents.js";
import type { UpdateCheckResult } from "../util/update-check.js";
import type { GitInfo } from "../util/git.js";

/**
 * Framework-neutral boundary between the TUI presentation and CodeAgent's
 * existing application services. React and SolidJS shells consume this same
 * contract; neither shell owns or recreates the agent backend.
 */
export interface TuiRuntime {
  directory: string;
  config: Config;
  store: SessionStore;
  snapshots: SnapshotStore;
  providers: ProviderRegistry;
  agents: Map<string, AgentDefinition>;
  initialSessionId?: string;
  initialModel?: string;
  initialAgent: string;
  initialTheme: string;
  git: GitInfo;
  updateCheck?: Promise<UpdateCheckResult | undefined>;
}
