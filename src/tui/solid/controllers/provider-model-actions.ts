import type { SessionStore } from "../../../core/session/db.js";
import type { SessionContextValue } from "../context/session.js";
import type { DialogContextValue } from "../context/dialog.js";
import type { Setter } from "solid-js";
import { recordTuiTestState } from "../../test-state.js";
import type { ProviderCoreRuntime } from "../../../core/providers/provider-core-runtime.js";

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
      recordTuiTestState("provider-core-list", {
        ids: items.map((item) => item.id).join(","),
        connected: items.filter((item) => item.connections.length > 0).map((item) => item.id).join(","),
      });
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
        options.setError("No models are available yet. Open Providers to connect a provider.");
      } else options.setError(undefined);
    }).catch((cause) => options.setError(cause instanceof Error ? cause.message : String(cause)));
  };

  const openProviderModels = (providerID: string) => {
    const request = ++requestID;
    options.setError("Loading models from " + providerID + "…");
    void (async () => {
      let models = await options.providerCore.listModels(providerID);
      // Existing credentials can survive upgrades while their provider's model
      // catalog is empty. Discover it lazily from the active Provider Core key.
      if (!models.length) models = await options.providerCore.discoverModels(providerID);
      if (request !== requestID || options.dialogs.dialog?.kind !== "providers") return;
      if (!models.length) {
        options.setError("No models are available for " + providerID + " after catalog discovery.");
        return;
      }
      options.setError(undefined);
      options.dialogs.open({ kind: "models", query: "", index: 0 }, models.map((item) => ({
        value: item.providerID + "/" + item.id,
        label: item.name,
        hint: providerID,
      })));
    })().catch((cause) => options.setError(cause instanceof Error ? cause.message : String(cause)));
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
      recordTuiTestState("provider-model-applied", { providerID, modelID, persist });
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
