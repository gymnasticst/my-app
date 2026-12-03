import { onCleanup, type Accessor, type Setter } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import type { Config } from "../../../core/config/schema.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { SessionMessage } from "../../../core/session/model.js";
import type { QueuedPrompt } from "./types.js";
import { newId } from "../../../util/ids.js";
import type { PromptHistoryEntry } from "../../controllers/prompt-history.js";
import type { SessionContextValue } from "../context/session.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { PermissionContextValue } from "../context/permission.js";
import type { PromptComposerHandle } from "../components/composer.js";
import type { CompletionState } from "./completion.js";
import type { SessionTabItem } from "./session-tabs.js";
import { keybindBehavior, keybindLeaderMatches, keybindMatches, type KeybindConfig, type KeyModifiers } from "../../keybind.js";
import { settingValue, uiSettings } from "../../settings.js";
import { recordTuiTestState } from "../../test-state.js";
import { handleSelectionKey, type SelectionRenderer } from "../../selection.js";
import type { TuiClipboardService } from "../../clipboard.js";

interface PromptHistory {
  step(direction: -1 | 1, current: PromptHistoryEntry): PromptHistoryEntry | undefined;
  add(prompt: PromptHistoryEntry): void;
}

export interface TuiKeyboardDependencies {
  selectionRenderer: SelectionRenderer;
  clipboard: Pick<TuiClipboardService, "write">;
  dialogs: DialogContextValue;
  shellMode: Accessor<boolean>;
  setShellMode: Setter<boolean>;
  providers: ProviderRegistry;
  session: SessionContextValue;
  permission: PermissionContextValue;
  setError: Setter<string | undefined>;
  setNotice: Setter<string | undefined>;
  composer: Accessor<PromptComposerHandle | undefined>;
  completion: Accessor<CompletionState | undefined>;
  acceptCompletion(direction?: number, forcedIndex?: number): void;
  moveCompletion(direction: -1 | 1): boolean;
  appConfig: Accessor<Config>;
  cancelRun(): void;
  promptHistory: PromptHistory;
  input: Accessor<string>;
  setInput: Setter<string>;
  setCompletion: Setter<CompletionState | undefined>;
  busy: Accessor<boolean>;
  attachments: Accessor<string[]>;
  setAttachments: Setter<string[]>;
  queuedPrompts: Accessor<QueuedPrompt[]>;
  setQueuedPrompts: Setter<QueuedPrompt[]>;
  setMessages: Setter<SessionMessage[]>;
  setScrollOffset: Setter<number>;
  transcriptHeight: Accessor<number>;
  contentHeight: Accessor<number>;
  setExpanded: Setter<boolean>;
  setShowReasoning: Setter<boolean>;
  destroyRenderer(): void;
  historyEcho: { value: string | undefined };
  openPaletteDialog(): void;
  openProvidersDialog(): void;
  openPromptEditor(): Promise<void> | void;
  openSessionsDialog(): void;
  openModelsDialog(): void;
  openAgentsDialog(): void;
  openThemesDialog(): void;
  openSettingsDialog(): void;
  openTimelineDialog(): void;
  openFindDialog(): void;
  openForkDialog(): void;
  navigateFindResult(direction: number): void;
  exportSession(format: "markdown" | "json"): void;
  requestSnapshotAction(action: "undo" | "redo"): void;
  createNewSession(): void;
  reopenSessionTab(): void;
  openTabs: Accessor<SessionTabItem[]>;
  switchSession(id: string): void;
  closeSessionTab(id: string): void;
  cycleSessionTab(direction: number): void;
  cycleAgent(direction: number): void;
}

