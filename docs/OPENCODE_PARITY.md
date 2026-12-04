# CodeAgent ↔ OpenCode feature parity

## Authoritative replacement target

This document is now a source-to-port ledger for a **complete OpenCode architecture replacement**, not merely a comparison of features. The previous CodeAgent implementation inventory below is historical and describes the legacy system being removed. It is not permission to retain those implementations.

Pinned upstream reference:
- Repository: https://github.com/anomalyco/opencode
- Branch observed: `dev`
- Commit: `0d7474c9f4cbbb155638dc2bcd39d1b85d08c849`

Final invariant: one OpenCode-derived application/runtime adapted for CodeAgent branding and explicit product requirements. The old CodeAgent TUI and backend must be absent from production execution paths and package contents. No hidden delegation, compatibility facade, fallback, dual provider/session/tool registry or duplicate runtime state is allowed.

## Verified source-port additions — 2026-12-03

These are bounded, tested slices from the pinned upstream revision. They do not
satisfy the complete provider or session-runner domains.

| Upstream source | CodeAgent implementation | Scope currently implemented | Status / remaining work |
| --- | --- | --- | --- |
| `packages/core/src/provider.ts` | `packages/core/src/provider.ts` | Provider/model catalog state, scoped transforms, immutable revision-cached snapshots, settings/header/body overlays, native option projection, timeout/encoding/TLS policies, dynamic provider package import and validation | Partial. Configured providers can be activated and populated from validated `Config.Info`; models.dev catalog loading, config watch/reload and the full upstream integration plugin chain remain absent. |
| `packages/core/src/model.ts` | `packages/core/src/model.ts` | Provider-backed model catalog, model settings/headers/body inheritance, availability/type filtering, default and small-model selection; config overlays and configured default model are applied by `provider-config.ts` | Partial. Location-aware catalog loading, models.dev discovery, full reasoning/variant synthesis and config reload remain absent. |
| `packages/core/src/model-resolver.ts` | `packages/core/src/model-resolver.ts` | Request-local variant overlays, cache-policy protection, typed unavailable-variant errors, catalog-backed provider package loading, saved active credential lookup, provider-specific key/OAuth option projection and config-driven provider/model activation | Partial. OAuth refresh, full external credential source handling, TUI integration and media/decision models remain absent. |
| `packages/core/src/config-runtime.ts` | `packages/core/src/config-runtime.ts` | Validated Effect-schema config loading from global/project `ca.json` and `ca.jsonc`, ancestor and `.ca/` precedence, explicit file and environment overrides, recursive object merge and source reporting | Partial. File watching/reload, remote/managed config, config integration documents and full normalization/discovery parity remain absent. |
| `packages/core/src/session/runner/model.ts` | `packages/core/src/session/runner/model.ts` | Session/agent/default model selection precedence, typed errors, `experimental.model.resolve` hook, same-provider-only override boundary and production composition through `ModelRuntime.Service`; session selection constructs the selected provider LanguageModel through the package resolver | Partial. Durable SessionRunner drain, TUI credential lifecycle, production AgentRuntime cutover and prompt/tool execution remain absent. |
| `packages/core/src/session/runner/index.ts` | `packages/core/src/session/runner/index.ts` | Runner position, drain result and continuation-boundary contract | Partial. Production LLM/tool runner and complete session execution loop remain absent; retry and maximum-step policies are supporting modules but are not yet connected to a live drain. |
| `packages/core/src/model-retry.ts` | `packages/core/src/model-retry.ts` | Provider retry schedules, bounded Retry-After, one-hour unreachable-host policy, timeout retry cap and one-shot pre-send classification; runtime error classification is injected to preserve the package boundary | Partial. Retry helpers are tested but not yet called by the production model request path. |
| `packages/core/src/session/runner/retry.ts` | `packages/core/src/session/runner/retry.ts` | Session retry hook can veto/adjust decisions; retry scheduling is persisted through the durable `session.retry.scheduled` event before waiting | Partial. Adapter is tested but awaits the production `SessionStep`/LLM drain integration. |
| `packages/core/src/session/runner/max-steps.ts` | `packages/core/src/session/runner/max-steps.ts` | Exact text-only maximum-step handoff prompt that explicitly disables tools and requires completed/remaining work summaries | Partial. Prompt is tested but awaits the production LLM step limit integration. |
| `packages/core/src/util/wildcard.ts` | `packages/core/src/util/wildcard.ts` | OpenCode wildcard matching, separator normalization and optional case-insensitive matching | Partial. Used by the permission policy; broader tool and config consumers are not yet ported. |
| `packages/core/src/permission/policy.ts` | `packages/core/src/permission/policy.ts` | Ordered override layers, ask-only fallback, resource effect lattice, reachable-effect analysis, scoped/relevant rule reporting and filesystem-aware case handling | Partial. Pure policy engine is tested but the permission request/approval service and tool execution integration remain absent. |
| `packages/core/src/session/runner/live-tool-metadata.ts` | `packages/core/src/session/runner/live-tool-metadata.ts` | Ephemeral progress overlay for running tool parts on session reads, without mutating completed parts or durable message state | Partial. Overlay is tested but awaits session projector and tool execution integration. |
| `packages/core/src/permission.ts` error contracts | `packages/core/src/permission/error.ts` | Typed Blocked, Corrected and Declined permission settlement errors used across tool boundaries | Partial. Error contracts are available; interactive permission service, saved approvals and plugin evaluation are not yet ported. |
| `packages/core/src/tool/runtime.ts` | `packages/core/src/tool/runtime.ts` | Input/output validation for Effect, Standard Schema and raw JSON Schema; provider-facing definition generation; normalized results and permission-error preservation | Partial. Runtime is tested but image normalization, Code Mode schema overrides, plugin hooks and production runner integration remain open. |
| `packages/core/src/tool.ts` | `packages/core/src/tool.ts` | Direct tool registry, stable definitions, namespace validation, hidden/blanket-deny filtering and immutable execution snapshots with required authorization callback | Partial. Code Mode catalogs, nested tool calls, plugin registration, live config reload and full permission service integration remain open. |
| `packages/core/src/filesystem/safe-path.ts` | `packages/core/src/filesystem/safe-path.ts` | Canonical workspace path resolution with lexical traversal and symlink-escape rejection for reads/writes | Partial. Local workspace enforcement is tested; OpenCode machine/external-directory access still needs the full FileAccess service. |
| `packages/core/src/tool/plugin/read.ts` | `packages/core/src/tool/plugin/read.ts` | Bounded, numbered text and directory reads with pagination, UTF-8/binary rejection and workspace authorization boundary | Partial. Image/PDF ingestion, virtual skills, instruction discovery and machine-backed filesystems remain open. |
| `packages/core/src/tool/plugin/write.ts` | `packages/core/src/tool/plugin/write.ts` | Atomic same-directory file creation/overwrite with mode 0600 and symlink-safe workspace resolution | Partial. Edit/diff, snapshots/undo, watcher events, LSP diagnostics and external-directory approvals remain open. |
| `packages/core/src/tool/plugin/edit.ts` | `packages/core/src/tool/plugin/edit.ts` | Exact single/replace-all text edits, typographic normalization, trailing-whitespace matching, LF/CRLF preservation, atomic replacement and before/after metadata | Partial. Permission-safe miss hints, full diff/snapshot integration, LSP diagnostics and concurrent cross-process file locks remain open. |
| `packages/core/src/filesystem/search.ts` | `packages/core/src/filesystem/search.ts` | Deterministic bounded file traversal, hidden/generated-directory policy, symlink skipping and recursive glob-pattern compilation | Partial. Git ignore integration, machine filesystems and external directory search are not yet ported. |
| `packages/core/src/tool/plugin/glob.ts` | `packages/core/src/tool/plugin/glob.ts` | Recursive ** / segment / brace / character-class file matching with stable order, search roots and result caps | Partial. OpenCode's complete ignore/config semantics and live watcher integration remain open. |
| `packages/core/src/tool/plugin/grep.ts` | `packages/core/src/tool/plugin/grep.ts` | Bounded UTF-8 content search with regex/literal modes, case handling, glob filters, line numbers and high-complexity regex rejection | Partial. Ripgrep parity, context lines, file-type filters and full .gitignore semantics remain open. |
| `packages/core/src/tool/plugin/edit.ts` | `packages/core/src/tool/plugin/edit.ts` | Exact-match text replacement, ambiguity rejection by default, explicit replace-all and atomic replacement within the canonical workspace | Partial. OpenCode line-ending/whitespace-tolerant matching, edit diff previews, undo snapshots, watcher events and LSP diagnostics remain open. |
| `packages/core/src/tool/builtins.ts` | `packages/core/src/tool/builtins.ts` | Registers read, write and edit against the new registry for each workspace | Partial. Tool catalog is not yet wired into the live session runner or full OpenCode tool inventory. |
| `packages/core/src/tool/builtins.ts` | `packages/core/src/tool/builtins.ts` | Registers edit, glob, grep, read and write built-ins into the new Tool Registry for a project directory | Partial. The rest of the OpenCode built-in catalog and live session runner registration remain open. |
| `packages/ai/src/index.ts`, `packages/ai/src/ai.ts` | `packages/core/src/ai-runtime.ts` | Scoped loading of the pinned upstream Promise AI client, async stream adaptation to Effect Stream, typed stream failures and client disposal | Partial. Provider/model streaming is now callable through the new model runtime; session runner, tool execution, retry and media/decision integration remain outstanding. |
| `packages/core/src/session/runner/model.ts`, `packages/core/src/session/model-request.ts` | `packages/core/src/model-runtime.ts` | Catalog reference resolution to provider LanguageModel and forwarding prepared request fields into the upstream AI stream | Partial. Not yet connected to durable session history, prompt preparation, step lifecycle or production SessionRunner. |

