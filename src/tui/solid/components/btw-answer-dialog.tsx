/** @jsxImportSource @opentui/solid */
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { Dialog, DialogLayout } from "./dialog.js";
import type { ThemeColors } from "../../themes.js";
import { useDialog } from "../context/dialog.js";

export function BtwAnswerDialog(props: { colors: ThemeColors }) {
  const dialogs = useDialog();
  const dimensions = useTerminalDimensions();
  const answer = () => dialogs.dialogItems.find((item) => item.value === "answer")?.label ?? "";
  const question = () => dialogs.dialog?.category ?? "Side question";

  useKeyboard((key) => {
    if (key.eventType === "release" || key.name !== "escape") return;
    key.preventDefault();
    key.stopPropagation();
    dialogs.close();
  });

  return (
    <Dialog
      width={Math.min(96, dimensions().width - 2)}
      height={Math.min(26, dimensions().height - 2)}
      backgroundColor={props.colors.bg}
      borderColor={props.colors.accent}
      onClose={() => dialogs.close()}
    >
      <DialogLayout
        title="/btw"
        description={question()}
        footer="Esc: close · This answer is separate from the main conversation"
        accentColor={props.colors.accent}
        mutedColor={props.colors.dim}
        onClose={() => dialogs.close()}
      >
        <scrollbox maxHeight={Math.max(3, dimensions().height - 10)} contentOptions={{ minHeight: 0 }} scrollbarOptions={{ visible: true }}>
          <box paddingRight={1}>
            <text fg={props.colors.text} wrapMode="word">{answer()}</text>
          </box>
        </scrollbox>
      </DialogLayout>
    </Dialog>
  );
}
