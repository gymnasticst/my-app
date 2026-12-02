/** @jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, onCleanup, Show, Switch, Match, untrack } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import type { AgentRuntime } from "../../core/agent/runtime.js";
import { readGlobalConfigFile, readSettings, writeGlobalConfig, writeSettings } from "../../core/config/loader.js";
import type { PermissionQueue } from "../controllers/permission-queue.js";
import type { DialogItem, DialogState } from "../controllers/dialog-store.js";
import { applyAgentEvent } from "../events.js";
import { buildTranscript, sliceTranscript } from "../viewport.js";
import { getTheme, THEMES } from "../themes.js";
import { settingLabel, settingValue, uiSettings, updateSetting } from "../settings.js";
import type { TuiRuntime } from "../runtime.js";
import { SolidTuiProvider } from "./provider.js";
import { useAgent } from "./context/agent.js";
import { useRoute } from "./context/route.js";
import { useDialog } from "./context/dialog.js";
import { useSession } from "./context/session.js";
import { usePermission } from "./context/permission.js";
import { PromptComposer, type PromptComposerHandle } from "./components/composer.js";
import { DialogHost } from "./components/dialog-host.js";
import { SessionTabsBar } from "./components/session-tabs.js";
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
  const [openSessionIds, setOpenSessionIds] = createSignal<string[]>(props.initialSessionId ? [props.initialSessionId] : []);
  const [closedSessionIds, setClosedSessionIds] = createSignal<string[]>([]);
  const [appConfig, setAppConfig] = createSignal(props.config);
  const [showReasoning, setShowReasoning] = createSignal(true);
  const [expanded, setExpanded] = createSignal(false);
  const [verbosity, setVerbosity] = createSignal<"low" | "medium" | "high">("medium");
  const [showSidebar, setShowSidebar] = createSignal(true);
  const [showScrollbar, setShowScrollbar] = createSignal(true);
  const [grouping, setGrouping] = createSignal<"auto" | "none">("auto");
  const [markdown, setMarkdown] = createSignal<"source" | "rendered">("rendered");
  const [imagePreview, setImagePreview] = createSignal(false);
  const [tps, setTps] = createSignal(true);
  const [model, setModel] = createSignal(props.initialModel);
  const [agentName, setAgentName] = createSignal(props.initialAgent);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [messages, setMessages] = createSignal([...session.messages]);
  const [scrollOffset, setScrollOffset] = createSignal(0);
  const [composer, setComposer] = createSignal<PromptComposerHandle>();

  useKeyboard((key) => {
    if (dialogs.dialog) return;
    if (!composer()?.isFocused()) {
      if (key.name === "pageup") {
        key.preventDefault();
        setScrollOffset((offset) => Math.min(Math.max(0, transcript().length - contentHeight()), offset + Math.max(1, contentHeight() - 2)));
        return;
      }
      if (key.name === "pagedown") {
        key.preventDefault();
        setScrollOffset((offset) => Math.max(0, offset - Math.max(1, contentHeight() - 2)));
        return;
      }
      if (key.ctrl && key.name === "home") {
        key.preventDefault();
        setScrollOffset(Math.max(0, transcript().length - contentHeight()));
        return;
      }
      if (key.ctrl && key.name === "end") {
        key.preventDefault();
        setScrollOffset(0);
        return;
      }
    }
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
    if (key.ctrl && key.name === "p") {
      key.preventDefault();
      dialogs.open({ kind: "providers", query: "", index: 0 }, props.providers.info().map((item) => ({
        value: item.id,
        label: item.name,
        hint: item.local ? "local" : item.configured ? String(item.models.length) + " models · connected" : "API key not configured",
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
    if (key.ctrl && key.sequence === ",") {
      key.preventDefault();
      const supported = new Set([
        "session.thinking", "session.tool_output", "session.verbosity", "session.sidebar",
        "session.scrollbar", "session.grouping", "session.image_preview", "session.tps", "session.markdown",
      ]);
      const items = uiSettings()
        .filter((setting) => setting.id === "theme" || supported.has(setting.id))
        .map((setting) => {
          const value = setting.id === "theme" ? theme().name : settingValue(appConfig() as unknown as Record<string, unknown>, setting);
          return { value: setting.id, label: setting.title, hint: `${setting.category} · ${settingLabel(setting, value)}` };
        });
      dialogs.open({ kind: "settings", query: "", index: 0 }, items);
      return;
    }
    if (key.ctrl && key.shift && key.name === "t") {
      key.preventDefault();
      reopenSessionTab();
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
    if (!untrack(openSessionIds).includes(active.id)) setOpenSessionIds((ids) => [...ids, active.id].slice(-9));
    if (active.model) setModel(active.model);
    if (active.agent) setAgentName(active.agent);
  });

  const unsubscribe = agent.subscribe((event) => {
    if (event.type === "session.created") {
      session.refresh();
      session.select(event.sessionId);
      setOpenSessionIds((ids) => ids.includes(event.sessionId) ? ids : [...ids, event.sessionId].slice(-9));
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

  const switchSession = (id: string) => {
    if (id === session.activeSession?.id) {
      setOpenSessionIds((ids) => ids.includes(id) ? ids : [...ids, id].slice(-9));
      route.navigate({ type: "session", sessionId: id });
      return;
    }
    if (busy()) {
      agent.cancel();
      permission.denyAll();
      setBusy(false);
    }
    setOpenSessionIds((ids) => ids.includes(id) ? ids : [...ids, id].slice(-9));
    route.navigate({ type: "session", sessionId: id });
  };

  const createNewSession = () => {
    if (busy()) {
      agent.cancel();
      permission.denyAll();
      setBusy(false);
    }
    const created = session.create({ agent: agentName(), model: model() });
    setOpenSessionIds((ids) => [...ids.filter((id) => id !== created.id), created.id].slice(-9));
    route.navigate({ type: "session", sessionId: created.id });
    setMessages([]);
    setInput("");
    setError(undefined);
  };

  const closeSessionTab = (id: string) => {
    const current = openSessionIds();
    const index = current.indexOf(id);
    if (index < 0) return;
    const next = current.filter((value) => value !== id);
    setOpenSessionIds(next);
    setClosedSessionIds((ids) => [...ids.filter((value) => value !== id), id].slice(-9));
    if (session.activeSession?.id !== id) return;
    if (busy()) {
      agent.cancel();
      permission.denyAll();
      setBusy(false);
    }
    const fallback = next[Math.min(index, next.length - 1)];
    if (fallback) {
      session.select(fallback);
      route.navigate({ type: "session", sessionId: fallback });
      setMessages([...session.messages]);
    } else {
      route.navigate({ type: "home" });
      setMessages([]);
    }
  };

  const reopenSessionTab = () => {
    const closed = closedSessionIds();
    for (let index = closed.length - 1; index >= 0; index--) {
      const id = closed[index];
      if (!id) continue;
      const stored = props.store.getSession(id);
      if (!stored || stored.directory !== props.directory) continue;
      setClosedSessionIds(closed.slice(0, index));
      switchSession(id);
      return;
    }
    setClosedSessionIds([]);
  };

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

    const active = session.activeSession;
    const target = route.data.type === "session" && active && openSessionIds().includes(active.id)
      ? active
      : session.create({ agent: agentName(), model: selectedModel });
    setOpenSessionIds((ids) => ids.includes(target.id) ? ids : [...ids, target.id].slice(-9));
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
    expanded: expanded(),
    showReasoning: showReasoning(),
    streaming: busy(),
    verbosity: verbosity(),
    grouping: grouping(),
    markdown: markdown(),
    imagePreview: imagePreview(),
    tps: tps(),
  }));
  const visible = createMemo(() => sliceTranscript(transcript(), contentHeight(), scrollOffset()));
  const sessions = createMemo(() => session.sessions.map((item) => ({ id: item.id, title: item.title })));
  const openTabs = createMemo(() => openSessionIds().flatMap((id) => {
    const item = session.sessions.find((entry) => entry.id === id);
    return item ? [{ id: item.id, title: item.title }] : [];
  }));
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
      <SessionTabsBar
        sessions={openTabs()}
        activeSessionId={session.activeSession?.id}
        colors={theme().colors}
        onSelect={switchSession}
        onClose={closeSessionTab}
        canReopen={closedSessionIds().length > 0}
        onReopen={reopenSessionTab}
        onNew={createNewSession}
      />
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
            showSidebar={showSidebar() && dimensions().width >= 100}
            showScrollbar={showScrollbar()}
            sessions={sessions()}
            currentSessionId={session.activeSession?.id}
            onSelectSession={switchSession}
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
            switchSession(item.value);
          } else if (state.kind === "providers") {
            const provider = props.providers.info().find((entry) => entry.id === item.value);
            if (!provider) {
              setError("Provider not found: " + item.value);
            } else if (!provider.configured && !provider.local) {
              setError("Provider " + provider.name + " is not connected. Run the auth login command for this provider, then reopen the provider list.");
            } else {
              setError("Loading models from " + provider.name + "…");
              void props.providers.listModels(provider.id, { refresh: true }).then((models) => {
                setError(models.length ? undefined : "No models returned by " + provider.name + ".");
                dialogs.open({ kind: "models", query: "", index: 0 }, models.map((id) => ({
                  value: provider.id + "/" + id,
                  label: id,
                  hint: provider.name,
                })));
              }).catch((cause) => {
                setError(cause instanceof Error ? cause.message : String(cause));
              });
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
          } else if (state.kind === "settings") {
            const setting = uiSettings().find((entry) => entry.id === item.value);
            if (setting) {
              const current = setting.id === "theme" ? theme().name : settingValue(appConfig() as unknown as Record<string, unknown>, setting);
              const index = setting.values.indexOf(current);
              const next = setting.values[(index + 1 + setting.values.length) % setting.values.length] ?? setting.defaultValue;
              try {
                const nextConfig = updateSetting(appConfig() as unknown as Record<string, unknown>, setting, next) as typeof props.config;
                if (setting.id === "theme") {
                  setTheme(getTheme(next));
                  writeSettings({ ...readSettings(), theme: next });
                } else if (setting.id === "animations") {
                  writeSettings(updateSetting(readSettings(), setting, next));
                } else {
                  writeGlobalConfig(updateSetting(readGlobalConfigFile(), setting, next));
                }
                setAppConfig(nextConfig);
                if (setting.id === "session.thinking") setShowReasoning(next === "show");
                if (setting.id === "session.tool_output") setExpanded(next === "full");
                if (setting.id === "session.verbosity") setVerbosity(next as "low" | "medium" | "high");
                if (setting.id === "session.sidebar") setShowSidebar(next !== "hide");
                if (setting.id === "session.scrollbar") setShowScrollbar(next === "on");
                if (setting.id === "session.grouping") setGrouping(next as "auto" | "none");
                if (setting.id === "session.markdown") setMarkdown(next as "source" | "rendered");
                if (setting.id === "session.image_preview") setImagePreview(next === "on");
                if (setting.id === "session.tps") setTps(next === "on");
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause));
              }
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
        onReady={setComposer}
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
