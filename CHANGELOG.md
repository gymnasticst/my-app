# Changelog

## [0.27.0] - 2026-12-04

### Changed
- Added a models.dev catalog bridge with a persistent cache, bounded network requests and offline fallback. Catalog entries are merged additively so explicit user configuration always takes precedence.
- Preserved provider SDK package and base URL per model, including mixed native Messages and OpenAI-compatible routes, and projected those routes into Provider Core.
- Migrated server model/provider endpoints and `ca doctor` to the shared Provider Core runtime.
- Removed the legacy `ProviderRegistry` implementation and its TUI controller path. AgentRuntime, server APIs, diagnostics and Solid TUI now resolve and execute models through Provider Core.
- Added an Anthropic Messages API streaming fixture and verified OAuth credential persistence and refresh after a runtime restart.

### Verification
- CI on the release candidate verifies TypeScript, the full test suite, production build, installer shell syntax, public archive installation and user-local uninstall.
- Integration coverage exercises key persistence across restart, Provider Core request dispatch, Anthropic native headers/request/stream parsing, OAuth refresh and custom provider registration.

### Remaining
- Provider-specific OAuth sign-in methods are not yet implemented for every provider; the shared OAuth attempt engine, persistence, refresh and revoke lifecycle are available for registered integrations.
- Full OpenCode parity remains incomplete outside the provider migration: TUI route/dialog/composer details, SessionRunner lifecycle, compaction/context pruning, and remaining server/tool integration work still require separate implementation.

## [0.26.0] - 2026-12-04

### Changed
- Made Provider Core the production source for Solid TUI provider authentication, model selection, prompt model validation, disconnect and AgentRuntime model resolution/streaming.
- Removed ProviderRegistry from the Solid TUI presentation contract and bootstrap; the production TUI no longer receives or constructs the legacy provider registry.
- Migrated legacy auth.json credentials into Integration Runtime during AgentRuntime startup, then removed successfully migrated entries from the legacy store.
- Routed `ca auth` and `ca models` through Provider Core integration and model catalogs.
- Made custom provider registration transactional: persist configuration only after Provider Core accepts the integration, credential and model catalog; roll back failed registration without deleting pre-existing credentials.

### Fixed
- Preserved model context/output limits, tool support, image attachment capability and configured reasoning metadata when adapting Provider Core models into AgentRuntime.
- Corrected active-connection credential reuse and ESM package resolution for the pinned OpenCode AI runtime.

### Verification
- GitHub Actions CI passed on the versioned main commit: typecheck, full test suite, build, installer syntax, public archive installation and user-local uninstall.
- Release qualification reruns the complete verification pipeline before publishing this version.

### Remaining
- OAuth authorization, callback, refresh and revoke flows are not complete; custom-provider discovery and models.dev catalog parity remain partial.
- The OpenCode SessionRunner lifecycle is not fully ported: complete stream event semantics, tool input streaming, retry, compaction, context pruning, cancellation and session drain still require implementation.
- TUI route/dialog/composer parity and the remaining server/provider API migration are incomplete. This release is a Provider Core production migration milestone, not a claim of full OpenCode parity.

## [0.25.0] - 2026-12-04

### Changed
- Added a shared `DialogSelect` component under the TUI UI layer. It now owns searchable filtering, keyboard navigation, paste input, visible-row calculation and selection rendering.
- Migrated the generic selection dialog and model picker to the shared selection component; removed duplicated list handling and the obsolete component-level selector.
- Configured provider integrations now merge key/environment methods with methods already registered by provider plugins, preserving OAuth methods, custom key labels/forms and environment names rather than replacing them.

### Verification
- GitHub Actions CI #2195 passed: typecheck, 567 tests (566 passed, 1 skipped, 0 failed), build, installer syntax, public archive installation, CLI smoke/upgrade dry-run and uninstall.
- Release qualification reruns the full verification pipeline against the versioned commit before publishing.

