import type { Accessor, Setter } from "solid-js";
import type { AgentContextValue } from "../context/agent.js";
import type { RouteContextValue } from "../context/route.js";
import type { SessionContextValue } from "../context/session.js";
import type { SessionMessage } from "../../../core/session/model.js";
import type { ProviderCoreRuntime } from "../../../core/providers/provider-core-runtime.js";
import { newId } from "../../../util/ids.js";
import { recordTuiTestState } from "../../test-state.js";
import type { PromptHistoryEntry } from "../../controllers/prompt-history.js";
import type { PastedTextEntry } from "../../prompt/paste.js";
import type { CompletionState } from "./completion.js";
import type { QueuedPrompt } from "./types.js";
export type { QueuedPrompt } from "./types.js";


interface PromptHistory {
  add(prompt: PromptHistoryEntry): void;
  reset(): void;
}

export interface PromptSubmitDependencies {
  setInput: Setter<string>;
  shellMode?: Accessor<boolean>;
  setShellMode?: Setter<boolean>;
  setCompletion: Setter<CompletionState | undefined>;
  promptHistory: PromptHistory;
  runSlashCommand(prompt: string): void;
  busy: Accessor<boolean>;
  attachments: Accessor<string[]>;
  setAttachments: Setter<string[]>;
  queuedPrompts: Accessor<QueuedPrompt[]>;
  setQueuedPrompts: Setter<QueuedPrompt[]>;
  setNotice: Setter<string | undefined>;
  model: Accessor<string | undefined>;
  setError: Setter<string | undefined>;
  providerCore: ProviderCoreRuntime;
  session: SessionContextValue;
  route: RouteContextValue;
  openSessionIds: Accessor<string[]>;
  setOpenSessionIds: Setter<string[]>;
  agentName: Accessor<string>;
  setScrollOffset: Setter<number>;
  completionController: { invalidate(): void };
  setBusy: Setter<boolean>;
  setActivity: Setter<string>;
  agent: AgentContextValue;
  setMessages: Setter<SessionMessage[]>;
}

/** Owns prompt validation, session creation, queueing and the AgentRuntime round trip. */
export function createPromptSubmitHandler(deps: PromptSubmitDependencies) {
  const {
    setInput, setCompletion, promptHistory, runSlashCommand, busy,
    attachments, setAttachments, queuedPrompts, setQueuedPrompts, setNotice,
    model, setError, providerCore, session, route, openSessionIds, setOpenSessionIds,
    agentName, setScrollOffset, completionController, setBusy, setActivity,
    agent, setMessages,
  } = deps;
  const shellMode = deps.shellMode ?? (() => false);
  const setShellMode = deps.setShellMode ?? (() => false);

  const submit = async (value: string, queuedImages?: string[], queuedMessageId?: string, historyValue?: string, pastedHistory?: readonly PastedTextEntry[]): Promise<void> => {
    const prompt = value.trim();
    recordTuiTestState("prompt-submit", { length: prompt.length, slash: prompt.startsWith("/") });
    if (!prompt) return;
    if (shellMode()) {
      const command = prompt;
      if (!command) {
        setShellMode(false);
        return;
      }
      if (busy()) {
        setError("Wait for the active run to finish before executing a shell command.");
        return;
      }
      const activeSession = session.activeSession;
      const target = route.data.type === "session" && activeSession && openSessionIds().includes(activeSession.id)
        ? activeSession
        : session.create({ agent: agentName(), model: model() });
      setOpenSessionIds((ids) => ids.includes(target.id) ? ids : [...ids, target.id].slice(-10));
      route.navigate({ type: "session", sessionId: target.id });
      promptHistory.add({
        text: historyValue ?? command,
        files: attachments().map((uri) => ({ uri })),
        agents: [],
        skills: [],
        pasted: [...(pastedHistory ?? [])],
        mode: "shell",
      });
      setScrollOffset(0);
      setInput("");
      setCompletion(undefined);
      setError(undefined);
      setNotice(undefined);
      completionController.invalidate();
      setShellMode(false);
      setBusy(true);
      setActivity("Running shell command…");
      await agent.runShell({ sessionId: target.id, command }, {
        onSuccess: (result) => {
          session.refresh();
          setMessages([...session.messages]);
          if (result.error) setError(result.error);
        },
        onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
        onFinally: () => {
          completionController.invalidate();
          setBusy(false);
          setActivity("");
        },
      });
      return;
    }
    if (prompt.startsWith("/")) {
      setInput("");
      setCompletion(undefined);
      promptHistory.reset();
      runSlashCommand(prompt);
      return;
    }
    if (busy()) {
      const images = queuedImages ?? attachments();
      setAttachments([]);
      const id = newId("msg");
      const active = session.activeSession;
      if (active) setMessages((current) => [...current, {
        id, sessionId: active.id, role: "user", parts: [{ type: "text", text: prompt }],
        createdAt: Date.now(), deliveryStatus: "queued",
      }]);
      setQueuedPrompts((items) => [...items, { id, prompt, images }]);
      promptHistory.add({
        text: historyValue ?? prompt,
        files: images.map((uri) => ({ uri })),
        agents: [],
        skills: [],
        pasted: [...(pastedHistory ?? [])],
        mode: "normal",
      });
      setInput("");
      setCompletion(undefined);
      setNotice("Prompt queued (" + (queuedPrompts().length + 1) + ").");
      return;
    }
    const selectedModel = model();
    if (!selectedModel) {
      setError("No model configured. Configure a provider and select a model before sending a prompt.");
      return;
    }

    try {
      if (!await providerCore.hasModel(selectedModel)) {
        setError("Model is not available in Provider Core's catalog: " + selectedModel);
        return;
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }

    const active = session.activeSession;
    const target = route.data.type === "session" && active && openSessionIds().includes(active.id)
      ? active
      : session.create({ agent: agentName(), model: selectedModel });
    setOpenSessionIds((ids) => ids.includes(target.id) ? ids : [...ids, target.id].slice(-10));
    route.navigate({ type: "session", sessionId: target.id });
    const images = queuedImages ?? attachments();
    if (!queuedMessageId) {
      promptHistory.add({
        text: historyValue ?? prompt,
        files: images.map((uri) => ({ uri })),
        agents: [],
        skills: [],
        pasted: [...(pastedHistory ?? [])],
        mode: "normal",
      });
    }
    setScrollOffset(0);
    setInput("");
    setCompletion(undefined);
    setError(undefined);
    completionController.invalidate();
    setBusy(true);
    setActivity("Starting agent…");
    setAttachments([]);
    const messageId = queuedMessageId ?? newId("msg");
    setMessages((current) => [...current.filter((message) => message.id !== messageId), {
      id: messageId, sessionId: target.id, role: "user", agent: agentName(), model: selectedModel,
      parts: [{ type: "text", text: prompt }], createdAt: Date.now(), completedAt: Date.now(), deliveryStatus: "sent",
    }]);

    await agent.run({
      prompt,
      messageId,
      sessionId: target.id,
      agent: agentName(),
      model: selectedModel,
      ...(images.length ? { images } : {}),
    }, {
      onSuccess: (result) => {
        session.refresh();
        setMessages([...session.messages]);
        if (result.error) setError(result.error);
      },
      onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
      onFinally: () => {
        completionController.invalidate();
        setBusy(false);
        setActivity("");
        const next = queuedPrompts()[0];
        if (next) {
          setQueuedPrompts((items) => items.slice(1));
          void submit(next.prompt, next.images, next.id);
        }
      },
    });
  
  };
  return submit;
}