| `packages/core/src/aisdk-native.ts` | `packages/core/src/aisdk-native.ts` | AI SDK prefix normalization, package-scope migration, built-in provider package mapping and provider-specific protocol routes | Partial. Full settings rewrite/migration remains absent. |
| `packages/util/src/npm.ts` | `packages/core/src/npm.ts` | Scoped package-root parsing, pinned OpenCode AI package version, isolated npm cache installation and exported subpath resolution; install scripts are disabled by default | Partial. Git package sources, version tracking/update/rollback, cache generations and retention are not yet ported. |
| `packages/core/src/credential.ts`, `packages/core/src/credential/sql.ts` | `packages/core/src/credential-store.ts` | SQLite credential records for key/OAuth/external values, one active credential per integration, atomic activate/remove replacement, restrictive database file permissions, update/list/get and credential lifecycle events | Partial. OAuth refresh locking, legacy credential migration, external source refresh/revoke and application/CLI wiring remain absent. |
| `packages/core/src/form.ts` | `packages/core/src/form.ts` | Scoped forms with deferred ask/reply/cancel lifecycle, pending-form listing, terminal-state retention, field/answer validation, conditions and typed lifecycle errors | Partial. TUI rendering and integration OAuth/command form orchestration are not yet wired. |
| `packages/core/src/integration.ts`, `packages/core/src/integration/connection.ts` | `packages/core/src/integration-runtime.ts` | Integration registration/list/get, saved and environment connection discovery, key/external credential creation, active selection, resolve, activate/remove, status projection and form answer validation | Partial. OAuth authorization attempts, command methods, automatic refresh/revoke and provider-specific integration registrations remain absent. |