### Remaining
- TUI route/dialog architecture is still partial: `DialogHost` retains the CodeAgent-specific switch, and upstream route-scoped data, full dialog keymap semantics, and remaining screens/components still need migration.
- Production `AgentRuntime` still executes through the legacy provider path. TUI credentials, full OAuth lifecycle, models.dev discovery, SessionRunner drain/tool execution/retry/compaction and complete OpenCode parity remain outstanding.

## [0.24.0] - 2026-12-04

### Changed
- Replaced the framework-neutral route store with a Solid-native `RouteProvider` using Solid stores and reconciliation. Added validated Home, Session and Plugin routes plus typed route-data access; removed the old route-store implementation.
- Replaced the framework-neutral dialog store with a Solid-native `DialogProvider` stack. Dialog entries now own their close callbacks; Escape/Ctrl+C handling and focus restoration are centralized.
- Added shared OpenCode-style Dialog surface/layout primitives under `src/tui/solid/ui/dialog.tsx`. `DialogHost` now renders one shared overlay, and dialog content components no longer create independent full-screen surfaces.
- Migrated provider-auth dismissal into the shared dialog lifecycle and removed the old dialog-store implementation.

### Verification
- GitHub Actions CI #2145 passed: typecheck, 562 tests (561 passed, 1 skipped, 0 failed), build, installer syntax, public archive installation, CLI smoke/upgrade dry-run and uninstall.
- Release qualification reruns the complete verification pipeline against the versioned commit before publishing.

### Remaining
- This is a TUI architecture milestone, not full OpenCode parity. `DialogHost` still owns a CodeAgent-specific dialog switch; the full upstream route tree, route-scoped data lifecycle, complete dialog/keymap semantics and remaining screen/component parity are not yet ported.
- The app coordinator and action-controller composition remain transitional. Continue replacing them with the pinned OpenCode package architecture and remove legacy paths only after their replacements are active and tested.

## [0.23.0] - 2026-12-04

### Added
- Added an OpenCode-derived config runtime that loads and validates global/project `ca.json` and `ca.jsonc` files, merges ancestor and `.ca/` configuration in precedence order, supports explicit file and environment overrides, and reports loaded sources.
- Added provider configuration application to the new Provider/Model catalogs, including custom package/model overlays, provider activation, key/environment integration methods and configured default model selection.
- Connected config-driven providers to `ModelResolver.live` and `ModelRuntime.live`; the runtime can now receive validated config directly or load it from a project directory.
- Added end-to-end coverage for configured custom-provider streaming with SQLite credentials and upstream AI streaming, plus config discovery/JSONC precedence and typed parse-error tests.

### Verification
- GitHub Actions CI #2141 passed: typecheck, 563 tests (562 passed, 1 skipped, 0 failed), build, installer syntax, public archive installation, CLI smoke/upgrade dry-run and uninstall.
- Release qualification reruns typecheck, the full test suite, build and installer checks against the versioned commit before publishing.

### Remaining
- Config file watching/reload, remote/managed config, full normalization/discovery parity and updating methods on already-registered integrations.
- Complete models.dev catalog discovery, OAuth authorization/refresh/revoke, TUI provider credential/form integration and removal of the legacy provider/auth path.
- Production `AgentRuntime` cutover to the new provider/model runtime and the full OpenCode SessionRunner drain, prompt/history preparation, tool execution, retry, compaction and cancellation lifecycle.
- Complete OpenCode TUI route/dialog/composer parity and removal of every legacy UI/backend execution path. This release does not claim full parity.

## [0.22.0] - 2026-12-03

### Added
- Added the OpenCode-derived tool runtime with Effect/Standard Schema/JSON Schema input validation, output validation, normalized content, provider-facing definitions and preserved permission settlement errors.
- Added a direct Tool Registry with stable namespaced definitions, registration validation, hidden/deny filtering, immutable execution snapshots and a mandatory authorization callback before execution.
- Added workspace-safe filesystem built-ins: `read`, `write`, `edit`, `glob` and `grep`.
- Added symlink-aware workspace path validation, bounded numbered reads, atomic file writes, exact/replace-all edits with Unicode and trailing-whitespace matching, LF/CRLF preservation, recursive glob matching and bounded regex/literal content search.

