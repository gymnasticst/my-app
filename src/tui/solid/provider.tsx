/** @jsxImportSource @opentui/solid */
import type { ParentProps } from "solid-js";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import type { SessionStore } from "../../core/session/db.js";
import type { Route } from "../controllers/route-store.js";
import { AgentProvider } from "./context/agent.js";
import { DialogProvider } from "./context/dialog.js";
import { RouteProvider } from "./context/route.js";
import { SessionProvider } from "./context/session.js";

export interface SolidTuiProviderProps extends ParentProps {
  store: SessionStore;
  directory: string;
  agentRuntime: AgentRuntime;
  initialSessionId?: string;
  initialRoute?: Route;
}

/**
 * Composes the single shared application state tree for the Solid TUI.
 * Route, dialogs, SQLite sessions, and agent execution each retain their
 * dedicated owner while sharing one application lifetime.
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
          <AgentProvider runtime={props.agentRuntime}>
            {props.children}
          </AgentProvider>
        </SessionProvider>
      </DialogProvider>
    </RouteProvider>
  );
}
