/** @jsxImportSource @opentui/solid */
import type { ProviderCoreRuntime } from "../../../core/providers/provider-core-runtime.js";
import type { Config } from "../../../core/config/schema.js";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import { createSignal, onCleanup } from "solid-js";
import { discoverConfiguredProviderModels, discoverCustomProviderModels, registerCustomProviderCore } from "../../../core/providers/custom.js";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import { DialogLayout } from "../ui/dialog.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";
import { recordTuiTestState } from "../../test-state.js";
import { printableKeyCharacter, sanitizePastedSecret } from "../controllers/provider-input.js";

/** Owns provider credential entry, secure persistence and model discovery. */
export function ProviderAuthDialog(props: {
  provider?: string;
  secret: string;
  setSecret: (next: string | ((current: string) => string)) => void;
  providerCore: ProviderCoreRuntime;
  config: Config;
  colors: ThemeColors;
  setError: (next: string | undefined) => void;
  setNotice: (next: string | undefined) => void;
  onCancel: () => void;
}) {
  const dimensions = useTerminalDimensions();
  const dialogs = useDialog();
  const [saving, setSaving] = createSignal(false);
  const cancel = () => {
    props.setNotice(undefined);
    props.onCancel();
  };
  onCleanup(() => { if (saving()) props.setNotice(undefined); });

  const appendSecret = (value: string) => {
    if (!value) return;
    const currentLength = props.secret.length;
    props.setSecret((current) => current + value);
    recordTuiTestState("provider-auth-input", { secretLength: currentLength + value.length });
  };

  usePaste((event) => {
    if (saving()) return;
    const pasted = sanitizePastedSecret(stripAnsiSequences(decodePasteBytes(event.bytes)));
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    appendSecret(pasted);
  });

  useKeyboard((key) => {
    if (key.eventType === "release" || key.name === "escape") return;
    key.preventDefault();
    key.stopPropagation();

    if (saving()) return;
    if (key.name === "backspace") {
      const currentLength = props.secret.length;
      props.setSecret((value) => value.slice(0, -1));
      recordTuiTestState("provider-auth-input", { secretLength: Math.max(0, currentLength - 1) });
      return;
    }
    if (key.name === "return") {
      const provider = props.provider;
      const secret = props.secret;
      if (!provider || !secret.trim()) {
        props.setError("API key cannot be empty.");
        return;
      }
      const requestDialog = dialogs.dialog;
      if (!requestDialog || requestDialog.kind !== "providerAuth") return;
      props.setSecret("");
      setSaving(true);
      props.setError(undefined);
      props.setNotice("Saving credential in Provider Core and loading models…");
      void (async () => {
        try {
          let models: Array<{ id: string; name: string; providerID: string }>;
          const credentialID = await props.providerCore.saveKey(provider, secret);
          await props.providerCore.activateCredential(credentialID);
          await discoverConfiguredProviderModels(props.config, provider, secret);
          models = await props.providerCore.listModels(provider);
          if (dialogs.dialog !== requestDialog) return;
          props.setNotice(undefined);
          if (!models.length) {
            cancel();
            props.setError("Credential saved, but Provider Core returned no models for " + provider + ".");
            return;
          }
          cancel();
          dialogs.open({ kind: "models", query: "", index: 0 }, models.map((item) => ({
            value: item.providerID + "/" + item.id,
            label: item.name,
            hint: provider,
          })));
        } catch (cause) {
          if (dialogs.dialog !== requestDialog) return;
          setSaving(false);
          props.setNotice(undefined);
          props.setError(cause instanceof Error ? cause.message : String(cause));
        }
      })();
      return;
    }

    if (!key.ctrl && !key.meta && !key.super && !key.hyper && !key.option) {
      appendSecret(printableKeyCharacter(key));
    }
  });

  return (
      <DialogLayout
        title={`API key · ${props.provider ?? "provider"}`}
        description="Credentials are stored in the local auth store."
        footer="Enter: save securely · Esc: cancel"
        accentColor={props.colors.accent}
        mutedColor={props.colors.dim}
        onClose={cancel}
      >
        <text fg={props.colors.text}>{"•".repeat(props.secret.length)}▌</text>
      </DialogLayout>
  );
}