### Fixed
- Installer now moves its selected `ca` binary directory to the front of PATH even when that directory was already present later in PATH; duplicate entries are removed in the active installer process.
- Installer verifies that `command -v ca` resolves to the newly installed binary, preventing an older global `ca` from silently taking precedence.
- Home metadata explicitly labels the GitHub repository; the displayed version continues to come from the package manifest.

### Verification
- GitHub Actions CI #2079 passed: typecheck, full tests, build, installer syntax, public archive installation, CLI smoke/upgrade dry-run and uninstall.
- GitHub Actions CI #2087 passed: typecheck, full tests, build, installer and PATH helper syntax, public archive installation and uninstall.
- Release qualification reruns typecheck, the full test suite, build and installer checks against the versioned commit before publishing.

### Remaining
- Interactive permission service, saved approvals and the complete upstream permission lifecycle.
- Code Mode execution/catalogs, plugin hooks, nested tool calls and the rest of the OpenCode built-in tool catalog, including sandboxed bash/task tools.
- SessionRunner integration of the new registry, file snapshots/diffs/undo, LSP diagnostics and external-directory access.
- Complete OpenCode TUI route/dialog/composer parity and removal of every legacy UI/backend execution path. This release does not claim full parity.

## [0.21.0] - 2026-12-03

### Added
- Replaced the Home ASCII wordmark with compact operational metadata showing the package version, GitHub repository and active project directory.
- Added a startup update prompt through the shared TUI dialog stack, with explicit Update now and Later actions. Selecting Update now runs the existing source/npm upgrade path and reports when a restart is required.

### Fixed
- Made the package manifest the single source of truth for the CLI and TUI version; build output now carries the manifest needed by the compiled runtime and test mirror.
- Installer success output now reports the actual installed package version and fails if it differs from the downloaded source version.
- Startup update checks no longer trust a cached negative result, so a release published since the previous launch is detected on the next launch.

### Verification
- GitHub Actions CI #2006 passed: typecheck, 465 tests (464 passed, 1 skipped, 0 failed), build, installer syntax, public archive installation, CLI smoke/upgrade dry-run and uninstall.
- Release qualification runs the same typecheck, test, build and installer checks before publishing the version tag.

## [0.20.0] - 2026-12-03

### Added
- Added the scoped upstream `@opencode/ai` client runtime, isolated npm-backed loading, Effect stream adaptation, typed stream failures and scope-bound client disposal.
- Added `ModelRuntime` to resolve catalog references into provider LanguageModels and forward prepared requests to the upstream AI client.
- Connected session model selection to `ModelRuntime`; explicit session models, agent preferences, configured fallback and the same-provider model-resolution hook now reach provider package construction.
- Added typed provider model initialization errors that distinguish package loading from model construction failures, with session-to-provider integration coverage.

### Verification
- GitHub Actions CI #1902 passed: typecheck, 434 tests (433 passed, 1 skipped, 0 failed), build, installer syntax, public archive installation, CLI smoke/upgrade dry-run and uninstall.
- Release qualification runs the same typecheck, test, build and installer checks before publishing the version tag.

### Remaining
- Credential and integration lifecycle, provider activation and persistent configuration.
- Durable session prompt/history preparation and the production OpenCode SessionRunner drain.
- Tool execution, retry policy, compaction, cancellation and full session streaming lifecycle.
- Media, image, decision and other non-text model operations.
- Complete upstream NPM behavior and removal of all legacy provider/backend execution paths.

## [0.19.0] - 2026-12-03

### Added
- Added the OpenCode-derived provider catalog with scoped transformations, revision-cached immutable snapshots, provider/model settings inheritance and request overlay utilities.
- Added model catalog resolution with availability/type filtering, default/small-model selection and request-local variant overlays that preserve prompt-cache policy.
- Added session model selection precedence: explicit session model, agent preference, then configured fallback.
- Added the `experimental.model.resolve` hook boundary with same-provider-only overrides to prevent cross-provider credential borrowing.
- Added native AI SDK package mapping, provider-specific protocol routes, provider timeout/encoding/TLS policies and lazy provider package loading.
- Added an isolated npm package cache for provider packages. Install scripts are disabled by default; `CODEAGENT_ALLOW_PROVIDER_INSTALL_SCRIPTS=1` explicitly opts in.

