/** @jsxImportSource @opentui/solid */
import { Match, Switch, Show, createMemo, createEffect } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
import type { ProviderRegistry } from "../../../core/providers/registry.js";
import type { ProviderCoreRuntime } from "../../../core/providers/provider-core-runtime.js";
import type { Config } from "../../../core/config/schema.js";
import type { DialogItem, DialogState } from "../context/dialog.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";
import { Dialog } from "../ui/dialog.js";
import { ProviderAuthDialog, CustomProviderDialog } from "./provider-auth-dialog.js";
import { ModelDialog } from "./model-dialog.js";
import { SelectionDialog } from "./selection-dialog.js";
import { BtwAnswerDialog } from "./btw-answer-dialog.js";
import { recordTuiTestState } from "../../test-state.js";

/** Routes dialog state to focused dialog components while preserving one shared dialog stack. */
export function DialogHost(props: {
  colors: ThemeColors;
  height?: number;
  authProvider?: string;
  secret: string;
  providers: ProviderRegistry;
  providerCore?: ProviderCoreRuntime;
  config: Config;
  selectedModel?: string;
  setSecret: (next: string | ((current: string) => string)) => void;
  setError: (next: string | undefined) => void;
  setNotice: (next: string | undefined) => void;
  onAuthCancel: () => void;
  onSelect: (state: DialogState, item: DialogItem) => void;
}) {
  const dialog = useDialog();
  const dimensions = useTerminalDimensions();
  const current = () => dialog.dialog;
  const panelWidth = () => {
    switch (current()?.kind) {
      case "btwAnswer": return 96;
      case "providerAuth": return 72;
      case "providerAdd": return 78;
      default: return 88;
    }
  };
  const panelHeight = () => {
    switch (current()?.kind) {
      case "btwAnswer": return Math.max(1, Math.min(26, dimensions().height - 2));
      case "providerAuth":
      case "providerAdd": return Math.max(1, Math.min(15, dimensions().height - 2));
      default: return Math.max(1, Math.min(props.height ?? 18, dimensions().height - 2));
    }
  };
  const close = () => {
    switch (current()?.kind) {
      case "providerAuth": dialog.pop(); return;
      case "providerAdd":
      case "btwAnswer": dialog.close(); return;
      default: dialog.pop();
    }
  };
  const providerAuth = createMemo(() => dialog.dialog?.kind === "providerAuth");
  const providerAdd = createMemo(() => dialog.dialog?.kind === "providerAdd");
  const btwAnswer = createMemo(() => dialog.dialog?.kind === "btwAnswer");
  const modelDialog = createMemo(() => dialog.dialog?.kind === "models" ? dialog.dialog : undefined);
  const selectionDialog = createMemo(() => {
    const state = dialog.dialog;
    return state && state.kind !== "providerAuth" && state.kind !== "providerAdd" && state.kind !== "btwAnswer" && state.kind !== "models" ? state : undefined;
  });

  createEffect(() => {
    recordTuiTestState("dialog-host-state", { kind: dialog.dialog?.kind ?? "closed" });
  });

  return (
    <Show when={dialog.dialog}>
      <Dialog
        width={panelWidth()}
        height={panelHeight()}
        backgroundColor={props.colors.bg}
        onClose={close}
      >
    <Switch>
      <Match when={providerAuth()}>
        <ProviderAuthDialog
          provider={props.authProvider}
          secret={props.secret}
          setSecret={props.setSecret}
          providers={props.providers}
          providerCore={props.providerCore}
          config={props.config}
          colors={props.colors}
          setError={props.setError}
          setNotice={props.setNotice}
          onCancel={props.onAuthCancel}
        />
      </Match>
      <Match when={providerAdd()}>
        <CustomProviderDialog providers={props.providers} providerCore={props.providerCore} config={props.config} colors={props.colors} setError={props.setError} setNotice={props.setNotice} onCancel={() => dialog.close()} />
      </Match>
      <Match when={btwAnswer()}>
        <BtwAnswerDialog colors={props.colors} />
      </Match>
      <Match when={modelDialog()}>
        {(state) => (
          <ModelDialog
            state={state()}
            colors={props.colors}
            height={props.height}
            selectedModel={props.selectedModel}
            onError={props.setError}
            onSelect={(item) => props.onSelect(state(), item)}
          />
        )}
      </Match>
      <Match when={selectionDialog()}>
        {(state) => (
          <SelectionDialog
            state={state()}
            colors={props.colors}
            height={props.height}
            onSelect={(item) => props.onSelect(state(), item)}
          />
        )}
      </Match>
    </Switch>
      </Dialog>
    </Show>
  );
}