export function registerTuiKeyboard(deps: TuiKeyboardDependencies): void {
  const {
    selectionRenderer, clipboard, dialogs, shellMode, setShellMode, providers, session, permission, setError, setNotice, composer, completion,
    acceptCompletion, moveCompletion, appConfig, cancelRun, promptHistory, input, setInput,
    setCompletion, busy, attachments, setAttachments, queuedPrompts,
    setQueuedPrompts, setMessages, setScrollOffset, transcriptHeight, contentHeight, setExpanded,
    setShowReasoning, destroyRenderer, historyEcho, openPaletteDialog,
    openProvidersDialog, openPromptEditor, openSessionsDialog, openModelsDialog,
    openAgentsDialog, openThemesDialog, openSettingsDialog, openTimelineDialog, openFindDialog, openForkDialog, navigateFindResult,
    exportSession, requestSnapshotAction, createNewSession, reopenSessionTab,
    openTabs, switchSession, closeSessionTab, cycleSessionTab, cycleAgent,
  } = deps;
  let leaderPending = false;
  let leaderTimer: ReturnType<typeof setTimeout> | undefined;
  const clearLeader = () => {
    leaderPending = false;
    if (leaderTimer) clearTimeout(leaderTimer);
    leaderTimer = undefined;
  };
  onCleanup(clearLeader);

  useKeyboard((key) => {
    const eventType = key.eventType === "release" ? "release" : "press";
    if (dialogs.dialog) return;
    if (selectionRenderer.getSelection()) {
      const handled = handleSelectionKey(selectionRenderer, key, clipboard, {
        copied: () => setNotice("Copied to clipboard"),
        failed: (error) => setError(error instanceof Error ? error.message : String(error)),
      });
      if (handled) return;
    }
    if (shellMode() && composer()?.isFocused() && eventType === "press" && key.name === "escape") {
      key.preventDefault();
      key.stopPropagation();
      setShellMode(false);
      recordTuiTestState("shell-mode", { enabled: false });
      return;
    }
    if (shellMode() && composer()?.isFocused() && eventType === "press" && key.name === "tab") {
      key.preventDefault();
      key.stopPropagation();
      return;
    }
    if (shellMode() && composer()?.isFocused() && eventType === "press" &&
        key.name === "backspace" && composer()?.getCursorOffset() === 0) {
      key.preventDefault();
      key.stopPropagation();
      setShellMode(false);
      recordTuiTestState("shell-mode", { enabled: false });
      return;
    }
    if (eventType === "press" && composer()?.isFocused() && key.name === "tab" && completion()) {
      key.preventDefault();
      key.stopPropagation();
      acceptCompletion(key.shift ? -1 : 1);
      return;
    }
    const typed = key.name;
    const modifiers: KeyModifiers = {
      ctrl: key.ctrl,
      shift: key.shift,
      alt: key.option,
      meta: key.meta,
      super: key.super,
      hyper: key.hyper,
      return: key.name === "return",
      escape: key.name === "escape",
      tab: key.name === "tab",
      backspace: key.name === "backspace",
      delete: key.name === "delete",
      upArrow: key.name === "up",
      downArrow: key.name === "down",
      leftArrow: key.name === "left",
      rightArrow: key.name === "right",
      pageUp: key.name === "pageup",
      pageDown: key.name === "pagedown",
      home: key.name === "home",
      end: key.name === "end",
    };
    const bindings = appConfig().keybinds as KeybindConfig | undefined;
    const wasLeaderPending = eventType === "press" && leaderPending;

    if (eventType === "press" && !wasLeaderPending && keybindLeaderMatches(bindings, typed, modifiers)) {
      leaderPending = true;
      if (leaderTimer) clearTimeout(leaderTimer);
      const timeoutSetting = uiSettings().find((setting) => setting.id === "leader.timeout");
      const timeout = timeoutSetting
        ? Number(settingValue(appConfig() as unknown as Record<string, unknown>, timeoutSetting))
        : 1000;
      leaderTimer = setTimeout(clearLeader, Number.isFinite(timeout) && timeout > 0 ? timeout : 1000);
      key.preventDefault();
      key.stopPropagation();
      return;
    }

    if (wasLeaderPending) clearLeader();
    const matches = (id: string) => keybindMatches(bindings, id, typed, modifiers, wasLeaderPending, eventType);
    const consume = (id: string) => {
      const behavior = keybindBehavior(bindings, id, typed, modifiers, wasLeaderPending, eventType);
      if (behavior?.preventDefault !== false) key.preventDefault();
      if (behavior?.fallthrough !== true) key.stopPropagation();
    };
    const leaderActions = [
      "command.palette.show", "provider.list", "editor.open", "open.menu", "session.new", "session.list", "prompt.queue",
      "model.list", "agent.list", "theme.switch", "settings.open", "session.timeline", "session.export", "session.undo", "session.redo", "session.tab.close",
      "session.tab.next", "session.tab.previous", "session.tab.reopen", "session.find", "session.find.next", "session.find.previous", "session.fork",
      ...Array.from({ length: 10 }, (_, index) => "session.tab.select." + (index + 1)),
      "session.page.up", "session.page.down", "session.interrupt",
    ];
    if (eventType === "press" && wasLeaderPending && !leaderActions.some(matches)) {
      key.preventDefault();
      key.stopPropagation();
      return;
    }

    if (eventType === "press" && composer()?.isFocused() && matches("prompt.shell.toggle") &&
        !shellMode() && !busy() && input().length === 0 && composer()?.getCursorOffset() === 0) {
      consume("prompt.shell.toggle");
      setShellMode(true);
      recordTuiTestState("shell-mode", { enabled: true });
      setError(undefined);
      setNotice(undefined);
      return;
    }
    if (composer()?.isFocused() && matches("agent.cycle")) {
      consume("agent.cycle");
      cycleAgent(1);
      return;
    }
    if (composer()?.isFocused() && matches("agent.cycle.reverse")) {
      consume("agent.cycle.reverse");
      cycleAgent(-1);
      return;
    }
    if (!composer()?.isFocused() && matches("session.page.up")) {
      consume("session.page.up");
      setScrollOffset((offset) => Math.min(Math.max(0, transcriptHeight() - contentHeight()), offset + Math.max(1, contentHeight() - 2)));
      return;
    }
    if (!composer()?.isFocused() && matches("session.page.down")) {
      consume("session.page.down");
      setScrollOffset((offset) => Math.max(0, offset - Math.max(1, contentHeight() - 2)));
      return;
    }
    if (eventType === "press" && permission.pending) {
      const answer = typed.toLowerCase() === "a" ? "allow" : typed.toLowerCase() === "y" ? "always" : typed.toLowerCase() === "d" ? "deny" : undefined;
      if (answer) {
        key.preventDefault();
        key.stopPropagation();
        permission.answer(answer);
        return;
      }
    }
    if (eventType === "press" && composer()?.isFocused() && completion() && key.name === "up") {
      if (moveCompletion(-1)) {
        key.preventDefault();
        key.stopPropagation();
        return;
      }
    }
    if (eventType === "press" && composer()?.isFocused() && completion() && key.name === "down") {
      if (moveCompletion(1)) {
        key.preventDefault();
        key.stopPropagation();
        return;
      }
    }
    if (composer()?.isFocused() && matches("prompt.history.previous")) {
      const previous = promptHistory.step(-1, {
        text: input(),
        files: attachments().map((uri) => ({ uri })),
        agents: [],
        skills: [],
        pasted: [...(composer()?.getPastedText() ?? [])],
        mode: shellMode() ? "shell" : "normal",
      });
      if (previous !== undefined) {
        historyEcho.value = previous.text;
        setShellMode(previous.mode === "shell");
        setInput(previous.text);
        setAttachments(previous.files.map((file) => file.uri));
        composer()?.setText(previous.text, undefined, previous.pasted);
        consume("prompt.history.previous");
      }
      return;
    }
    if (composer()?.isFocused() && matches("prompt.history.next")) {
      const next = promptHistory.step(1, {
        text: input(),
        files: attachments().map((uri) => ({ uri })),
        agents: [],
        skills: [],
        pasted: [...(composer()?.getPastedText() ?? [])],
        mode: shellMode() ? "shell" : "normal",
      });
      if (next !== undefined) {
        historyEcho.value = next.text;
        setShellMode(next.mode === "shell");
        setInput(next.text);
        setAttachments(next.files.map((file) => file.uri));
        composer()?.setText(next.text, undefined, next.pasted);
        consume("prompt.history.next");
      }
      return;
    }
    if (shellMode() && key.ctrl && key.name === "c") {
      consume("app.exit");
      if (!input()) {
        setShellMode(false);
        recordTuiTestState("shell-mode", { enabled: false });
      } else setInput("");
      return;
    }
    if (busy() && matches("session.interrupt")) {
      consume("session.interrupt");
      cancelRun();
      return;
    }
    if (matches("app.exit")) {
      consume("app.exit");
      if (busy()) {
        cancelRun();
      } else if (typed !== "d" || !composer()?.getText()) {
        destroyRenderer();
      }
      return;
    }
    const paletteMatches = matches("command.palette.show");
    if (paletteMatches) {
      recordTuiTestState("palette-open");
      consume("command.palette.show");
      openPaletteDialog();
      return;
    }
    if (matches("provider.list")) {
      consume("provider.list");
      openProvidersDialog();
      return;
    }
    if (matches("editor.open")) {
      consume("editor.open");
      void openPromptEditor();
      return;
    }
    if (matches("open.menu") || matches("session.list")) {
      consume(matches("open.menu") ? "open.menu" : "session.list");
      openSessionsDialog();
      return;
    }
    if (matches("model.list")) {
      consume("model.list");
      openModelsDialog();
      return;
    }
    if (matches("agent.list")) {
      consume("agent.list");
      openAgentsDialog();
      return;
    }
    if (matches("theme.switch")) {
      consume("theme.switch");
      openThemesDialog();
      return;
    }
    if (composer()?.isFocused() && matches("prompt.queue")) {
      consume("prompt.queue");
      const queuedDisplay = input().trim();
      const queued = composer()?.expandText(queuedDisplay) ?? queuedDisplay;
      if (queuedDisplay) {
        const images = attachments();
        const pasted = [...(composer()?.getPastedText() ?? [])];
        setAttachments([]);
        const id = newId("msg");
        const active = session.activeSession;
        if (active) setMessages((current) => [...current, {
          id, sessionId: active.id, role: "user", parts: [{ type: "text", text: queued }],
          createdAt: Date.now(), deliveryStatus: "queued",
        }]);
        setQueuedPrompts((items) => [...items, { id, prompt: queued, images }]);
        promptHistory.add({
          text: queuedDisplay,
          files: images.map((uri) => ({ uri })),
          agents: [],
          skills: [],
          pasted,
          mode: shellMode() ? "shell" : "normal",
        });
        setInput("");
        setCompletion(undefined);
        setNotice("Prompt queued (" + (queuedPrompts().length + 1) + ").");
      }
      return;
    }
    if (matches("session.toggle.tool_output")) {
      consume("session.toggle.tool_output");
      setExpanded((value) => !value);
      return;
    }
    if (matches("session.toggle.reasoning")) {
      consume("session.toggle.reasoning");
      setShowReasoning((value) => !value);
      return;
    }
    if (matches("settings.open")) {
      consume("settings.open");
      openSettingsDialog();
      return;
    }
    if (matches("session.timeline")) {
      consume("session.timeline");
      openTimelineDialog();
      return;
    }
    if (matches("session.find")) {
      consume("session.find");
      openFindDialog();
      return;
    }
    if (matches("session.fork")) {
      consume("session.fork");
      openForkDialog();
      return;
    }
    if (matches("session.find.next")) {
      consume("session.find.next");
      navigateFindResult(1);
      return;
    }
    if (matches("session.find.previous")) {
      consume("session.find.previous");
      navigateFindResult(-1);
      return;
    }
    if (matches("session.export")) {
      consume("session.export");
      exportSession("markdown");
      return;
    }
    if (matches("session.undo")) {
      consume("session.undo");
      requestSnapshotAction("undo");
      return;
    }
    if (matches("session.redo")) {
      consume("session.redo");
      requestSnapshotAction("redo");
      return;
    }
    if (matches("session.new")) {
      consume("session.new");
      createNewSession();
      return;
    }
    if (matches("session.tab.reopen")) {
      consume("session.tab.reopen");
      reopenSessionTab();
      return;
    }
    const selectedTab = Array.from({ length: 10 }, (_, index) => index + 1)
      .find((index) => matches("session.tab.select." + index));
    if (selectedTab) {
      consume("session.tab.select." + selectedTab);
      const target = openTabs()[selectedTab - 1];
      if (target) switchSession(target.id);
      return;
    }
    if (matches("session.tab.close")) {
      consume("session.tab.close");
      const active = session.activeSession?.id;
      if (active) closeSessionTab(active);
      return;
    }
    if (matches("session.tab.next") || matches("session.tab.previous")) {
      consume(matches("session.tab.next") ? "session.tab.next" : "session.tab.previous");
      cycleSessionTab(matches("session.tab.next") ? 1 : -1);
      return;
    }
    if (!composer()?.isFocused() && key.ctrl && key.name === "home") {
      key.preventDefault();
      setScrollOffset(Math.max(0, transcriptHeight() - contentHeight()));
      return;
    }
    if (!composer()?.isFocused() && key.ctrl && key.name === "end") {
      key.preventDefault();
      setScrollOffset(0);
    }
  
  }, { release: true });
}
