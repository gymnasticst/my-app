/** @jsxImportSource @opentui/solid */
import { TranscriptViewport } from "../components/transcript-viewport.js";
import type { ThemeColors } from "../../themes.js";
import type { ViewLine } from "../../viewport.js";

/** SolidJS port of the Home route's presentational surface. */
export function HomeScreen(props: {
  height: number;
  lines: readonly ViewLine[];
  totalLines: number;
  scrollOffset: number;
  aboveLine?: string;
  colors: ThemeColors;
}) {
  return (
    <box flexDirection="row" height={props.height} paddingLeft={1} paddingRight={1} overflow="hidden" gap={1}>
      <TranscriptViewport {...props} showScrollbar={false} />
    </box>
  );
}