Verification for the provider/model/config runtime slice: CI run [#2141](https://github.com/gymnasticst/my-app/actions/runs/47233841233), commit `838ec454574417926e093605c534165af75597e3`: typecheck, 563 tests (562 passed, 1 skipped, 0 failed), build, installer syntax, public archive install, CLI smoke/upgrade dry-run and uninstall all passed.

These modules provide catalog state, session model precedence, typed provider-package initialization, native package mapping, isolated npm-backed package loading, saved-credential projection into provider package options, provider LanguageModel construction and a scoped upstream AI streaming bridge. `ProviderConfig.apply` applies validated provider/model overlays, merges configured key/environment methods into existing integrations without discarding provider-plugin OAuth/key methods or their form validation, and sets the configured default model. `ConfigRuntime.load` discovers and validates global/project `ca.json` and `ca.jsonc` documents, merges ancestor and `.ca/` sources in precedence order, supports explicit file and environment overrides, and reports source paths. `ModelResolver.live` and `ModelRuntime.live` can consume either validated config or a project directory. End-to-end tests configure a custom provider/model, verify default selection, save and activate a key in SQLite, construct the provider model, stream through the AI client and confirm the active credential replaces a stale configured key; config tests cover JSONC precedence and typed parse failures. The credential store persists key/OAuth/external values and active selection in SQLite. IntegrationRuntime resolves saved/environment connections and validates form answers; OAuth authorization/automatic refresh/revoke and TUI form rendering remain incomplete; config-driven integration method merging is covered by tests and preserves existing plugin methods. `SessionRunnerModel` resolves through `ModelRuntime`, but the production `AgentRuntime` still uses the legacy provider execution path. They are **not yet a complete provider/session runtime**: config watch/reload, remote/managed config, models.dev catalog discovery, TUI credential integration, durable prompt/history preparation, production `AgentRuntime` cutover and SessionRunner drain, tool execution, retry policy, compaction and media/decision execution remain outstanding. No provider/model feature is marked complete on the basis of catalog or bridge tests alone.

### Replacement domains

| Domain | Upstream source area | CodeAgent destination | Current status | Required evidence |
| --- | --- | --- | --- | --- |
| Application/bootstrap | `packages/cli`, `packages/core`, `packages/server` | To be mapped | Missing — full port not started | Entrypoint/runtime graph and lifecycle integration tests |
| Session domain, store, history and projector | `packages/core/src/session/{schema,event,message,error,store,history,projector,inbox}.ts` | `packages/core/src/session/` | Partial — OpenCode session/message contracts, SQLite persistence, transactionally sequenced aggregate events in the shared versioned Bus event log, atomic session-projection/event commits, post-commit event delivery without duplicate appends, migration from legacy `session_events`, restart recovery, ordered transcript loading, settled preview, synthetic/incomplete assistant lookup, filtered cursor pagination for sessions and messages, idempotent durable deletion with transcript cascade, OpenCode inbox boundary planning, durable steer/queue admission, cancellation, delivery changes, event-log recovery, prompt promotion, concurrent delivery protection and promoted-retry deduplication, plus durable execution lifecycle transitions, replayable busy/idle/outcome state, atomic write-ahead claims, shutdown claim retention, generation-based restart recovery, and the OpenCode RunCoordinator state machine (per-key serialization, coalesced wake scopes, interrupt, join and await-idle) plus SessionExecutionRuntime composition (durable start/settle transitions, typed failure/interruption mapping and retained-claim resume) are implemented and tested; the actual provider/agent drain, automatic startup scheduling, control execution, native provider-window replay, part/blob hydration, compaction execution, revert, remaining event projections and application integration remain outstanding | Port control execution, native provider-window replay, parts/blob hydration, compaction execution, fork/revert and remaining durable event projections; integrate the service and inbox into the new application runtime and remove legacy session storage |
| Core event bus | `packages/core/src/bus.ts` | `packages/core/src/bus.ts` + `packages/core/src/event-log.ts` | Partial — typed ephemeral publish/subscribe and durable publications are implemented; durable events commit to a versioned SQLite aggregate log, sequence per aggregate, validate against the durable manifest, support cursor replay and restart recovery, emit a stable `log.synced` watermark, and follow live commits through subscribe-before-replay wake subscriptions. Atomic `publishAll` batches, rollback on schema failure, exclusive aggregate ownership claims, owner inspection/release, strict owner enforcement on append, aggregate history removal, durable location/metadata persistence, location-scoped subscriptions and session-aware routing are implemented. The routing projection tracks created sessions, routes forks to their parent's location, delivers moves to both old and new locations, routes subsequent events to the destination and clears deleted sessions; replay rebuilds the projection. SessionStore shares the configured database, attaches session location references to events and publishes its transactionally committed event by ID, avoiding a second append | Port location-aware routing, owner claims, batch publication, transactional projectors for all aggregate domains, version-upgrade replay and complete upstream routing; unify database ownership across services and processes |
| Agent domain service | `packages/core/src/agent.ts` | `packages/core/src/agent.ts` | Partial — upstream agent state/editor/default resolution and event notification service ported and covered by tests; not yet connected to configuration loading, provider resolution or application bootstrap | Port config transforms and full application lifecycle integration; remove legacy AgentRuntime only after all agent workflows are covered |
| Core state engine | `packages/core/src/state.ts` | `packages/core/src/state.ts` | Partial — upstream scoped transform/rebuild engine, batching, shutdown, grouped registration failure isolation and change projection are ported into a new package boundary; not yet wired to OpenCode domain services | Add State lifecycle/batch/group tests and port Bus/State consumers; no legacy core runtime may be used as fallback |
| Core schema and event contracts | `packages/schema/src` | `packages/schema/src` | Partial — ported Agent, Automation, Model, Tool, Prompt, Session/Message, Provider/Integration/Credential, Permission, Project/Location/Workspace, MCP, PTY, Worktree, VCS, Filesystem, Question, Plugin, Artifact, TokenUsage/Money, session lifecycle, prompt input/transfer and multiple event domains; ported all 87 root modules plus 20 config modules and all 4 version-one modules at the pinned revision, including Config, RPC, Generate/BlobStore, machine/space/push, Goal and PTY ticket; source coverage is complete but Effect decode/encode parity suites and package-boundary build are still pending | Run Effect decode/encode suites, reconcile every upstream schema module and event version, then package-boundary build |
| TUI runtime and routes | `packages/tui/src` | `src/tui/solid` (transitional) | Partial — current SolidJS UI is not 1:1 | Source-to-component map, matching terminal captures, PTY interaction tests |
| Backend/server/API | `packages/server/src` | `src/server` (legacy) | Missing — replace, do not wrap | Request/event contract tests and end-to-end server tests |
| Agent loop and context | `packages/core/src/agent*`, session/context modules | `src/core/agent`, `src/core/context` (legacy) | Missing — replace | Streaming/tool-loop, compaction, cancellation and session lifecycle tests |
| Providers and model protocols | `packages/ai/src`, `packages/core/src/provider*` | `packages/core/src/{provider,model,model-resolver,model-runtime,ai-runtime}.ts` (partial replacement); `src/core/providers/provider-core-config.ts` (new one-way config projection); `src/core/providers`, `src/core/auth` (legacy) | Partial — provider/model catalog, npm-backed package loading, LanguageModel construction and upstream AI streaming primitives exist and have isolated unit coverage; the CLI-to-Provider-Core config projection now maps built-in/custom provider packages, model options, limits, capabilities, endpoint headers and environment credential names without copying API keys. This projection is not yet consumed by the production request path: `src/core/agent/runtime.ts` still uses legacy `ProviderRegistry` and `providerInstance.stream()`. | Production AgentRuntime cutover, durable Provider Core credential activation and TUI integration, live models.dev discovery, real OpenAI-compatible/Anthropic protocol fixtures, session drain/tool integration and legacy-path removal |
| Tools and permissions | `packages/core/src/tool*`, permission modules | `src/core/tools`, `src/core/permission` (legacy) | Missing — replace | Tool schema/permission integration tests and filesystem/shell safety tests |
| Storage and migrations | `packages/core/src/database`, session/storage modules | `src/core/session` (legacy) | Missing — replace | Migration tests, restart/recovery and concurrent-session tests |
| Configuration | `packages/core/src/config*` | `src/core/config` (legacy) | Missing — replace | Layering, validation, reload and project/global precedence tests |
| MCP/plugins/skills/hooks | `packages/core/src` extension modules and plugin packages | `src/core/mcp`, `src/core/plugin` (legacy) | Missing — replace | Lifecycle, trust, permissions and extension integration tests |
| CLI and distribution | `packages/cli` | `src/cli`, `bin/ca.js` (transitional) | Partial | Command contract, non-interactive, install/upgrade/uninstall tests |

The destination paths above are current legacy locations for orientation only; they are not a requirement to preserve them. Ported modules may and should move to upstream-aligned package boundaries.

### Removal gate

- [ ] Pin the exact upstream commit and maintain the source-to-port ledger for every upstream module in scope.
- [ ] Replace the CodeAgent TUI runtime and remove all legacy UI entrypoints/components/fallbacks.
- [ ] Replace the CodeAgent backend/runtime; no production imports or calls into legacy CodeAgent core services.
- [ ] Replace provider/auth/model registry, session/message storage, agent loop, tool registry, permission engine and server/event infrastructure.
- [ ] Replace configuration, MCP/plugin/skill/formatter lifecycle and other in-scope extension subsystems.
- [ ] Add isolated one-time user-data migration only where required; no old runtime dependency.
- [ ] Remove obsolete source, tests, scripts, dependencies, package contents and documentation.
- [ ] Verify by repository-wide symbol/import search, package manifest inspection, dependency graph and production runtime traces.
- [ ] Complete upstream-vs-CodeAgent visual and behavioral tests at identical terminal dimensions.
- [ ] Complete backend integration tests for session lifecycle, provider auth/discovery, streaming, tools/permissions, MCP/plugins, configuration and CLI.
- [ ] Build, typecheck, unit, integration, PTY, installer and supported-platform checks pass.

Do not mark a domain implemented because the old CodeAgent feature already exists. It is implemented only after the OpenCode-derived implementation replaces it and the old implementation is removed.

---

Audit date: 2026-12-03  
CodeAgent repository: https://github.com/gymnasticst/my-app  
Upstream reference: https://github.com/anomalyco/opencode  
Documentation reference: https://opencode.ai/docs/

This ledger compares the current public OpenCode documentation and source
surface with the actual CodeAgent source tree. It is intentionally conservative:
a feature is not marked complete merely because a similarly named file or
command exists. "Implemented" means a meaningful path exists in CodeAgent;
test coverage and production readiness are recorded separately.

## Status legend

- **Implemented** — usable functionality exists in CodeAgent.
- **Partial** — a narrower/basic implementation exists, but important OpenCode
  behaviour is missing or not yet verified.
- **Missing** — no corresponding implementation was found in the current tree.
- **Out of CLI scope** — a separate OpenCode product surface, not part of this
  terminal CLI acceptance target. The HTTP API/SDK integration still has its
  own line below.

## TUI architecture status

The active CLI TUI is SolidJS + `@opentui/solid`; the previous React renderer and React TUI source have been removed. `src/tui/run.tsx` starts the Solid renderer and `src/tui/solid/provider.tsx` composes route, dialog, session, permission and agent contexts. Navigation now uses a Solid-native `RouteProvider` backed by `createStore`/`reconcile`, with validated Home and Session startup routes, a typed Plugin route and `useRouteData`; the old framework-neutral `controllers/route-store.ts` has been removed. Home and Session are separate route components; Home now uses the centered composer surface without a non-OpenCode recent-session rail, while Session now places the transcript directly in the primary pane without a redundant fixed title banner, keeps its footer composer and todo panel, and provides a responsive, user-resizable session-context sidebar on the right showing goal, task progress, usage and timestamps; its preferred width is persisted in the global configuration. Dialog state now lives in a Solid-native `DialogProvider` stack with per-entry close callbacks, focus restoration, centralized Escape/Ctrl+C handling and provider-auth cleanup. `components/dialog-host.tsx` renders a single shared surface from `ui/dialog.tsx`; dialog content components no longer own separate full-screen overlays, and the old framework-neutral `controllers/dialog-store.ts` plus per-component dialog surface have been removed. The shared `ui/dialog-select.tsx` now owns searchable filtering, keyboard navigation, paste input, viewport slicing and the model-favorite action; both the generic selection dialog and model picker consume this component, replacing their duplicated list handling. The provider exposes common `Dialog`, `DialogLayout`, header/footer, button and selection primitives. Provider discovery, asynchronous model catalog loading and provider-to-model transitions share one controller with stale-request invalidation. The shared visual shell is isolated in `components/app-shell.tsx`; it owns persistent session tabs, route host, permission surface, dialog host, completion list, queue and status bar. The redundant global CodeAgent/path banner and Home ASCII logo have been removed: Home now presents a compact operational metadata row (package version and GitHub repository), the active project directory, and the focused composer, with model/agent selection retained in the shared status bar. The package manifest is the single source of truth for the runtime version, and a startup update check opens the shared dialog stack with Update now/Later actions; a negative update-cache result is revalidated on the next launch. Session presents the transcript as its primary content rather than placing a custom metadata banner above it; session identity remains available through the tab and context sidebar. Transcript rows now retain message ID and role through the presentation model; `TranscriptViewport` groups them into message-level `TranscriptMessage` components with distinct user/assistant surfaces and semantic rendering for headers, tool groups, tool status/output, reasoning, files, images and errors. This is an architectural step, not full rich-transcript parity: native OpenTUI Markdown, structured collapsible reasoning/tool parts, clickable links, diff/file rendering and stable part-level search/selection remain open. `app.tsx` delegates rendering to this shell while retaining runtime/context wiring and action-controller composition. The current `src/tui/solid/app.tsx`, route/controller layer, `src/core/*`, and `src/server/*` are transitional legacy implementation, not the target architecture. Their responsibilities must move to the pinned OpenCode package owners. Retire each legacy path once its replacement is active and verified; do not preserve a CodeAgent backend service merely because it currently works. No compatibility facade, dual runtime, duplicate state owner, or fallback is permitted in the final product. Session/route synchronization and update-notice lifecycle effects now live in `controllers/session-lifecycle.ts`. Keyboard dispatch lives in `controllers/keyboard.ts`; prompt validation, queueing and AgentRuntime submission in `controllers/prompt-submit.ts`; slash-command routing in `controllers/slash-commands.ts`; AgentRuntime event bridging in `controllers/runtime-events.ts`; dialog selection actions in `controllers/dialog-selection.ts`; dialog catalogs and project/session data actions in `controllers/dialog-actions.ts`; route rendering in `RouteHost`; session-tab persistence and lifecycle in `controllers/session-tabs.ts`, backed by the pinned OpenCode `session-tabs-model.ts` port for adaptive terminal-width layout, tab reordering, bounded close history, reopen-at-original-position and navigation history; tab layout and lifecycle regressions are covered in `test/session-tabs-model.test.ts` and `test/session-tab-controller.test.ts`. Run cancellation and queued-message projection cleanup delegated to `controllers/run-controls.ts`; reactive UI state in `controllers/state.ts`; completion and external-editor actions in `controllers/prompt-actions.ts`; session export in `controllers/session-actions.ts`; and provider/model discovery and selection in `controllers/provider-model-actions.ts`; theme/agent/settings actions in `controllers/settings-actions.ts`; session transcript search state, query lifecycle, result navigation and collapsed-tool expansion in `controllers/session-find-actions.ts`. Clickable status-bar shortcuts expose agent and model selection. All current `src/core/*` and `src/server/*` services remain transitional legacy code and must be replaced by the pinned OpenCode package architecture; do not preserve them as the final backend or add compatibility facades.

## Feature comparison

| Area | OpenCode capability / requirement | CodeAgent today | Status | Gap / acceptance work |
| --- | --- | --- | --- | --- |
| CLI | Interactive TUI entry point | `ca`, `ca tui` | Implemented | Test first-run and non-TTY error behaviour on Linux/macOS. |
| CLI | Select a project directory | Positional directory and `--directory` | Implemented | Add path edge-case tests. |
| CLI | Non-interactive task execution | `ca run`, text and JSONL events | Implemented | Test stdin, exit codes, scripts and cancellation. |
| CLI | Command help, config, auth, models, agents, sessions, MCP, worktrees, stats, doctor | Dedicated commands | Implemented | Audit command flags and exit-code contract. |
| CLI | Global installation, upgrade, uninstall | Public curl installer builds from source into a user-local prefix; source upgrade/uninstall supported | Implemented | End-to-end CI verifies archive download, build, install, CLI start, upgrade dry-run and uninstall on Node 26.4.0. npm release is not yet published. |
| TUI | Full-screen responsive terminal UI | SolidJS + `@opentui/solid`; Solid-native RouteProvider with validated Home/Session/Plugin routes, shared DialogProvider stack and common Dialog/DialogSelect primitives, Home/Session screens, Session-owned footer composer/todo panel, right-side responsive/resizable session-context sidebar, native mouse-wheel transcript and persistent session tabs | Partial | Route/dialog state owners and searchable selection behavior are now Solid-native; legacy route/dialog stores and duplicated list handlers are removed. The `DialogHost` switch, app coordinator, route-scoped actions and screen composition still differ from upstream OpenCode. Continue porting upstream route/data and dialog lifecycle behavior; verify resize, narrow terminals, paste, mouse and IME in a real terminal. |
| TUI | Streaming assistant output and tool events | Runtime events rendered in transcript | Implemented | Test long-running stream, errors and redraw on resize. |
| TUI | Permission approval prompt and queue | Inline approval UI and permission queue | Implemented | Test multiple pending requests and cancellation. |
| TUI | Command palette, slash commands, themes | Searchable palette includes session/tab navigation, model/agent/theme/settings, runtime tools, agent cycling and conditional stop-run; theme picker previews the highlighted theme and restores the original on Escape | Partial | Add custom theme discovery/import, theme metadata, command argument prompts and full keybind parity. |
| TUI | Model and agent picker | Searchable model/agent pickers, live model discovery, current selection markers, persisted favorites (`Ctrl+F`) and recent model ordering | Partial | Add provider grouping, model variants and integration/provider connection flow parity. |
| TUI | Configurable keybindings | Central action IDs, built-in defaults, comma-separated alternatives, false/none disabling, configurable leader key and two-stroke `<leader>` sequences; searchable keybinding entries in Settings support editing and reset | Partial | Config parsing and matching accept OpenCode-style string, array, key-stroke object and descriptor forms. Event dispatch honors descriptor `event: press|release`, `preventDefault` and `fallthrough` policies; the active Solid keyboard hook subscribes to OpenTUI release events. The searchable Settings list exposes the leader sequence timeout. Full upstream action coverage remains incomplete. Keybind editor currently persists to global CodeAgent config. |
| TUI | Settings navigation and editor | Flat searchable settings list with category/value labels, selected-setting description, immediate persistence, arrow/Enter value cycling and Ctrl+R reset | Partial | Settings now follow OpenCode CLI's single-list interaction instead of a custom category drill-down. Still add keybind editor, open/edit config file, config live reload and parity for every upstream setting; test narrow terminal sizes and persistence. |
| TUI | Multiple open session tabs | Up to ten persistent tabs with numeric shortcuts; switching, creating, closing and reopening are covered by controller tests, including idle queue cleanup and active-run cancellation | Implemented | Extend coverage for tab persistence across process restart and session deletion while background work is active. |
| TUI | Prompt history and file completion | Prompt history, cursor-aware `@` file completion and slash-command completion | Partial | Add file line/range references, nested project discovery and clear attachment limits. |
| TUI | External editor integration | `/editor` and the editor keybinding suspend the renderer, open `$VISUAL` or `$EDITOR`, then restore the edited prompt | Implemented | Add cross-platform process lifecycle tests and verify terminal restoration after editor errors/signals. |
| TUI | Queued prompts, steering an active run, side questions (`/btw`) | Prompts submitted during a run are queued FIFO and sent after the current run; queue clearing removes both queue entries and their transcript projections on cancellation or tab transitions. `/btw` asks a one-shot, read-only question against session history without invoking tools or persisting a message. | Partial | Add active-run steering; improve side-question cancellation and session-change ownership; retain tests for FIFO order, cancellation and tab transitions. |
| TUI | Shell mode (`!`) and direct command execution | `!` toggles a Shell composer mode; commands execute through the permissioned bash tool, stream into the active session transcript and return to normal mode; command history restores shell mode | Implemented | Persistent interactive PTY sessions are a separate capability beyond OpenCode one-shot shell mode. |
| TUI | Session fork from a selected message | Creates a child session with `parentId`, copied transcript prefix and new message IDs; original session remains unchanged | Implemented | Copy checkpoint metadata and add message-level revert/restore-to-composer. |
| TUI | Search within the active session transcript | `Ctrl+F` opens a searchable message index across text, reasoning, tool input/output and file content; selecting a result scrolls to it, highlights matching text inline, and expands tool output when the hit is inside a collapsed tool result; `Ctrl+G` / `Ctrl+Shift+G` cycle through matches | Implemented | — |
| Agent | Streaming tool-calling loop | Runtime supports multi-step tool calls | Implemented | Add stress tests for long loops, provider errors and cancellation. |
| Agent | Built-in build/plan/general agents and custom agents | Built-ins and Markdown-defined agents | Partial | Add explore/reviewer built-ins, agent-level advanced permissions, model variants and stricter plan-mode tests. |
| Agent | Multi-step tasks, todos and child agents | Todo tool and task subagent | Partial | Subagents currently lack full background orchestration, parallel execution, result lifecycle and session controls. |
| Agent | Read, write, edit files | Present | Implemented | Add permission and atomic-write failure tests. |
| Agent | List, glob, grep | Present | Implemented | Add ignore rules, hidden-file policy and large-repository tests. |
| Agent | Delete, move, rename files | `delete` and `move` tools; move covers rename | Implemented | CI tests permission denial, symlink refusal, destination collision and snapshot undo/redo. Directory operations intentionally remain unsupported. |
| Agent | Patch/apply-patch editing | `patch` tool applies unified diffs to regular text files | Implemented | CI tests clean apply and snapshot undo/redo; conflicts fail without changing the file. |
| Agent | Self-check loop after build/test failures | Model can invoke bash repeatedly | Partial | Add explicit verify/fix loop policies, bounded retries and completion criteria. |
| Context | Project instructions and AGENTS.md | Instruction loader and project context | Implemented | Verify ancestor discovery and precedence parity. |
| Context | `@file` attachment | Basic text/image mentions | Partial | Add line/range references, nested project discovery and clear attachment limits. |
| Context | Git branch/status context and worktrees | Git context and worktree CLI | Implemented | Add integration tests for dirty trees, detached HEAD and worktree cleanup. |
| Context | Search/indexing across project files | Glob/grep and file listing | Partial | Add ignore-aware search, optional semantic index and large-repository performance tests. |
| Context | Context compaction and session summarisation | Prompt trimming exists; no persisted automatic summary pipeline | Partial | Implement auto compaction, manual compaction, summary checkpoints and context-budget tests. |
| `packages/core/src/session/compaction.ts` policy slice | `packages/core/src/session/compaction-policy.ts` | Exact upstream input-window/ceiling/summary-room calculations, whole-entry retained-tail selection and Unicode-safe transcript clipping; tests in `test/opencode-session-compaction-policy.test.ts` | Partial — pure policy only | Connect policy to the session context loader, model summarizer, durable compaction events, manual `/compact`, automatic overflow recovery and background precomputation. |
| `packages/core/src/session/recent-text.ts` | `packages/core/src/session/recent-text.ts` | OpenCode recent-context rendering for user/assistant/synthetic/skill/shell/location messages, tool-result serialization, reasoning exclusion and Unicode-safe bounded tool output; tests in `test/opencode-session-recent-text.test.ts` | Partial — transcript representation only | Connect retained-tail text to summary generation and durable compaction checkpoints; complete session runner integration. |
| `packages/core/src/util/token.ts` | `packages/core/src/util/token.ts` | OpenCode's four-characters-per-token estimate, used as the tokenizer-independent context-budget approximation; tests in `test/opencode-token-estimate.test.ts` | Partial — estimator only | Use it in end-to-end prompt/compaction sizing and verify estimates against provider-reported usage. |
| `packages/core/src/session/compaction.ts` retained-tail split | `packages/core/src/session/compaction-transcript.ts` | Chooses the retained-tail message boundary using OpenCode recent-text formatting, prior checkpoint state and token budget; tests in `test/opencode-session-compaction-transcript.test.ts` | Partial — split policy only | Feed the boundary into the live summarizer, persist completed checkpoints, and replay them through SessionHistory. |
| `packages/core/src/session/history.ts` retained-context replay | `packages/core/src/session/history.ts` | Rebuilds the verbatim recent section from the persisted `metadata.keepID` boundary and original messages, preserving legacy checkpoints that already contain recent text; tests in `test/opencode-session-history-recent.test.ts` | Partial — history replay only | Persist checkpoints from the live summarizer and connect the runner to automatic/manual compaction. |
| `packages/core/src/session/compaction.ts` summary prompt | `packages/core/src/session/compaction-prompt.ts` | Ports the canonical checkpoint sections, concise carry-forward rules, update/legacy/job-aware variants and retry nudge; tests in `test/opencode-session-compaction-prompt.test.ts` | Partial — prompt construction only | Invoke it from the real model summarizer, validate template output, and persist the resulting checkpoint. |
| Context | File watcher and live config reload | No watcher/reload subsystem found | Missing | Add file watching for config/instructions and safe reload boundaries. |
| Terminal | Capture stdout/stderr, timeout and process abort | `runCommand` and bash tool | Implemented | Add process-tree, Windows, huge-output and timeout regression tests. |
| Terminal | Interactive PTY and named/persistent terminal sessions | Not found | Missing | Add PTY management, terminal list/attach/interrupt/close and session persistence. |
| Terminal | OS/container shell sandbox | Bash is wired to opt-in Linux bubblewrap/macOS Seatbelt; clean child environment; network off by default | Partial | Linux runtime isolation is verified by `test/sandbox.test.ts` in the Ubuntu CI job (project writes succeed; host `/etc` writes are denied). macOS Seatbelt runtime verification remains pending; do not claim cross-platform sandbox readiness yet. |
| Permissions | Ask/allow/deny and session approvals | Ordered last-match-wins rules, global-to-agent layering, session-scoped saved approvals, and deny-preserving approval fallback | Partial | Continue expanding action coverage (read/glob/grep/skill/MCP), multi-resource evaluation, external-directory boundaries, and policy precedence tests. |
| Permissions | Tool, shell, subagent and external path policies | Basic permission engine | Partial | Separate action identifiers and cover read/glob/grep/skill/MCP tools; add a deny-by-default policy mode. |
| Models | OpenAI-compatible streaming API | Present | Implemented | Add protocol compatibility fixtures and request option tests. |
| Models | Anthropic streaming API | Present | Implemented | Add tool-call, reasoning and usage fixtures. |
| Models | Custom endpoints, headers, retries and timeouts | Configurable custom provider endpoints; retry and timeout helpers | Implemented | Validate provider-specific body overrides and rate-limit retry-after behaviour. |
| Models | Broad provider catalog (OpenCode advertises 200+ providers) | Registry currently has OpenAI/Anthropic adapters and configured custom endpoints | Partial | Add provider adapters/catalog or a supported Models.dev-backed registry; test auth and request formats per provider. |
| Models | Model variants, capabilities and provider-specific request overlays | Basic model metadata only | Partial | Add variants, modelID, input/output modalities, reasoning settings, headers/body overlays and validation. |
| Models | Persisted auth credentials | Local auth store with restrictive POSIX permissions | Implemented | Add Windows ACL review, migration and key rotation tests. |
| MCP | Local stdio and remote HTTP transports | Both implemented; tools/list and tools/call | Partial | Add OAuth, resources/list/read, prompts/list/get, notifications, reconnect, pagination on remote transport and status UI. |
| Plugins | Local JavaScript hooks | Local plugins with tool and session/message hooks | Partial | Add npm package loading, broader lifecycle hooks, plugin tools/commands/agents, versioning and permission isolation. |
| Skills | Markdown skills with frontmatter | Local skill loader and skill tool | Partial | Add OpenCode-compatible discovery locations, nested resources, source precedence, remote catalogs and skill permissions. |
| Commands | Markdown slash commands | Project/global commands with frontmatter | Partial | Add compatibility discovery paths, richer command metadata and model/agent variants. |
| LSP | Configured language servers and diagnostics | LSP client/manager; diagnostics after edits | Partial | Add server lifecycle/restart, diagnostics integration tests, code actions and richer language features. |
| Web | Search the public web and return source citations | Separate `websearch` tool using Brave Search API; returns ranked titles, URLs and snippets | Partial | Brave adapter is implemented with an independent permission and configurable country/language; API key and provider plan are required. Add alternate search providers, news search and richer freshness/pagination controls. |
| Web | Interactive browser automation | Not found | Missing | Decide whether a browser tool is in CLI scope; if yes, add isolated browser sessions, navigation, click/input, screenshots and download controls. |
| Formatting | Format changed files automatically | No formatter subsystem found | Missing | Add formatter registry, per-language commands, config and failure reporting after file edits. |
| API | Local HTTP API with JSON/SSE run endpoints | Present, bearer token required off loopback | Implemented | Add API contract tests, concurrency limits and request cancellation tests. |
| API | SDK/client library and Agent Client Protocol (ACP) | Not found | Missing | Add a versioned SDK or ACP adapter after the server contract stabilises. |
| Sharing | Shareable hosted sessions, cloud sync | Not found | Missing | Decide hosting/privacy model; not required for offline CLI MVP but part of wider parity. |
| Distribution | Public curl installer | `install.sh` downloads public source and installs into a user-owned prefix; local upgrade/uninstall supported | Implemented | End-to-end CI passes on Node 26.4.0 including install, CLI smoke test, upgrade dry-run and uninstall. Add checksum/signature verification and a tagged release channel next. |
| Distribution | npm package release | Package metadata and build-before-pack exist | Partial | Publish `codeagent`, configure provenance, release tags and upgrade channel. |
| Distribution | Homebrew and standalone binaries | Not found | Missing | Add macOS/Linux install channels after installer and release automation are stable. |
| Quality | CI on Node 26.4.0 | Workflow runs typecheck, tests, build, installer shell validation and install/uninstall smoke checks | Implemented | Add macOS CI and real-terminal shell integration tests. |
| Quality | TUI theme contrast | Regression test covers all 95 themes: `dim` text is at least 4.5:1 and borders at least 3:1 after palette normalization. Native `dim` values already met the text threshold (minimum 5.3:1 in the audit). | Implemented | Validate colors in multiple terminal emulators and inspect non-color cues at narrow terminal sizes. |
| Quality | Crash recovery across interrupted run/checkpoint | `ca sessions recover` lists incomplete assistant turns with active snapshots and performs explicit, symlink-safe rollback; SQLite close/reopen tests cover detection and restoration | Partial | Add process-level SIGKILL tests, recover incomplete turns created before snapshot registration, and test stale sessions across concurrent CodeAgent processes. |
| Quality | License and dependency attribution | MIT LICENSE and NOTICE exist; dependency license report not found | Partial | Generate SPDX/license inventory, audit transitive licenses and retain notices. |
| Telemetry | Explicit opt-in telemetry | No telemetry implementation found | Missing | No telemetry is sent today. If added, require explicit opt-in, documented fields, disable switch and tests. |

## Detailed implementation requirements

### P0 — complete coding-agent safety and correctness

1. Add delete, move, rename and patch tools. Every operation must check permissions,
   resolve canonical paths, preserve before/after snapshots and reject symlink escapes.
2. Keep the sandbox integration opt-in; network must remain disabled by default.
   Linux bubblewrap is being exercised as an actual process in CI; macOS Seatbelt
   runtime tests remain required before claiming support on both platforms.
3. Extend crash recovery beyond the current explicit rollback command with
   process-level SIGKILL tests and incomplete messages created before snapshot
   registration. Recovery must never silently overwrite user edits made after a crash.
4. Add context compaction and recovery when the provider rejects an oversized
   context window.
5. Extend permissions to ordered action/resource rules with deterministic
   precedence and per-agent/session policy coverage.

### P1 — feature parity depth

1. Add web search and a provider abstraction, not just URL fetching.
2. Expand providers/models with variants, capabilities, request overlays and a
   tested adapter contract.
3. Expand MCP to OAuth, resources, prompts, notifications and complete connection
   lifecycle management.
4. Expand plugins and skills to package-based loading and broader lifecycle APIs.
5. Add formatters, file watching and safe configuration reload.
6. Add delete/move/patch, session fork/rename/move, timeline and message-level undo.
7. Add interactive PTY sessions, prompt queue/steer and TUI editor integration.

### P2 — integrations and distribution

1. Add SDK or ACP support for editor/client integration.
2. Add release workflow, npm publication, Homebrew and standalone binaries.
3. Add optional browser automation after threat-model and sandbox review.
4. Evaluate session sharing only with an explicit privacy and data-retention design.
5. Keep telemetry disabled unless users explicitly opt in.

## Verification rules

- A source-code implementation is not automatically "tested".
- Recovery is currently explicit and manual: users must stop the original CodeAgent
  process, inspect the candidate checkpoint and confirm the rollback. No automatic
  recovery or concurrent-process lease is claimed.
- Each new tool/API/UI capability must have a focused regression test.
- Platform claims require CI or documented manual verification on that platform.
- "Sandboxed" is reserved for verified OS-level isolation. The current CLI path
  uses OS sandbox tools, but the new Linux runtime test and macOS Seatbelt validation
  must pass before broad sandbox-readiness claims.
- A feature moves to **Implemented** only after implementation, tests and
  documentation are present.
- CI currently runs on Node 26.4.0. Linux and macOS
  must be tested before both are advertised as supported installation targets.

## Research references

- OpenCode upstream source: https://github.com/anomalyco/opencode
- Overview: https://opencode.ai/
- TUI: https://opencode.ai/docs/cli/tui
- Keybinds: https://opencode.ai/docs/cli/keybinds
- Agents: https://opencode.ai/docs/agents
- Permissions: https://opencode.ai/docs/permissions
- Tools: https://opencode.ai/docs/tools
- Configuration: https://opencode.ai/docs/config
- Providers and models: https://opencode.ai/docs/providers and https://opencode.ai/docs/models
- MCP: https://opencode.ai/docs/mcp-servers
- Skills: https://opencode.ai/docs/skills
- Plugins: https://opencode.ai/docs/build/plugins
- Snapshots: https://opencode.ai/docs/snapshots

## Scope notes

- This target is a terminal-first CLI. OpenCode Desktop, mobile apps and hosted
  cloud services are not silently treated as CLI requirements; they are recorded
  separately as out-of-scope or future integration work.
- The user's additional-changes section in the supplied brief is currently a
  placeholder and contains no concrete requirements. Preserve extension points
  without inventing product requirements.
- The supplied technical brief was repeated verbatim; it is represented once here.
- Product identity is **CodeAgent**, executable **ca**, npm package **codeagent**.
