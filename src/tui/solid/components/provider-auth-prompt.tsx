/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js";
import type { ThemeColors } from "../../themes.js";
import { Dialog, DialogLayout } from "./dialog.js";

export function ProviderAuthPrompt(props: {
  active: boolean;
  provider?: string;
  secretLength: number;
  colors: ThemeColors;
  onCancel: () => void;
}) {
  return (
    <Show when={props.active}>
      <Dialog
        width={72}
        height={10}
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
          <text fg={props.colors.text}>{ "•".repeat(props.secretLength) }▌</text>
        </DialogLayout>
      </Dialog>
    </Show>
  );
}
