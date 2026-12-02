/** @jsxImportSource @opentui/solid */
import type { Accessor, JSX } from "solid-js";
import { Show } from "solid-js";
import type { Session } from "../../../core/session/model.js";
import type { PermissionAnswer, PermissionRequest } from "../../../core/permission/engine.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { DialogItem, DialogState } from "../../controllers/dialog-store.js";
import type { ViewLine } from "../../viewport.js";
import type { TuiState } from "../controllers/state.js";
import type { SessionListItem } from "./session-sidebar.js";
import type { SessionTabItem } from "./session-tabs.js";
import { DialogHost } from "./dialog-host.js";
import { PermissionPrompt } from "./permission-prompt.js";
import { CompletionList } from "./completion-list.js";
import { QueueIndicator } from "./queue-indicator.js";
import { StatusBar } from "./status-bar.js";
import { SessionTabsBar } from "./session-tabs.js";
import { RouteHost } from "./route-host.js";

export interface TuiAppShellProps {
  state: TuiState;
  width: number;
  height: number;
  directory: string;
  activeSession?: Session;
  activeSessionId?: string;
  sessions: Accessor<readonly SessionListItem[]>;
  openTabs: Accessor<readonly SessionTabItem[]>;
  transcript: Accessor<readonly ViewLine[]>;
  visibleCompletions: Accessor<{ item: string; index: number }[]>;
  permissionRequest: Accessor<PermissionRequest | undefined>;
  homeComposer: (props: { width: number }) => JSX.Element;
  sessionComposer: (props: { width: number }) => JSX.Element;
  contentHeight: number;
  sidebarWidth: number;
  canReopen: boolean;
  providers: ProviderRegistry;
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
  onReopenSession(): void;
  onSidebarWidthChange(width: number): void;
}

export function TuiAppShell(props: TuiAppShellProps) {
  const state = props.state;
  const colors = () => state.theme().colors;

  return (
    <box flexDirection="column" height={props.height} backgroundColor={colors().bg}>
      <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text fg={colors().accent} wrapMode="none">CodeAgent</text>
        <text fg={colors().muted} wrapMode="none">{props.directory}</text>
      </box>
      <SessionTabsBar
        sessions={props.openTabs()}
        activeSessionId={props.activeSessionId}
        slots={Math.max(1, Math.floor((props.width - 20) / 18))}
        colors={colors()}
        onSelect={props.onSelectSession}
        onClose={props.onCloseSession}
        canReopen={props.canReopen}
        onReopen={props.onReopenSession}
        onNew={props.onNewSession}
      />
      <RouteHost
        height={props.contentHeight}
        width={props.width}
        directory={props.directory}
        colors={colors()}
        sessions={props.sessions()}
        currentSessionId={props.activeSessionId}
        activeSession={props.activeSession}
        onSelectSession={props.onSelectSession}
        homeComposer={props.homeComposer}
        sessionComposer={props.sessionComposer}
        modelConfigured={Boolean(state.model())}
        model={state.model()}
        agent={state.agentName()}
        onSelectModel={props.onSelectModel}
        onSelectAgent={props.onSelectAgent}
        showSidebar={state.showSidebar()}
        sidebarWidth={props.sidebarWidth}
        onSidebarWidthChange={props.onSidebarWidthChange}
        showScrollbar={state.showScrollbar()}
        lines={props.transcript()}
        todos={state.todos()}
        scrollOffset={state.scrollOffset()}
        onScrollOffsetChange={state.setScrollOffset}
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
      <CompletionList
        items={props.visibleCompletions()}
        selectedIndex={state.completion()?.index ?? -1}
        colors={colors()}
        onSelect={props.onCompletionSelect}
      />
      <box height={1} paddingLeft={1} paddingRight={1}>
        <StatusBar
          busy={state.busy()}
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