### Verification
- GitHub Actions CI #1869 passed: typecheck, 424 tests (423 passed, 1 skipped, 0 failed), build, installer syntax, public archive installation, CLI smoke/upgrade dry-run and uninstall.
- GitHub Actions CI #1870 passed after the parity ledger update.

### Remaining
- OAuth/API-key credential lifecycle and provider integrations.
- Production AI SDK route construction and connection to the session runner.
- Streaming, retries, tool-call execution, media/decision models and full provider activation semantics.
- Complete upstream NPM behavior, including Git sources, updates, rollback and cache retention.

## [0.18.0] - 2026-12-03

### Added
- Added session-aware event routing with an in-memory location projection reconstructed from durable replay and maintained as events publish.
- Session-created events establish routing ownership; ordinary session events follow the current location; forks inherit their parent's location.
- Session-moved events are routed to both the previous and destination locations, while subsequent events use only the destination.
- Session-deleted events reach the current location and clear the routing projection.
- Added tests for old/new move delivery semantics, post-move routing and deletion cleanup.

### Verification
- GitHub Actions CI #1798 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining location parity work includes ambient Location.Service defaults, global event fanout, project/workspace ancestry routing, startup location hydration for subscriptions that do not replay, and the complete upstream route matrix.

## [0.17.0] - 2026-12-03

### Added
- Added strict owner enforcement for single and atomic batch durable appends; claimed aggregates reject writes from a different owner when strict mode is requested.
- Added durable event location and metadata persistence, including schema migration for existing event-log databases.
- Added location-scoped Bus subscriptions with exact directory and workspace reference matching.
- SessionStore now attaches the session's location reference to durable events, including events migrated from the legacy session event table.
- Added tests for owner enforcement, event location persistence, location matching and shared SessionStore/Bus replay.

### Verification
- GitHub Actions CI #1789 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining location parity work includes project/workspace ancestry routing, live location changes and the full upstream routing matrix.

## [0.16.0] - 2026-12-03

### Added
- Added atomic durable batch append and Bus `publishAll`, preserving per-aggregate sequence allocation and rolling back the complete durable batch when any event fails schema validation.
- Added durable aggregate ownership claims with exclusive owner checks, owner inspection and owner-scoped release.
- Added aggregate removal that clears event history, sequence state and ownership, allowing a fresh aggregate lifecycle.
- Added tests for independent sequence allocation across batch aggregates, transaction rollback, ownership conflicts, safe release and aggregate removal.

### Verification
- GitHub Actions CI #1771 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining Bus parity work includes location-aware routing, process-wide database ownership, transactional projectors for all aggregate domains, owner-aware append enforcement, batch handling for already-committed mixed events and upstream event routing semantics.

## [0.15.0] - 2026-12-03

### Added
- Unified SessionStore aggregate events with the versioned durable Bus event log in the configured SQLite database.
- Session projection updates and durable event append now commit in the same SQLite transaction; post-commit Bus delivery resolves the existing event by ID instead of appending a duplicate.
- Replaced the session-specific event table with the shared aggregate event log and sequence table.
- Added a transactional migration from legacy `session_events` rows, preserving event IDs, order and timestamps while validating/upgrading event payloads against the durable manifest.
- Added tests proving single-copy SessionStore/Bus replay and migration of existing session databases.

### Verification
- GitHub Actions CI #1758 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining storage parity work includes shared database ownership/service composition, multi-process concurrency, full projector transactions across all aggregates, backup/restore and all upstream event migration cases.

## [0.14.0] - 2026-12-03

