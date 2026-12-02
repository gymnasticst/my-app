/** @jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, onCleanup, Show, Switch, Match } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import { readSettings, writeSettings } from "../../core/config/loader.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import type { DialogItem, DialogState } from "../controllers/dialog-store.js";
import { applyAgentEvent } from "../events.js";
import { buildTranscript, sliceTranscript } from "../viewport.js";
import { getTheme, THEMES } from "../themes.js";
import type { TuiRuntime } from "../runtime.js";
import { SolidTuiProvider } from "./provider.js";
import { useAgent } from "./context/agent.js";
import { useRoute } from "./context/route.js";
import { useDialog } from "./context/dialog.js";
import { useSession } from "./context/session.js";
import { usePermission } from "./context/permission.js";
import { PromptComposer } from "./components/composer.js";
import { DialogHost } from "./components/dialog-host.js";
import { HomeScreen } from "./routes/home.js";
import { SessionScreen } from "./routes/session.js";

export interface SolidTuiAppProps extends TuiRuntime {
  agentRuntime: AgentRuntime;
  permissionQueue: PermissionQueue;
}

export function SolidTuiApp(props: SolidTuiAppProps) {
  const initialRoute = props.initialSessionId
    ? { type: "session" as const, sessionId: props.initialSessionId }
    : { type: "home" as const };

  return (
    <SolidTuiProvider
      store={props.store}
      directory={props.directory}
      agentRuntime={props.agentRuntime}
      permissionQueue={props.permissionQueue}
      initialSessionId={props.initialSessionId}
      initialRoute={initialRoute}
    >
      <SolidTuiContent {...props} />
    </SolidTuiProvider>
  );
}

function SolidTuiContent(props: SolidTuiAppProps) {
  const dimensions = useTerminalDimensions();
  const route = useRoute();
  const session = useSession();
  const agent = useAgent();
  const permission = usePermission();
  const dialogs = useDialog();
  const [theme, setTheme] = createSignal(getTheme(props.initialTheme));
  const [input, setInput] = createSignal("");
  const [model, setModel] = createSignal(props.initialModel);
  const [agentName, setAgentName] = createSignal(props.initialAgent);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [messages, setMessages] = createSignal([...session.messages]);
  const [scrollOffset] = createSignal(0);

  useKeyboard((key) => {
    if (dialogs.dialog) return;
    if (permission.pending) {
      const typed = key.sequence.toLowerCase();
      const answer = typed === "a" ? "allow" : typed === "y" ? "always" : typed === "d" ? "deny" : undefined;
      if (answer) {
        key.preventDefault();
        key.stopPropagation();
        permission.answer(answer);
        return;
      }
    }
    if (busy() && key.name === "escape") {
      key.preventDefault();
      key.stopPropagation();
      agent.cancel();
      permission.denyAll();
      setBusy(false);
      return;
    }
    if (key.ctrl && key.name === "o") {
      key.preventDefault();
      dialogs.open({ kind: "sessions", query: "", index: 0 }, session.sessions.map((item) => ({
        value: item.id,
        label: item.title,
        hint: item.model ?? "no model",
      })));
      return;
    }
    if (key.ctrl && key.name === "k") {
      key.preventDefault();
      dialogs.open({ kind: "models", query: "", index: 0 }, props.providers.configuredModels().map((item) => ({
        value: item.ref,
        label: item.name,
        hint: item.provider,
      })));
      return;
    }
    if (key.ctrl && key.name === "t") {
      key.preventDefault();
      dialogs.open({ kind: "theme", query: "", index: 0 }, THEMES.map((item) => ({
        value: item.name,
        label: item.label,
        hint: item.name,
      })));
      return;
    }
    if (key.ctrl && key.name === "g") {
      key.preventDefault();
      dialogs.open({ kind: "agents", query: "", index: 0 }, [...props.agents.values()]
        .filter((item) => item.mode !== "subagent" && !item.hidden)
        .map((item) => ({ value: item.name, label: item.name, hint: item.description })));
    }
  });

  createEffect(() => {
    const active = session.activeSession;
    if (active) setMessages([...session.messages]);
  });

  createEffect(() => {
    const current = route.data;
    if (current.type === "session" && session.activeSession?.id !== current.sessionId) {
      session.select(current.sessionId);
    }
  });

  createEffect(() => {
    const active = session.activeSession;
    if (!active) return;
    if (active.model) setModel(active.model);
    if (active.agent) setAgentName(active.agent);
  });

  const unsubscribe = agent.subscribe((event) => {
    if (event.type === "session.created") {
      session.refresh();
      session.select(event.sessionId);
      route.navigate({ type: "session", sessionId: event.sessionId });
      return;
    }
    if (event.type === "session.updated") {
      session.refresh();
      return;
    }
    if (event.type === "error") {
      if (event.sessionId === session.activeSession?.id) setError(event.error);
      return;
    }
    if (event.type === "idle") {
      if (event.sessionId === session.activeSession?.id) setBusy(false);
      return;
    }
    if (!("sessionId" in event) || event.sessionId !== session.activeSession?.id) return;
    setMessages((current) => applyAgentEvent(current, event));
    if (event.type === "message.completed") {
      session.refresh();
      setMessages([...session.messages]);
    }
  });
  onCleanup(unsubscribe);

  const submit = async (value: string) => {
    const prompt = value.trim();
    if (!prompt || busy()) return;
    const selectedModel = model();
    if (!selectedModel) {
      setError("No model configured. Configure a provider and select a model before sending a prompt.");
      return;
    }

    try {
      props.providers.resolveModel(selectedModel);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }

    const target = session.activeSession ?? session.create({
      agent: agentName(),
      model: selectedModel,
    });
    route.navigate({ type: "session", sessionId: target.id });
    setInput("");
    setError(undefined);
    setBusy(true);

    await agent.run({
      prompt,
      sessionId: target.id,
      agent: agentName(),
      model: selectedModel,
    }, {
      onSuccess: (result) => {
        session.refresh();
        setMessages([...session.messages]);
        if (result.error) setError(result.error);
      },
      onError: (cause) => setError(cause instanceof Error ? cause.message : String(cause)),
      onFinally: () => setBusy(false),
    });
  };

  const contentHeight = () => Math.max(3, dimensions().height - 5 - (permission.pending ? 4 : 0) - (dialogs.dialog ? 11 : 0));
  const transcriptWidth = () => Math.max(20, dimensions().width - (dimensions().width >= 100 ? 31 : 4));
  const transcript = createMemo(() => buildTranscript(messages(), {
    width: transcriptWidth(),
    theme: theme(),
    expanded: false,
    showReasoning: true,
    streaming: busy(),
    verbosity: "medium",
  }));
  const visible = createMemo(() => sliceTranscript(transcript(), contentHeight(), scrollOffset()));
  const sessions = createMemo(() => session.sessions.map((item) => ({ id: item.id, title: item.title })));
  const homeLines = createMemo(() => [
    { text: "CODEAGENT", color: theme().colors.accent, bold: true },
    { text: "AI coding agent for your terminal", color: theme().colors.text },
    { text: "" },
    { text: props.directory, color: theme().colors.muted },
    { text: "" },
    { text: "Start a task", color: theme().colors.assistant, bold: true },
    { text: "Describe what you want to build, inspect, or change.", color: theme().colors.text },
    { text: "Your existing providers, tools, permissions, and session store are used.", color: theme().colors.dim },
  ]);

  return (
    <box flexDirection="column" height={dimensions().height} backgroundColor={theme().colors.bg}>
      <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text fg={theme().colors.accent} wrapMode="none">CodeAgent</text>
        <text fg={theme().colors.muted} wrapMode="none">{props.directory}</text>
      </box>
      <Switch fallback={<HomeScreen
        height={contentHeight()}
        lines={homeLines()}
        totalLines={homeLines().length}
        scrollOffset={0}
        colors={theme().colors}
      />}>
        <Match when={route.data.type === "home"}>
          <HomeScreen
            height={contentHeight()}
            lines={homeLines()}
            totalLines={homeLines().length}
            scrollOffset={0}
            colors={theme().colors}
          />
        </Match>
        <Match when={route.data.type === "session"}>
          <SessionScreen
            height={contentHeight()}
            sidebarWidth={26}
            showSidebar={dimensions().width >= 100}
            showScrollbar={true}
            sessions={sessions()}
            currentSessionId={session.activeSession?.id}
            onSelectSession={(id) => route.navigate({ type: "session", sessionId: id })}
            lines={visible().lines}
            totalLines={transcript().length}
            scrollOffset={scrollOffset()}
            aboveLine={visible().above > 0 ? `↑ ${visible().above} earlier lines` : undefined}
            colors={theme().colors}
          />
        </Match>
      </Switch>
      <Show when={error()}>
        <box paddingLeft={1} paddingRight={1}>
          <text fg={theme().colors.error} wrapMode="none" truncate>{error()}</text>
        </box>
      </Show>
      <Show when={permission.pending}>
        {(request) => (
          <box
            borderStyle="rounded"
            borderColor={theme().colors.warning}
            paddingLeft={1}
            paddingRight={1}
            flexDirection="column"
          >
            <text fg={theme().colors.warning} wrapMode="none" truncate>Permission required · {request().title}</text>
            <text fg={theme().colors.muted} wrapMode="none" truncate>{request().action} · {request().resource}</text>
            <Show when={request().details}>
              <text fg={theme().colors.text}>{request().details}</text>
            </Show>
            <box flexDirection="row" gap={2}>
              <text fg={theme().colors.success} onMouseUp={() => permission.answer("allow")}>[A] Allow once</text>
              <text fg={theme().colors.accent} onMouseUp={() => permission.answer("always")}>[Y] Always</text>
              <text fg={theme().colors.error} onMouseUp={() => permission.answer("deny")}>[D] Deny</text>
            </box>
          </box>
        )}
      </Show>
      <DialogHost
        colors={theme().colors}
        height={10}
        onSelect={(state: DialogState, item: DialogItem) => {
          if (state.kind === "sessions") {
            if (session.select(item.value)) {
              route.navigate({ type: "session", sessionId: item.value });
              setMessages([...session.messages]);
            }
          } else if (state.kind === "models") {
            try {
              props.providers.resolveModel(item.value);
              setModel(item.value);
              const id = session.activeSession?.id;
              if (id) props.store.updateSession(id, { model: item.value });
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause));
            }
          } else if (state.kind === "theme") {
            const selected = getTheme(item.value);
            setTheme(selected);
            try {
              writeSettings({ ...readSettings(), theme: selected.name });
            } catch (cause) {
              setError(`Theme applied, but settings were not saved: ${cause instanceof Error ? cause.message : String(cause)}`);
            }
          } else if (state.kind === "agents") {
            const selected = props.agents.get(item.value);
            if (selected && selected.mode !== "subagent") {
              setAgentName(selected.name);
              const id = session.activeSession?.id;
              if (id) props.store.updateSession(id, { agent: selected.name });
            }
          }
          dialogs.close();
        }}
      />
      <PromptComposer
        height={4}
        borderColor={busy() ? theme().colors.accent : theme().colors.border}
        colors={theme().colors}
        value={input()}
        disabled={busy() || Boolean(dialogs.dialog)}
        onChange={setInput}
        onSubmit={(value) => void submit(value)}
        onInterrupt={() => {
          agent.cancel();
          permission.denyAll();
          setBusy(false);
        }}
      />
      <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text fg={theme().colors.dim} wrapMode="none">{busy() ? "Agent is working…" : `${agentName()} · ${model() ?? "no model"}`}</text>
        <text fg={theme().colors.dim} wrapMode="none">{busy() ? "Esc: interrupt" : "Enter: send"}</text>
      </box>
    </box>
  );
}
