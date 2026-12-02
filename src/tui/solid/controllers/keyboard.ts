import { onCleanup, type Accessor, type Setter } from "solid-js";
import { useKeyboard, usePaste } from "@opentui/solid";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import type { Config } from "../../../core/config/schema.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { SessionContextValue } from "../context/session.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { PermissionContextValue } from "../context/permission.js";
import type { PromptComposerHandle } from "../components/composer.js";
import type { CompletionState } from "./completion.js";
import type { SessionTabItem } from "./session-tabs.js";
import type { ViewLine } from "../../viewport.js";
import { saveCredential } from "../../../core/auth/store.js";
import { keybindLeaderMatches, keybindMatches, type KeybindConfig, type KeyModifiers } from "../../keybind.js";
import { settingValue, uiSettings } from "../../settings.js";

interface PromptHistory {
  step(direction: number, current: string): string | undefined;
  add(prompt: string): void;
}

export interface TuiKeyboardDependencies {
  dialogs: DialogContextValue;
  providers: ProviderRegistry;
  session: SessionContextValue;
  permission: PermissionContextValue;
  authProvider: Accessor<string | undefined>;
  secretInput: Accessor<string>;
  setAuthProvider: Setter<string | undefined>;
  setSecretInput: Setter<string>;
  setError: Setter<string | undefined>;
  setNotice: Setter<string | undefined>;
  composer: Accessor<PromptComposerHandle | undefined>;
  completion: Accessor<CompletionState | undefined>;
  acceptCompletion(direction?: number): void;
  appConfig: Accessor<Config>;
  cancelRun(): void;
  promptHistory: PromptHistory;
  input: Accessor<string>;
  setInput: Setter<string>;
  setCompletion: Setter<CompletionState | undefined>;
  busy: Accessor<boolean>;
  attachments: Accessor<string[]>;
  setAttachments: Setter<string[]>;
  queuedPrompts: Accessor<Array<{ prompt: string; images: string[] }>>;
  setQueuedPrompts: Setter<Array<{ prompt: string; images: string[] }>>;
  setScrollOffset: Setter<number>;
  transcript: Accessor<ViewLine[]>;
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
    dialogs, providers, session, permission, authProvider, secretInput,
    setAuthProvider, setSecretInput, setError, setNotice, composer, completion,
    acceptCompletion, appConfig, cancelRun, promptHistory, input, setInput,
    setCompletion, busy, attachments, setAttachments, queuedPrompts,
    setQueuedPrompts, setScrollOffset, transcript, contentHeight, setExpanded,
    setShowReasoning, destroyRenderer, historyEcho, openPaletteDialog,
    openProvidersDialog, openPromptEditor, openSessionsDialog, openModelsDialog,
    openAgentsDialog, openThemesDialog, openSettingsDialog, openTimelineDialog,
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

  usePaste((event) => {
    if (dialogs.dialog?.kind !== "providerAuth") return;
    const pasted = stripAnsiSequences(decodePasteBytes(event.bytes)).replace(/[\r\n]/g, "");
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    setSecretInput((value) => value + pasted);
  
  });

