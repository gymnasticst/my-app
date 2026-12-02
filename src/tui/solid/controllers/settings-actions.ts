import type { Accessor, Setter } from "solid-js";
import type { Config } from "../../../core/config/schema.js";
import type { AgentDefinition } from "../../../core/agent/agents.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { SessionStore } from "../../../core/session/db.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { SessionContextValue } from "../context/session.js";
import type { Theme } from "../../themes.js";
import { getTheme, THEMES } from "../../themes.js";
import { readGlobalConfigFile, readSettings, writeGlobalConfig, writeSettings } from "../../../core/config/loader.js";
import { settingLabel, settingValue, uiSettings, updateSetting } from "../../settings.js";

export interface TuiSettingsActionsOptions {
  dialogs: DialogContextValue;
  providers: ProviderRegistry;
  agents: Map<string, AgentDefinition>;
  store: SessionStore;
  session: SessionContextValue;
  theme: Accessor<Theme>;
  appConfig: Accessor<Config>;
  setTheme: Setter<Theme>;
  setModel: Setter<string | undefined>;
  agentName: Accessor<string>;
  setAgentName: Setter<string>;
  setError: Setter<string | undefined>;
  setAppConfig: Setter<Config>;
  setShowReasoning: Setter<boolean>;
  setExpanded: Setter<boolean>;
  setVerbosity: Setter<"low" | "medium" | "high">;
  setShowSidebar: Setter<boolean>;
  setShowScrollbar: Setter<boolean>;
  setGrouping: Setter<"auto" | "none">;
  setMarkdown: Setter<"source" | "rendered">;
  setImagePreview: Setter<boolean>;
  setTps: Setter<boolean>;
}

