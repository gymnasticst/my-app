import { createMemo, type Accessor } from "solid-js";
import type { SessionMessage } from "../../../core/session/model.js";
import { buildTranscript, type ViewLine } from "../../viewport.js";
import { routeContentHeight, sessionFrameLayout, sessionSidebarFits } from "../../layout.js";
import type { Theme } from "../../themes.js";

export interface SessionViewModelOptions {
  dimensions: Accessor<{ width: number; height: number }>;
  routeType: Accessor<"home" | "session">;
  permissionPending: Accessor<boolean>;
  showSidebar: Accessor<boolean>;
  sidebarWidth: Accessor<number>;
  showScrollbar: Accessor<boolean>;
  messages: Accessor<SessionMessage[]>;
  theme: Accessor<Theme>;
  expanded: Accessor<boolean>;
  showReasoning: Accessor<boolean>;
  streaming: Accessor<boolean>;
  verbosity: Accessor<"low" | "medium" | "high">;
  grouping: Accessor<"auto" | "none">;
  markdown: Accessor<"source" | "rendered">;
  imagePreview: Accessor<boolean>;
  tps: Accessor<boolean>;
}

export interface SessionViewModel {
  contentHeight: Accessor<number>;
  transcriptWidth: Accessor<number>;
  transcript: Accessor<ViewLine[]>;
}

/**
 * Owns the reactive presentation model shared by the Home and Session routes.
 * Runtime events and persisted session state remain in their existing owners;
 * this controller derives only terminal geometry and transcript presentation.
 */
export function createSessionViewModel(options: SessionViewModelOptions): SessionViewModel {
  const contentHeight = createMemo(() => routeContentHeight(
    options.dimensions().height,
    options.routeType(),
    options.permissionPending(),
  ));
  const transcriptWidth = createMemo(() => sessionFrameLayout(
    options.dimensions().width,
    options.showSidebar() && sessionSidebarFits(options.dimensions().width, options.sidebarWidth()),
    options.showScrollbar(),
    options.sidebarWidth(),
  ).contentWidth);
  const transcript = createMemo(() => buildTranscript(options.messages(), {
    width: transcriptWidth(),
    theme: options.theme(),
    expanded: options.expanded(),
    showReasoning: options.showReasoning(),
    streaming: options.streaming(),
    verbosity: options.verbosity(),
    grouping: options.grouping(),
    markdown: options.markdown(),
    imagePreview: options.imagePreview(),
    tps: options.tps(),
  }));

  return { contentHeight, transcriptWidth, transcript };
}
