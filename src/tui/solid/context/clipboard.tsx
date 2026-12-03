import { createContext, useContext, type JSX } from "solid-js";
import type { TuiClipboardService } from "../../clipboard.js";
export type { ClipboardContent } from "../../clipboard.js";

const ClipboardContext = createContext<TuiClipboardService>();

export function ClipboardProvider(props: { value: TuiClipboardService; children: JSX.Element }) {
  return <ClipboardContext.Provider value={props.value}>{props.children}</ClipboardContext.Provider>;
}

export function useClipboard(): TuiClipboardService {
  const value = useContext(ClipboardContext);
  if (!value) throw new Error("useClipboard must be used within a ClipboardProvider");
  return value;
}