/** Add an OpenAI-compatible endpoint and discover its models immediately. */
export function CustomProviderDialog(props: {
  providerCore: ProviderCoreRuntime;
  config: Config;
  colors: ThemeColors;
  setError: (next: string | undefined) => void;
  setNotice: (next: string | undefined) => void;
  onCancel: () => void;
}) {
  const dimensions = useTerminalDimensions();
  const dialogs = useDialog();
  const [name, setName] = createSignal("");
  const [baseURL, setBaseURL] = createSignal("");
  const [apiKey, setApiKey] = createSignal("");
  const [field, setField] = createSignal(0);
  const [saving, setSaving] = createSignal(false);
  const values = [name, baseURL, apiKey];
  const setters = [setName, setBaseURL, setApiKey];
  const labels = ["Provider name", "Base URL (OpenAI-compatible /v1)", "API key"];

  const append = (value: string) => {
    if (!value) return;
    const index = field();
    const length = values[index]!().length + value.length;
    setters[index]!((current) => current + value);
    recordTuiTestState("custom-provider-input", { field: labels[index] ?? "unknown", length });
  };

  const cancel = () => {
    setSaving(false);
    props.setNotice(undefined);
    props.onCancel();
  };

  onCleanup(() => {
    if (saving()) props.setNotice(undefined);
  });

  const save = () => {
    if (saving()) return;
    const requestDialog = dialogs.dialog;
    if (!requestDialog || requestDialog.kind !== "providerAdd") return;
    if (!name().trim() || !baseURL().trim() || !apiKey().trim()) {
      props.setError("Provider name, base URL and API key are required.");
      return;
    }

    setSaving(true);
    props.setError(undefined);
    props.setNotice("Checking endpoint and discovering models…");
    void (async () => {
      try {
        // Persist neither provider configuration nor credentials until a live,
        // non-empty model catalog has been discovered successfully.
        const input = { name: name(), baseURL: baseURL(), apiKey: apiKey() };
        const models = await discoverCustomProviderModels(input);
        if (dialogs.dialog !== requestDialog) return;
        const provider = await registerCustomProviderCore(props.config, props.providerCore, input, models);
        props.setNotice(undefined);
        props.setError(undefined);
        dialogs.close();
        dialogs.open(
          { kind: "models", query: "", index: 0 },
          models.map((id) => ({
            value: provider.id + "/" + id,
            label: id,
            hint: provider.name,
          })),
        );
      } catch (cause) {
        if (dialogs.dialog !== requestDialog) return;
        setSaving(false);
        props.setNotice(undefined);
        props.setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
  };

  usePaste((event) => {
    if (saving()) return;
    const pasted = sanitizePastedSecret(stripAnsiSequences(decodePasteBytes(event.bytes)));
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    append(pasted);
  });

  useKeyboard((key) => {
    if (key.eventType === "release" || key.name === "escape") return;
    key.preventDefault();
    key.stopPropagation();
    if (saving()) return;
    if (key.name === "tab" || key.name === "down") {
      setField((current) => (current + (key.shift ? 2 : 1)) % 3);
      return;
    }
    if (key.name === "up") {
      setField((current) => (current + 2) % 3);
      return;
    }
    if (key.name === "backspace") {
      const index = field();
      setters[index]!((current) => current.slice(0, -1));
      recordTuiTestState("custom-provider-input", { field: labels[index] ?? "unknown", length: Math.max(0, values[index]!().length - 1) });
      return;
    }
    if (key.ctrl && key.name === "u") {
      const index = field();
      setters[index]!("");
      recordTuiTestState("custom-provider-input", { field: labels[index] ?? "unknown", length: 0 });
      return;
    }
    if (key.name === "return") {
      if (field() < 2) setField((current) => current + 1);
      else save();
      return;
    }
    if (!key.ctrl && !key.meta && !key.super && !key.hyper && !key.option)
      append(printableKeyCharacter(key));
  });

  return (
      <DialogLayout
        title="Add custom provider"
        description="OpenAI-compatible endpoint. The API key is stored separately in the protected auth store."
        footer="Tab/↑↓: field · Enter: next/save · Ctrl+U: clear field · Esc: cancel · paste supported"
        accentColor={props.colors.accent}
        mutedColor={props.colors.dim}
        onClose={cancel}
      >
        <box flexDirection="column" gap={1}>
          {labels.map((label, index) => (
            <box flexDirection="column" gap={0}>
              <text fg={field() === index ? props.colors.accent : props.colors.muted} wrapMode="none">
                {field() === index ? "› " : "  "}{label}
              </text>
              <text fg={props.colors.text} wrapMode="none" truncate>
                {index === 2 ? "•".repeat(values[index]!().length) : values[index]!() || " "}
                {field() === index ? "▌" : ""}
              </text>
            </box>
          ))}
          <text fg={props.colors.dim} wrapMode="none">
            {saving() ? "Checking endpoint and discovering models…" : "Model discovery runs automatically after saving."}
          </text>
        </box>
      </DialogLayout>
  );
}
