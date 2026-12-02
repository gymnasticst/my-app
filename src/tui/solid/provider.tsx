import type { JSX, ParentProps } from "solid-js";
import { createComponent } from "@opentui/solid";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import type { SessionStore } from "../../core/session/db.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import { AgentProvider } from "./context/agent.js";
import { DialogProvider } from "./context/dialog.js";
import { PermissionProvider } from "./context/permission.js";
import { RouteProvider } from "./context/route.js";
import { SessionProvider } from "./context/session.js";
import type { Route } from "../controllers/route-store.js";

export interface SolidTuiProviderProps extends ParentProps {
  store: SessionStore;
  directory: string;
  agentRuntime: AgentRuntime;
  permissionQueue: PermissionQueue;
  initialSessionId?: string;
  initialRoute?: Route;
}

export function SolidTuiProvider(props: SolidTuiProviderProps) {
  return createComponent(RouteProvider, {
    initialRoute: props.initialRoute,
    get children() {
      return createComponent(DialogProvider, {
        get children() {
          return createComponent(SessionProvider, {
            store: props.store,
            directory: props.directory,
            initialSessionId: props.initialSessionId,
            get children() {
              return createComponent(PermissionProvider, {
                queue: props.permissionQueue,
                get children() {
                  return createComponent(AgentProvider, {
                    runtime: props.agentRuntime,
                    get children() {
                      return props.children;
                    },
                  }) as unknown as JSX.Element;
                },
              }) as unknown as JSX.Element;
            },
          }) as unknown as JSX.Element;
        },
      }) as unknown as JSX.Element;
    },
  }) as unknown as JSX.Element;
}
