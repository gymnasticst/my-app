/** @jsxImportSource @opentui/solid */
import type { ParentProps } from "solid-js";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import type { SessionStore } from "../../core/session/db.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import type { Route } from "../controllers/route-store.js";
import { AgentProvider } from "./context/agent.js";
import { DialogProvider } from "./context/dialog.js";
import { PermissionProvider } from "./context/permission.js";
import { RouteProvider } from "./context/route.js";
import { SessionProvider } from "./context/session.js";

export interface SolidTuiProviderProps extends ParentProps {
  store: SessionStore;
  directory: string;
  agentRuntime: AgentRuntime;
  permissionQueue: PermissionQueue;
  initialSessionId?: string;
  initialRoute?: Route;
}

/**
 * Composes the single shared application state tree for the Solid TUI.
 * Route, dialogs, SQLite sessions, agent execution, and permission decisions
 * each retain dedicated owners within one application lifetime.
 */
export function SolidTuiProvider(props: SolidTuiProviderProps) {
  return (
    <RouteProvider initialRoute={props.initialRoute}>
      <DialogProvider>
        <SessionProvider
          store={props.store}
          directory={props.directory}
          initialSessionId={props.initialSessionId}
        >
          <PermissionProvider queue={props.permissionQueue}>
            <AgentProvider runtime={props.agentRuntime}>
              {() => props.children}
            </AgentProvider>
          </PermissionProvider>
        </SessionProvider>
      </DialogProvider>
    </RouteProvider>
  );
}