### Added
- Added a versioned SQLite durable aggregate event log backed by the OpenCode durable event manifest.
- Added per-aggregate sequence allocation, cursor reads, restart-safe replay and a stable `log.synced` watermark.
- Connected durable Bus publications to the persistent log and added configurable database-path storage.
- Added replay-to-live Bus streams that subscribe before the historical snapshot, emit the sync marker once, coalesce wake signals and read every event committed after the watermark.
- Added tests for durable sequence ordering, schema validation, restart recovery, configured Bus persistence and replay-to-live handoff.

### Verification
- GitHub Actions CI #1747 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining Bus parity work: one shared atomic event store with SessionStore projections, location-aware delivery, owner claims, batch publication, version-upgrade replay, projector transactions and complete upstream event routing.

## [0.13.0] - 2026-12-03

### Added
- Added SessionExecutionRuntime composition connecting the OpenCode RunCoordinator to durable SessionStore execution transitions.
- Added automatic started/succeeded/failed/interrupted persistence around an injected runner, including typed provider errors and explicit interruption reasons.
- Added startup resume of retained execution claims, concurrent per-session recovery and terminal claim release.
- Added regression coverage for successful runs, typed failures, shutdown interruption, process restart and resumed completion.

### Verification
- GitHub Actions CI #1722 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- The provider/agent drain is still injected; production integration with the CodeAgent provider and tool runtime remains outstanding, along with control execution, native provider-window replay, assistant part/blob hydration, compaction execution, conversation revert and full application integration.

## [0.12.0] - 2026-12-03

### Added
- Ported the OpenCode per-session RunCoordinator with one active execution per key and independent concurrency across keys.
- Added coalesced wake doorbells with input/steer priority, forced initial runs, active-run joining, interruption, await-idle and successor execution for wakes received during settlement.
- Added regression coverage for per-key serialization, cross-key concurrency, wake coalescing, interruption, late wake handling and run joining.

### Verification
- GitHub Actions CI #1710 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining parity gaps include RunCoordinator integration with SessionStore/provider execution, automatic claim recovery scheduling, control execution, native provider-window replay, assistant part/blob hydration, compaction execution, conversation revert and production application integration.

## [0.11.0] - 2026-12-03

### Added
- Added durable session execution lifecycle transitions for started, succeeded, failed and interrupted runs, including replay of busy/idle timestamps and terminal outcomes.
- Added write-ahead execution claims committed atomically with the started event and session projection.
- Added claim generations, shutdown retention, terminal claim release and a recovery query for claims surviving process restart.
- Added regression coverage for idempotent lifecycle transitions, crash/restart recovery, generation advancement and concurrent starts.

### Verification
- GitHub Actions CI #1698 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining parity gaps include execution coordinator/worker integration, automatic recovery scheduling, control execution, native provider-window replay, assistant part/blob hydration, compaction execution, conversation revert and production runtime integration.

## [0.10.0] - 2026-12-03

### Added
- Added the OpenCode session inbox boundary planner for steer and queue delivery, compaction priority and move boundaries.
- Added durable SQLite inbox admission, ordered listing, idempotent admission, cancellation, delivery changes and event-log recovery.
- Added transactional prompt promotion into the session transcript with durable delivery events, concurrent promotion protection and retry deduplication after delivery.
- Added regression coverage for inbox planning, persistence, recovery, control boundaries, promotion, concurrent workers and duplicate retries.

### Verification
- GitHub Actions CI #1682 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining parity gaps include control execution, native provider-window replay, assistant part/blob hydration, compaction execution, conversation revert, complete session event projection and production runtime integration.

## [0.9.0] - 2026-12-03

### Added
- Added OpenCode-style cursor pagination for session listings and message history, including stable ordering, forward/backward cursors, session filters and message-type filtering.
- Added idempotent session deletion with a durable aggregate event, transactional projection removal, transcript cascade and delete-event replay.
- Added regression coverage for message pagination, session-list pagination, durable deletion, event ordering and projection recovery.

### Verification
- GitHub Actions CI #1659 passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- Remaining parity gaps include native provider-window replay, assistant part/blob hydration, compaction execution, conversation revert, complete session event projection and production runtime integration.

