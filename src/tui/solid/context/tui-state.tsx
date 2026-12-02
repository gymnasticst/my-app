/** @jsxImportSource @opentui/solid */
import { createContext, useContext, type JSX, type ParentProps } from "solid-js";
import { createComponent } from "@opentui/solid";
import type { TuiState } from "../controllers/state.js";

const TuiStateContext = createContext<TuiState>();

/** Shares the single application state with the active TUI component tree. */
export function TuiStateProvider(props: ParentProps<{ value: TuiState }>) {
  return createComponent(TuiStateContext.Provider, {
    value: props.value,
    get children() {
      return props.children;
    },
  }) as unknown as JSX.Element;
}

export function useTuiState(): TuiState {
  const value = useContext(TuiStateContext);
  if (!value) throw new Error("useTuiState must be used inside TuiStateProvider");
  return value;
}