  useKeyboard((key) => {
    if (dialogs.dialog?.kind === "providerAuth") {
      key.preventDefault();
      key.stopPropagation();
      if (key.name === "escape") {
        setSecretInput("");
        setAuthProvider(undefined);
        dialogs.close();
        return;
      }
      if (key.name === "backspace") {
        setSecretInput((value) => value.slice(0, -1));
        return;
      }
      if (key.name === "return") {
        const provider = authProvider();
        const secret = secretInput();
        if (!provider || !secret.trim()) {
          setError("API key cannot be empty.");
          return;
        }
        try {
          saveCredential(provider, secret);
          providers.refresh(provider);
          setSecretInput("");
          setAuthProvider(undefined);
          dialogs.close();
          setError(undefined);
          setNotice("Credential saved for " + provider + ". Loading models…");
          void providers.listModels(provider, { refresh: true }).then((models) => {
            if (models.length) {
              setNotice(undefined);
              dialogs.open({ kind: "models", query: "", index: 0 }, models.map((id) => ({
                value: provider + "/" + id,
                label: id,
                hint: provider,
              })));
            } else {
              setNotice(undefined);
              setError("Credential saved, but no models were returned by " + provider + ".");
            }
          }).catch((cause) => {
            setNotice(undefined);
            setError(cause instanceof Error ? cause.message : String(cause));
          });
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        return;
      }
      if (!key.ctrl && !key.meta && !key.super && !key.hyper && !key.option) {
        const character = key.sequence.length === 1 ? key.sequence : key.name === "space" ? " " : key.name.length === 1 ? key.name : "";
        if (character && character >= " ") setSecretInput((value) => value + character);
      }
      return;
    }
    if (dialogs.dialog) return;
    if (composer()?.isFocused() && key.name === "tab" && completion()) {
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
    const wasLeaderPending = leaderPending;

    if (!wasLeaderPending && keybindLeaderMatches(bindings, typed, modifiers)) {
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
    const matches = (id: string) => keybindMatches(bindings, id, typed, modifiers, wasLeaderPending);
    const leaderActions = [
      "command.palette.show", "provider.list", "editor.open", "open.menu", "session.new", "session.list", "prompt.queue",
      "model.list", "agent.list", "theme.switch", "settings.open", "session.timeline", "session.export", "session.undo", "session.redo", "session.tab.close",
      "session.tab.next", "session.tab.previous", "session.tab.reopen",
      ...Array.from({ length: 10 }, (_, index) => "session.tab.select." + (index + 1)),
      "session.page.up", "session.page.down", "session.interrupt",
    ];
    if (wasLeaderPending && !leaderActions.some(matches)) {
      key.preventDefault();
      key.stopPropagation();
      return;
    }

    if (composer()?.isFocused() && matches("agent.cycle")) {
      key.preventDefault();
      key.stopPropagation();
      cycleAgent(1);
      return;
    }
    if (composer()?.isFocused() && matches("agent.cycle.reverse")) {
      key.preventDefault();
      key.stopPropagation();
      cycleAgent(-1);
      return;
    }
    if (!composer()?.isFocused() && matches("session.page.up")) {
      key.preventDefault();
      key.stopPropagation();
      setScrollOffset((offset) => Math.min(Math.max(0, transcript().length - contentHeight()), offset + Math.max(1, contentHeight() - 2)));
      return;
    }
    if (!composer()?.isFocused() && matches("session.page.down")) {
      key.preventDefault();
      key.stopPropagation();
      setScrollOffset((offset) => Math.max(0, offset - Math.max(1, contentHeight() - 2)));
      return;
    }
    if (permission.pending) {
      const answer = typed.toLowerCase() === "a" ? "allow" : typed.toLowerCase() === "y" ? "always" : typed.toLowerCase() === "d" ? "deny" : undefined;
      if (answer) {
        key.preventDefault();
        key.stopPropagation();
        permission.answer(answer);
        return;
      }
    }
    if (composer()?.isFocused() && matches("prompt.history.previous")) {
      const previous = promptHistory.step(-1, input());
      if (previous !== undefined) {
        historyEcho.value = previous;
        setInput(previous);
        key.preventDefault();
        key.stopPropagation();
      }
      return;
    }
    if (composer()?.isFocused() && matches("prompt.history.next")) {
      const next = promptHistory.step(1, input());
      if (next !== undefined) {
        historyEcho.value = next;
        setInput(next);
        key.preventDefault();
        key.stopPropagation();
      }
      return;
    }
    if (busy() && matches("session.interrupt")) {
      key.preventDefault();
      key.stopPropagation();
      cancelRun();
      return;
    }
    if (matches("app.exit")) {
      key.preventDefault();
      key.stopPropagation();
      if (busy()) {
        cancelRun();
      } else if (typed !== "d" || !composer()?.getText()) {
        destroyRenderer();
      }
      return;
    }
    if (matches("command.palette.show")) {
      key.preventDefault();
      key.stopPropagation();
      openPaletteDialog();
      return;
    }
    if (matches("provider.list")) {
      key.preventDefault();
      key.stopPropagation();
      openProvidersDialog();
      return;
    }
    if (matches("editor.open")) {
      key.preventDefault();
      key.stopPropagation();
      void openPromptEditor();
      return;
    }
    if (matches("open.menu") || matches("session.list")) {
      key.preventDefault();
      key.stopPropagation();
      openSessionsDialog();
      return;
    }
    if (matches("model.list")) {
      key.preventDefault();
      key.stopPropagation();
      openModelsDialog();
      return;
    }
    if (matches("agent.list")) {
      key.preventDefault();
      key.stopPropagation();
      openAgentsDialog();
      return;
    }
    if (matches("theme.switch")) {
      key.preventDefault();
      key.stopPropagation();
      openThemesDialog();
      return;
    }
    if (composer()?.isFocused() && matches("prompt.queue")) {
      key.preventDefault();
      key.stopPropagation();
      const queued = input().trim();
      if (queued) {
        const images = attachments();
        setAttachments([]);
        setQueuedPrompts((items) => [...items, { prompt: queued, images }]);
        promptHistory.add(queued);
        setInput("");
        setCompletion(undefined);
        setNotice("Prompt queued (" + (queuedPrompts().length + 1) + ").");
      }
      return;
    }
    if (matches("session.toggle.tool_output")) {
      key.preventDefault();
      key.stopPropagation();
      setExpanded((value) => !value);
      return;
    }
    if (matches("session.toggle.reasoning")) {
      key.preventDefault();
      key.stopPropagation();
      setShowReasoning((value) => !value);
      return;
    }
    if (matches("settings.open")) {
      key.preventDefault();
      key.stopPropagation();
      openSettingsDialog();
      return;
    }
    if (matches("session.timeline")) {
      key.preventDefault();
      key.stopPropagation();
      openTimelineDialog();
      return;
    }
    if (matches("session.export")) {
      key.preventDefault();
      key.stopPropagation();
      exportSession("markdown");
      return;
    }
    if (matches("session.undo")) {
      key.preventDefault();
      key.stopPropagation();
      requestSnapshotAction("undo");
      return;
    }
    if (matches("session.redo")) {
      key.preventDefault();
      key.stopPropagation();
      requestSnapshotAction("redo");
      return;
    }
    if (matches("session.new")) {
      key.preventDefault();
      key.stopPropagation();
      createNewSession();
      return;
    }
    if (matches("session.tab.reopen")) {
      key.preventDefault();
      key.stopPropagation();
      reopenSessionTab();
      return;
    }
    const selectedTab = Array.from({ length: 10 }, (_, index) => index + 1)
      .find((index) => matches("session.tab.select." + index));
    if (selectedTab) {
      key.preventDefault();
      key.stopPropagation();
      const target = openTabs()[selectedTab - 1];
      if (target) switchSession(target.id);
      return;
    }
    if (matches("session.tab.close")) {
      key.preventDefault();
      key.stopPropagation();
      const active = session.activeSession?.id;
      if (active) closeSessionTab(active);
      return;
    }
    if (matches("session.tab.next") || matches("session.tab.previous")) {
      key.preventDefault();
      key.stopPropagation();
      cycleSessionTab(matches("session.tab.next") ? 1 : -1);
      return;
    }
    if (!composer()?.isFocused() && key.ctrl && key.name === "home") {
      key.preventDefault();
      setScrollOffset(Math.max(0, transcript().length - contentHeight()));
      return;
    }
    if (!composer()?.isFocused() && key.ctrl && key.name === "end") {
      key.preventDefault();
      setScrollOffset(0);
    }
  
  });
}