## [0.8.0] - 2026-12-03

### Added
- Extended durable session projection replay to metadata, permissions, viewed state, usage accounting, move and fork events.
- Expanded projector recovery tests to cover twelve ordered aggregate events and verify that transcript messages survive projection rebuild.
- Wired completion selection from the prompt popup through Home and Session route composers to the shared completion action.
- Corrected cursor-scoped slash completion coverage to assert the exact replacement range.

### Verification
- GitHub Actions CI passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- CodeQL JavaScript/TypeScript and Actions analyses passed.
- Remaining parity gaps include native provider-window replay, parts/blob hydration, pagination, delete/revert semantics, complete session event inventory and runtime integration.

## [0.7.0] - 2026-12-03

### Added
- Added typed durable session-event recording with schema validation, atomic SQLite persistence and post-commit PubSub notification.
- Extended session projection replay to cover agent selection, model selection, archive/unarchive state and the existing create/rename lifecycle.
- Added recovery coverage proving that session selection and lifecycle state are reconstructed from the ordered aggregate log while transcript messages remain intact.

### Verification
- GitHub Actions CI passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- CodeQL JavaScript/TypeScript and Actions analyses passed.
- Remaining session parity gaps: metadata/permission/usage/move/fork event projection, native compaction replay, part/blob hydration, pagination, execution lifecycle and production runtime integration.

## [0.6.0] - 2026-12-03

### Added
- Added the OpenCode-derived Session Projector service for replaying ordered durable session events.
- Added projection rebuild for session creation and rename events.
- Added a recovery regression test that corrupts the session projection, replays its event log, verifies metadata restoration and confirms persisted messages are not deleted.
- Added explicit event projection coverage and remaining gaps to the OpenCode parity ledger.

### Verification
- GitHub Actions CI passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- CodeQL JavaScript/TypeScript and Actions analyses passed.
- Current projector supports the implemented create/rename event inventory; remaining session event types, projection versioning and full event-sourced runtime integration are not yet complete.

## [0.5.0] - 2026-12-03

### Added
- Added the OpenCode-derived Session History service with latest/local/model-scoped compaction boundaries.
- Added transcript loading, settled-prefix previews, synthetic-message lookup, incomplete-assistant detection and first-user-message lookup.
- Added SQLite reopen tests proving that session metadata, ordered messages and aggregate event versions survive a database restart.
- Added typed service composition so Session History operates on the new Session Store instead of the legacy session database.

### Verification
- GitHub Actions CI passed: typecheck, full test suite, build, installer validation, public archive installation and uninstall.
- CodeQL JavaScript/TypeScript and Actions analyses passed.
- Known parity gaps remain: native provider-window replay, assistant part/blob hydration, cursor pagination, full session projector, fork/revert, compaction execution and production bootstrap integration.

## [0.4.0] - 2026-12-03

### Added
- Added the OpenCode-derived Effect state engine, typed event bus and Agent domain service.
- Added OpenCode session and message schema contracts, typed session events and session errors.
- Added a SQLite-backed Session Store using the OpenCode Session.Info and Message.Info contracts.
- Added per-session aggregate event sequencing with atomic persistence alongside session projection updates.
- Added create, get, list, rename, append-message, ordered-message retrieval and event-log inspection APIs.
- Added regression tests for session persistence, ordered messages, event sequencing, rename behavior and orphan-message rejection.

### Architecture notes
- Session and message records are schema-validated at the service boundary and stored with explicit millisecond DateTime codecs.
- Durable event records are committed in the same SQLite transaction as session mutations; live PubSub notification occurs after commit.
- This is an incremental core port, not a claim of full OpenCode parity. Session history/projector, fork/revert, compaction, execution lifecycle, application bootstrap integration and removal of legacy backend paths remain incomplete.

### Verification
- GitHub Actions CI passed: typecheck, full test suite (342 tests), build, installer shell validation, public archive installation and uninstall.
- CodeQL workflow passed.
- Linux CI only; macOS runtime verification remains outstanding.