export function createTuiSettingsActions(options: TuiSettingsActionsOptions) {
  const openProvidersDialog = () => options.dialogs.open(
    { kind: "providers", query: "", index: 0 },
    options.providers.info().map((item) => ({
      value: item.id,
      label: item.name,
      hint: item.local ? "local" : item.configured ? String(item.models.length) + " models · connected" : "API key not configured",
    })).concat([{ value: "__add_custom_provider__", label: "Add custom provider", hint: "OpenAI-compatible · Base URL + API key" }]),
  );

  let modelCatalogRequest = 0;

  const openModelsDialog = () => {
    const models = options.providers.configuredModels();
    const availableProviders = options.providers.info().filter((provider) => provider.configured || provider.local);
    if (!models.length && !availableProviders.length) {
      openProvidersDialog();
      return;
    }

    const toItems = (entries: Array<{ ref: string; name: string; provider: string }>) =>
      entries.map((item) => ({
        value: item.ref,
        label: item.name,
        hint: item.provider,
      }));

    options.dialogs.open(
      { kind: "models", query: "", index: 0 },
      models.length ? toItems(models) : [{ value: "__loading__", label: "Loading available models…" }],
    );

    if (!availableProviders.length) return;
    const request = ++modelCatalogRequest;
    void Promise.allSettled(availableProviders.map(async (provider) => ({
      provider,
      ids: await options.providers.listModels(provider.id),
    }))).then((results) => {
      if (request !== modelCatalogRequest || options.dialogs.dialog?.kind !== "models") return;

      const discovered = new Map<string, { ref: string; name: string; provider: string }>();
      for (const model of models) discovered.set(model.ref, model);
      const failures: string[] = [];
      for (const result of results) {
        if (result.status === "rejected") {
          failures.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
          continue;
        }
        for (const id of result.value.ids) {
          const ref = result.value.provider.id + "/" + id;
          if (!discovered.has(ref)) {
            discovered.set(ref, {
              ref,
              name: id,
              provider: result.value.provider.name,
            });
          }
        }
      }

      const items = toItems([...discovered.values()].sort((a, b) => a.ref.localeCompare(b.ref)));
      options.dialogs.setDialogItems(items);
      if (failures.length) {
        options.setError(failures.join(" · "));
      } else if (!items.length) {
        options.setError("No models were returned by the configured providers.");
      } else {
        options.setError(undefined);
      }
    });
  };

  const openAgentsDialog = () => options.dialogs.open(
    { kind: "agents", query: "", index: 0 },
    [...options.agents.values()]
      .filter((item) => item.mode !== "subagent" && !item.hidden)
      .map((item) => ({ value: item.name, label: item.name, hint: item.description })),
  );

  const openThemesDialog = () => options.dialogs.open(
    { kind: "theme", query: "", index: 0 },
    THEMES.map((item) => ({ value: item.name, label: item.label, hint: item.name })),
  );

  const openSettingsDialog = () => {
    const supported = new Set([
      "animations", "session.thinking", "session.tool_output", "session.verbosity", "session.sidebar",
      "session.scrollbar", "session.grouping", "session.image_preview", "session.tps", "session.markdown",
    ]);
    const items = uiSettings()
      .filter((setting) => setting.id === "theme" || supported.has(setting.id))
      .map((setting) => {
        const value = setting.id === "theme"
          ? options.theme().name
          : settingValue(options.appConfig() as unknown as Record<string, unknown>, setting);
        return {
          value: setting.id,
          label: setting.title,
          hint: setting.category + " · " + settingLabel(setting, value),
        };
      });
    options.dialogs.open({ kind: "settings", query: "", index: 0 }, items);
  };


  const applySetting = (id: string) => {
    const setting = uiSettings().find((entry) => entry.id === id);
    if (!setting) return;
    const current = setting.id === "theme"
      ? options.theme().name
      : settingValue(options.appConfig() as unknown as Record<string, unknown>, setting);
    const index = setting.values.indexOf(current);
    const next = setting.values[(index + 1 + setting.values.length) % setting.values.length] ?? setting.defaultValue;
    try {
      const nextConfig = updateSetting(options.appConfig() as unknown as Record<string, unknown>, setting, next) as Config;
      if (setting.id === "theme") {
        options.setTheme(getTheme(next));
        writeSettings({ ...readSettings(), theme: next });
      } else if (setting.id === "animations") {
        writeSettings(updateSetting(readSettings(), setting, next));
      } else {
        writeGlobalConfig(updateSetting(readGlobalConfigFile(), setting, next));
      }
      options.setAppConfig(nextConfig);
      if (setting.id === "session.thinking") options.setShowReasoning(next === "show");
      if (setting.id === "session.tool_output") options.setExpanded(next === "full");
      if (setting.id === "session.verbosity") options.setVerbosity(next as "low" | "medium" | "high");
      if (setting.id === "session.sidebar") options.setShowSidebar(next !== "hide");
      if (setting.id === "session.scrollbar") options.setShowScrollbar(next === "on");
      if (setting.id === "session.grouping") options.setGrouping(next as "auto" | "none");
      if (setting.id === "session.markdown") options.setMarkdown(next as "source" | "rendered");
      if (setting.id === "session.image_preview") options.setImagePreview(next === "on");
      if (setting.id === "session.tps") options.setTps(next === "on");
      options.setError(undefined);
    } catch (cause) {
      options.setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const applyModel = (value: string) => {
    try {
      options.providers.resolveModel(value);
      options.setModel(value);
      const sessionId = options.session.activeSession?.id;
      if (sessionId) options.store.updateSession(sessionId, { model: value });
      options.setError(undefined);
    } catch (cause) {
      options.setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const applyAgent = (value: string) => {
    const selected = options.agents.get(value);
    if (!selected || selected.mode === "subagent") {
      options.setError("Unknown agent: " + value);
      return;
    }
    options.setAgentName(selected.name);
    const sessionId = options.session.activeSession?.id;
    if (sessionId) options.store.updateSession(sessionId, { agent: selected.name });
    options.setError(undefined);
  };

  const cycleAgent = (direction: number) => {
    const names = [...options.agents.values()]
      .filter((item) => item.mode !== "subagent" && !item.hidden)
      .map((item) => item.name);
    if (names.length < 2) return;
    const current = names.indexOf(options.agentName());
    const next = names[(current + direction + names.length) % names.length];
    if (!next) return;
    options.setAgentName(next);
    const sessionId = options.session.activeSession?.id;
    if (sessionId) options.store.updateSession(sessionId, { agent: next });
  };

  const applyTheme = (value: string) => {
    const selected = THEMES.find((item) => item.name === value || item.label.toLowerCase() === value.toLowerCase());
    if (!selected) {
      options.setError("Unknown theme: " + value);
      return;
    }
    try {
      options.setTheme(getTheme(selected.name));
      writeSettings({ ...readSettings(), theme: selected.name });
      options.setError(undefined);
    } catch (cause) {
      options.setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return {
    openProvidersDialog,
    openModelsDialog,
    openAgentsDialog,
    openThemesDialog,
    openSettingsDialog,
    applySetting,
    applyModel,
    applyAgent,
    applyTheme,
    cycleAgent,
  };
}
