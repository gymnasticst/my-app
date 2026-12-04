import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { SessionStore } from "../../../core/session/db.js";
import type { SessionContextValue } from "../context/session.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { Setter } from "solid-js";
import { recordTuiTestState } from "../../test-state.js";
import type { ProviderCoreRuntime } from "../../../core/providers/provider-core-runtime.js";

export interface TuiProviderModelActionsOptions {
  dialogs: DialogContextValue;
  providers: ProviderRegistry;
  store: SessionStore;
  session: SessionContextValue;
  setModel: Setter<string | undefined>;
  setError: Setter<string | undefined>;
  persistModel(value: string): void;
  setAuthProvider: Setter<string | undefined>;
  setSecretInput: Setter<string>;
  onAuthCancel?: () => void;
  recordRecentModel?(value: string): void;
}

/** Owns provider entry points and asynchronous model-catalog discovery. */
export function createTuiProviderModelActions(options: TuiProviderModelActionsOptions) {
  const openProvidersDialog = () => {
    modelCatalogRequest++;
    options.dialogs.open(
    { kind: "providers", query: "", index: 0 },
    options.providers.info().map((item) => ({
      value: item.id,
      label: item.name,
      hint: item.local ? "local" : item.configured ? String(item.models.length) + " models · connected" : "API key not configured",
    })).concat([{ value: "__add_custom_provider__", label: "Add custom provider", hint: "OpenAI-compatible · Base URL + API key" }]),
    );
  };

  let modelCatalogRequest = 0;
  const openModelsDialog = () => {
    const request = ++modelCatalogRequest;
    const models = options.providers.configuredModels();
    const availableProviders = options.providers.info().filter((provider) => provider.configured || provider.local);
    if (!models.length && !availableProviders.length) {
      openProvidersDialog();
      return;
    }
    const toItems = (entries: Array<{ ref: string; name: string; provider: string }>) =>
      entries.map((item) => ({ value: item.ref, label: item.name, hint: item.provider }));
    options.dialogs.open(
      { kind: "models", query: "", index: 0 },
      models.length ? toItems(models) : [{ value: "__loading__", label: "Loading available models…" }],
    );
    if (!availableProviders.length) return;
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
          if (!discovered.has(ref)) discovered.set(ref, { ref, name: id, provider: result.value.provider.name });
        }
      }
      const items = toItems([...discovered.values()].sort((a, b) => a.ref.localeCompare(b.ref)));
      options.dialogs.setDialogItems(items);
      if (failures.length) options.setError(failures.join(" · "));
      else if (!items.length) options.setError("No models were returned by the configured providers.");
      else options.setError(undefined);
    });
  };

  const selectProvider = (providerId: string) => {
    const provider = options.providers.info().find((entry) => entry.id === providerId);
    if (!provider) {
      options.setError("Provider not found: " + providerId);
      return;
    }
    if (!provider.configured && !provider.local) {
      recordTuiTestState("provider-auth-open", { provider: provider.id });
      options.setAuthProvider(provider.id);
      options.setSecretInput("");
      options.dialogs.close();
      options.dialogs.open({ kind: "providerAuth", query: "", index: 0 }, [], options.onAuthCancel);
      return;
    }
    openProviderModels(provider.id);
  };

  const openProviderModels = (providerId: string) => {
    const provider = options.providers.info().find((entry) => entry.id === providerId);
    if (!provider) {
      options.setError("Provider not found: " + providerId);
      return;
    }
    const request = ++modelCatalogRequest;
    options.setError("Loading models from " + provider.name + "…");
    void options.providers.listModels(provider.id, { refresh: true }).then((models) => {
      if (request !== modelCatalogRequest || options.dialogs.dialog?.kind !== "providers") return;
      if (!models.length) {
        options.setError("No models returned by " + provider.name + ".");
        return;
      }
      options.setError(undefined);
      options.dialogs.open({ kind: "models", query: "", index: 0 }, models.map((id) => ({
        value: provider.id + "/" + id,
        label: id,
        hint: provider.name,
      })));
    }).catch((cause) => {
      if (request !== modelCatalogRequest || options.dialogs.dialog?.kind !== "providers") return;
      options.setError(cause instanceof Error ? cause.message : String(cause));
    });
  };

  const updateSelectedModel = (value: string, persistDefault: boolean) => {
    try {
      options.providers.splitModelRef(value);
      if (persistDefault) options.persistModel(value);
      options.setModel(value);
      const sessionId = options.session.activeSession?.id;
      if (sessionId) options.store.updateSession(sessionId, { model: value });
      options.setError(undefined);
      try { options.recordRecentModel?.(value); }
      catch (cause) { options.setError(cause instanceof Error ? cause.message : String(cause)); }
      return true;
    } catch (cause) {
      options.setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    }
  };

  const selectModel = (value: string) => updateSelectedModel(value, true);
  const applyModel = (value: string) => {
    try {
      options.providers.resolveModel(value);
      options.setModel(value);
      const sessionId = options.session.activeSession?.id;
      if (sessionId) options.store.updateSession(sessionId, { model: value });
      options.setError(undefined);
      try { options.recordRecentModel?.(value); }
      catch (cause) { options.setError(cause instanceof Error ? cause.message : String(cause)); }
    } catch (cause) {
      options.setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return { openProvidersDialog, openModelsDialog, selectProvider, openProviderModels, selectModel, applyModel };
}


/** Production provider/model selection backed exclusively by Provider Core. */
export function createProviderCoreTuiProviderModelActions(options: {
  dialogs: DialogContextValue;
  providerCore: ProviderCoreRuntime;
  store: SessionStore;
  session: SessionContextValue;
  setModel: Setter<string | undefined>;
  setError: Setter<string | undefined>;
  persistModel(value: string): void;
  setAuthProvider: Setter<string | undefined>;
  setSecretInput: Setter<string>;
  onAuthCancel?: () => void;
  recordRecentModel?(value: string): void;
}) {
  let requestID = 0;
  const integrations = () => options.providerCore.listIntegrations();
  const builtInChoices = [
    ["openai", "OpenAI"], ["anthropic", "Anthropic"], ["openrouter", "OpenRouter"],
    ["groq", "Groq"], ["deepseek", "DeepSeek"], ["xai", "xAI"], ["mistral", "Mistral"],
    ["ollama", "Ollama"], ["lmstudio", "LM Studio"],
  ] as const;
  const openProvidersDialog = () => {
    const request = ++requestID;
    // Render known provider choices immediately so keyboard selection never
    // races the asynchronous integration/credential snapshot.
    options.dialogs.open({ kind: "providers", query: "", index: 0 }, [
      ...builtInChoices.map(([id, name]) => ({
        value: id,
        label: name,
        hint: id === "ollama" || id === "lmstudio" ? "local" : "Provider Core · checking connection",
      })),
      { value: "__add_custom_provider__", label: "Add custom provider", hint: "OpenAI-compatible · Base URL + API key" },
    ]);
    void integrations().then((items) => {
      if (request !== requestID || options.dialogs.dialog?.kind !== "providers") return;
      const known = new Map(items.map((item) => [item.id, item]));
      const ids = [...new Set([...builtInChoices.map(([id]) => id), ...items.map((item) => item.id)])];
      options.dialogs.setDialogItems(ids.map((id) => {
        const item = known.get(id);
        const fallback = builtInChoices.find(([value]) => value === id);
        return {
          value: id,
          label: item?.name ?? fallback?.[1] ?? id,
          hint: id === "ollama" || id === "lmstudio" ? "local" : item?.connections.length ? "connected" : "API key not configured",
        };
      }).concat([{ value: "__add_custom_provider__", label: "Add custom provider", hint: "OpenAI-compatible · Base URL + API key" }]));
    }).catch((cause) => options.setError(cause instanceof Error ? cause.message : String(cause)));
  };

  const openModelsDialog = () => {
    const request = ++requestID;
    options.dialogs.open({ kind: "models", query: "", index: 0 }, [
      { value: "__loading__", label: "Loading available models…" },
    ]);
    void options.providerCore.listModels().then((models) => {
      if (request !== requestID || options.dialogs.dialog?.kind !== "models") return;
      const items = models.map((item) => ({
        value: item.providerID + "/" + item.id,
        label: item.name,
        hint: item.providerID,
      }));
      options.dialogs.setDialogItems(items);
      if (!items.length) {
        options.setError("No models are available. Connect a provider first.");
        openProvidersDialog();
      } else options.setError(undefined);
    }).catch((cause) => options.setError(cause instanceof Error ? cause.message : String(cause)));
  };

  const openProviderModels = (providerID: string) => {
    const request = ++requestID;
    options.setError("Loading models from " + providerID + "…");
    void options.providerCore.listModels(providerID).then((models) => {
      if (request !== requestID || options.dialogs.dialog?.kind !== "providers") return;
      if (!models.length) {
        options.setError("No models are configured for " + providerID + ".");
        return;
      }
      options.setError(undefined);
      options.dialogs.open({ kind: "models", query: "", index: 0 }, models.map((item) => ({
        value: item.providerID + "/" + item.id,
        label: item.name,
        hint: providerID,
      })));
    }).catch((cause) => options.setError(cause instanceof Error ? cause.message : String(cause)));
  };

  const selectProvider = (providerID: string) => {
    recordTuiTestState("provider-core-select", { providerID });
    if (providerID === "__add_custom_provider__") {
      options.dialogs.close();
      options.dialogs.open({ kind: "providerAdd", query: "", index: 0 }, []);
      return;
    }
    const request = ++requestID;
    void integrations().then((items) => {
      recordTuiTestState("provider-core-integrations", {
        providerID,
        ids: items.map((item) => item.id).join(","),
        connections: items.find((item) => item.id === providerID)?.connections.length ?? -1,
      });
      if (request !== requestID) return;
      const provider = items.find((item) => item.id === providerID);
      if (!provider) {
        options.setError("Provider not found: " + providerID);
        return;
      }
      const local = providerID === "ollama" || providerID === "lmstudio";
      if (!provider.connections.length && !local) {
        recordTuiTestState("provider-auth-open", { provider: providerID });
        options.setAuthProvider(providerID);
        options.setSecretInput("");
        options.dialogs.close();
        options.dialogs.open({ kind: "providerAuth", query: "", index: 0 }, [], options.onAuthCancel);
        return;
      }
      openProviderModels(providerID);
    }).catch((cause) => {
      recordTuiTestState("provider-core-integration-error", { providerID, error: cause instanceof Error ? cause.message : String(cause) });
      options.setError(cause instanceof Error ? cause.message : String(cause));
    });
  };

  const apply = (value: string, persist: boolean) => {
    const [providerID, ...modelParts] = value.split("/");
    const modelID = modelParts.join("/");
    if (!providerID || !modelID) {
      options.setError("Invalid model reference: " + value);
      return;
    }
    void options.providerCore.listModels(providerID).then((models) => {
      if (!models.some((model) => model.id === modelID)) {
        options.setError(`Model ${value} is not present in Provider Core's catalog.`);
        return;
      }
      if (persist) options.persistModel(value);
      options.setModel(value);
      const sessionId = options.session.activeSession?.id;
      if (sessionId) options.store.updateSession(sessionId, { model: value });
      options.setError(undefined);
      try { options.recordRecentModel?.(value); }
      catch (cause) { options.setError(cause instanceof Error ? cause.message : String(cause)); }
    }).catch((cause) => options.setError(cause instanceof Error ? cause.message : String(cause)));
  };
  return {
    openProvidersDialog,
    openModelsDialog,
    selectProvider,
    openProviderModels,
    selectModel: (value: string) => {
      apply(value, true);
      return true;
    },
    applyModel: (value: string) => apply(value, false),
  };
}
