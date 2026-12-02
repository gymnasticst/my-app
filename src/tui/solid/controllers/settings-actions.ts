import type { Accessor, Setter } from "solid-js";
import type { Config } from "../../../core/config/schema.js";
import type { AgentDefinition } from "../../../core/agent/agents.js";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { SessionStore } from "../../../core/session/db.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { SessionContextValue } from "../context/session.js";
import type { Theme } from "../../themes.js";
import { getTheme, THEMES } from "../../themes.js";
import { readSettings, writeSettings } from "../../../core/config/loader.js";
import { settingLabel, settingValue, uiSettings } from "../../settings.js";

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
}

export function createTuiSettingsActions(options: TuiSettingsActionsOptions) {
  const openProvidersDialog = () => options.dialogs.open(
    { kind: "providers", query: "", index: 0 },
    options.providers.info().map((item) => ({
      value: item.id,
      label: item.name,
      hint: item.local ? "local" : item.configured ? String(item.models.length) + " models · connected" : "API key not configured",
    })),
  );

  const openModelsDialog = () => {
    const models = options.providers.configuredModels();
    if (!models.length) {
      openProvidersDialog();
      return;
    }
    options.dialogs.open(
      { kind: "models", query: "", index: 0 },
      models.map((item) => ({
        value: item.ref,
        label: item.name,
        hint: item.provider,
      })),
    );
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
      "session.thinking", "session.tool_output", "session.verbosity", "session.sidebar",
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
    applyModel,
    applyAgent,
    applyTheme,
    cycleAgent,
  };
}
