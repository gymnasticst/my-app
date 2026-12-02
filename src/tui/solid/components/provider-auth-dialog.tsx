/** @jsxImportSource @opentui/solid */
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import { saveCredential } from "../../../core/auth/store.js";
import { decodePasteBytes, stripAnsiSequences } from "@opentui/core";
import { useKeyboard, usePaste, useTerminalDimensions } from "@opentui/solid";
import { Dialog, DialogLayout } from "./dialog.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";
import { recordTuiTestState } from "../../test-state.js";

/** Owns provider credential entry, secure persistence and model discovery. */
export function ProviderAuthDialog(props: {
  provider?: string;
  secret: string;
  setSecret: (next: string | ((current: string) => string)) => void;
  providers: ProviderRegistry;
  colors: ThemeColors;
  setError: (next: string | undefined) => void;
  setNotice: (next: string | undefined) => void;
  onCancel: () => void;
}) {
  const dimensions = useTerminalDimensions();
  const dialogs = useDialog();

  const appendSecret = (value: string) => {
    if (!value) return;
    props.setSecret((current) => current + value);
    recordTuiTestState("provider-auth-input", { secretLength: props.secret.length + value.length });
  };

  usePaste((event) => {
    const pasted = stripAnsiSequences(decodePasteBytes(event.bytes)).replace(/[\\r\\n]/g, "");
    if (!pasted) return;
    event.preventDefault();
    event.stopPropagation();
    appendSecret(pasted);
  });

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    key.preventDefault();
    key.stopPropagation();

    if (key.name === "escape") {
      props.onCancel();
      return;
    }
    if (key.name === "backspace") {
      props.setSecret((value) => value.slice(0, -1));
      recordTuiTestState("provider-auth-input", { secretLength: Math.max(0, props.secret.length - 1) });
      return;
    }
    if (key.name === "return") {
      const provider = props.provider;
      const secret = props.secret;
      if (!provider || !secret.trim()) {
        props.setError("API key cannot be empty.");
        return;
      }
      try {
        saveCredential(provider, secret);
        props.providers.refresh(provider);
        props.setSecret("");
        props.onCancel();
        props.setError(undefined);
        props.setNotice("Credential saved for " + provider + ". Loading models…");
        void props.providers.listModels(provider, { refresh: true }).then((models) => {
          if (models.length) {
            props.setNotice(undefined);
            dialogs.open({ kind: "models", query: "", index: 0 }, models.map((id) => ({
              value: provider + "/" + id,
              label: id,
              hint: provider,
            })));
          } else {
            props.setNotice(undefined);
            props.setError("Credential saved, but no models were returned by " + provider + ".");
          }
        }).catch((cause) => {
          props.setNotice(undefined);
          props.setError(cause instanceof Error ? cause.message : String(cause));
        });
      } catch (cause) {
        props.setError(cause instanceof Error ? cause.message : String(cause));
      }
      return;
    }

    if (!key.ctrl && !key.meta && !key.super && !key.hyper && !key.option) {
      const character = key.sequence.length === 1
        ? key.sequence
        : key.name === "space"
          ? " "
          : key.name.length === 1
            ? key.name
            : "";
      if (character && character >= " ") appendSecret(character);
    }
  });

  return (
    <Dialog
      width={72}
      height={Math.max(1, Math.min(10, dimensions().height - 2))}
      backgroundColor={props.colors.bg}
      borderColor={props.colors.accent}
      onClose={props.onCancel}
    >
      <DialogLayout
        title={`API key · ${props.provider ?? "provider"}`}
        description="Credentials are stored in the local auth store."
        footer="Enter: save securely · Esc: cancel"
        accentColor={props.colors.accent}
        mutedColor={props.colors.dim}
        onClose={props.onCancel}
      >
        <text fg={props.colors.text}>{"•".repeat(props.secret.length)}▌</text>
      </DialogLayout>
    </Dialog>
  );
}
