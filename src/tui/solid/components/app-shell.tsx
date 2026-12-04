/** @jsxImportSource @opentui/solid */
import type { Accessor, JSX } from "solid-js";
import { Show } from "solid-js";
import type { PermissionAnswer, PermissionRequest } from "../../../core/permission/engine.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { ProviderCoreRuntime } from "../../../core/providers/provider-core-runtime.js";
import type { Config } from "../../../core/config/schema.js";
import type { DialogItem, DialogState } from "../context/dialog.js";
import type { ViewLine } from "../../viewport.js";
import { useTuiState } from "../context/tui-state.js";
import { useSession } from "../context/session.js";
import type { SessionTabItem } from "./session-tabs.js";
import { DialogHost } from "./dialog-host.js";
import { PermissionPrompt } from "./permission-prompt.js";
import { QueueIndicator } from "./queue-indicator.js";
import { StatusBar } from "./status-bar.js";
import { SessionTabsBar } from "./session-tabs.js";
import { RouteHost } from "./route-host.js";

export interface TuiAppShellProps {
  width: number;
  height: number;
  directory: string;
  openTabs: Accessor<readonly SessionTabItem[]>;
  transcript: Accessor<readonly ViewLine[]>;
  findQuery: string;
  shellMode: boolean;
  permissionRequest: Accessor<PermissionRequest | undefined>;
  homeComposer: (props: { width: number; placeholder: string }) => JSX.Element;
  homeShellMode: boolean;
  sessionComposer: (props: { width: number }) => JSX.Element;
  contentHeight: number;
  onScrollHeightChange: (height: number) => void;
  canReopen: boolean;
  providers: ProviderRegistry;
  providerCore?: ProviderCoreRuntime;
  config: Config;
  onSelectSession(id: string): void;
  onSelectModel(): void;
  onSelectAgent(): void;
  onCancel(): void;
  onClearQueue(): void;
  onPermissionAnswer(answer: PermissionAnswer): void;
  onCompletionSelect(index: number): void;
  onDialogSelect(state: DialogState, item: DialogItem): void;
  onAuthCancel(): void;
  onNewSession(): void;
  onCloseSession(id: string): void;
  onMoveSession(id: string, index: number): void;
  onReopenSession(): void;
  onSidebarWidthChange(width: number): void;
}

export function TuiAppShell(props: TuiAppShellProps) {
  const state = useTuiState();
  const session = useSession();
  const colors = () => state.theme().colors;

  return (
    <box flexDirection="column" height={props.height} backgroundColor={colors().bg}>
      <SessionTabsBar
        sessions={props.openTabs()}
        activeSessionId={session.activeSession?.id}
        width={props.width}
        colors={colors()}
        onSelect={props.onSelectSession}
        onClose={props.onCloseSession}
        onMove={props.onMoveSession}
        canReopen={props.canReopen}
        onReopen={props.onReopenSession}
        onNew={props.onNewSession}
      />
      <RouteHost
        height={props.contentHeight}
        width={props.width}
        directory={props.directory}
        colors={colors()}
        homeComposer={props.homeComposer}
        homeShellMode={props.homeShellMode}
        sessionComposer={props.sessionComposer}
        onCompletionSelect={props.onCompletionSelect}
        onSidebarWidthChange={props.onSidebarWidthChange}
        transcript={props.transcript}
        findQuery={props.findQuery}
        onScrollHeightChange={props.onScrollHeightChange}
      />
      <Show when={state.error()}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={colors().error} wrapMode="none" truncate>{state.error()}</text>
        </box>
      </Show>
      <Show when={state.notice()}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={colors().success} wrapMode="none" truncate>{state.notice()}</text>
        </box>
      </Show>
      <PermissionPrompt request={props.permissionRequest} colors={colors()} onAnswer={props.onPermissionAnswer} />
      <DialogHost
        colors={colors()}
        height={18}
        authProvider={state.authProvider()}
        secret={state.secretInput()}
        providers={props.providers}
        providerCore={props.providerCore}
        config={props.config}
        selectedModel={state.model()}
        setSecret={state.setSecretInput}
        setError={state.setError}
        setNotice={state.setNotice}
        onAuthCancel={props.onAuthCancel}
        onSelect={props.onDialogSelect}
      />
      <Show when={state.attachments().length > 0}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={colors().dim} wrapMode="none" truncate>Attachments: {state.attachments().join(", ")}</text>
        </box>
      </Show>
      <QueueIndicator count={state.queuedPrompts().length} colors={colors()} onClear={props.onClearQueue} />
      <box height={1} paddingLeft={1} paddingRight={1}>
        <StatusBar
          busy={state.busy()}
          shellMode={props.shellMode}
          activity={state.activity()}
          agent={state.agentName()}
          model={state.model()}
          goal={state.goal()}
          colors={colors()}
          onCancel={props.onCancel}
          onSelectAgent={props.onSelectAgent}
          onSelectModel={props.onSelectModel}
        />
      </box>
    </box>
  );
}
