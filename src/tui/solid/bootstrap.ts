import type { Config } from "../../core/config/schema.js";
import type { LoadedConfig } from "../../core/config/loader.js";
import type { SessionStore } from "../../core/session/db.js";
import type { SnapshotStore } from "../../core/session/snapshots.js";
import type { ProviderRegistry } from "../../core/providers/registry.js";
import { createAgentRuntimeController } from "../controllers/agent-runtime-controller.js";
import { createPermissionQueue } from "../controllers/permission-queue.js";

/**
 * Builds the single shared CodeAgent backend consumed by the Solid TUI.
 * Rendering stays framework-specific; runtime, sessions and permissions do not.
 */
export async function createSolidTuiServices(options: {
  config: Config;
  directory: string;
  store: SessionStore;
  snapshots: SnapshotStore;
  providers: ProviderRegistry;
  loaded?: LoadedConfig;
}) {
  const permissions = createPermissionQueue();
  const runtimeController = createAgentRuntimeController();
  const runtime = await runtimeController.start({
    config: options.config,
    loaded: options.loaded,
    directory: options.directory,
    store: options.store,
    snapshots: options.snapshots,
    providers: options.providers,
    ask: (request) => permissions.enqueue(request),
  });

  if (!runtime) throw new Error("Agent runtime did not start.");

  return {
    runtime,
    permissionQueue: permissions,
    async dispose() {
      permissions.denyAll();
      await runtimeController.stop({ store: false });
    },
  };
}
