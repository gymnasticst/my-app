# CodeAgent — product roadmap and release plan

Release/versioning requirements: [docs/RELEASE_POLICY.md](docs/RELEASE_POLICY.md). Versioned releases are required for every substantial architecture or user-visible milestone; see the gated publisher in `.github/workflows/release.yml`.

Audit date: 2026-12-01  
Product: **CodeAgent**  
CLI command: **ca**  
npm package: **codeagent**  
Default branch: **main**

## Goal — complete OpenCode architecture replacement

Build CodeAgent as a branded port of the current OpenCode application architecture, not as an independent implementation that merely uses OpenCode as a feature reference. Reproduce the upstream TUI, interaction semantics, backend/runtime, data model, CLI lifecycle, server/API contracts and extension systems. The exact upstream source revision is pinned below and is the implementation reference.

**Final-state requirement: the old CodeAgent UI runtime and old CodeAgent backend/runtime must not exist in the shipped application or remain reachable in source.** No facade, adapter, fallback, dual registry, duplicate session store or hidden delegation to old services is acceptable. Existing user data may be converted once into the new data model by an isolated migration utility; normal operation must use only the new runtime.

CodeAgent-specific differences are limited to the brand, CLI command `ca`, and explicit product requirements. They must not silently alter OpenCode behavior. Preserve all applicable upstream license notices and attribution.

The authoritative source-to-port ledger is [docs/OPENCODE_PARITY.md](docs/OPENCODE_PARITY.md). Every upstream module, route, dialog, interaction and runtime subsystem in scope must be mapped to a CodeAgent implementation path and backed by tests or reproducible manual evidence.

## Pinned upstream reference

- Repository: https://github.com/anomalyco/opencode
- Branch at audit: `dev`
- Commit: `0d7474c9f4cbbb155638dc2bcd39d1b85d08c849`
- All parity claims must be tied to this immutable commit or a later explicitly re-audited pin.

## Target product architecture

- **Application architecture:** port OpenCode's package/module boundaries and lifecycle; do not retain the old CodeAgent core as a hidden implementation layer.
- **TUI:** SolidJS + `@opentui/solid`; exact upstream route, component, dialog, layout, keybinding, composer, transcript and responsive behavior.
- **Backend/runtime:** OpenCode-derived server/application lifecycle, agent loop, event flow, sessions/messages/parts, context/compaction, permissions and cancellation.
- **Providers/AI:** OpenCode-derived provider registry, auth/credential flows, model catalog/discovery, protocol adapters, streaming, retries, usage and error semantics.
- **Tools:** OpenCode-derived tool registry, schemas, execution lifecycle, permissions, file operations, shell, diagnostics and task progress.
- **Storage/configuration:** OpenCode-derived data model, database/migrations, cache/index lifecycle, layered configuration and reload behavior.
- **Extensions:** OpenCode-compatible MCP, plugins, hooks, skills, agents, commands, formatters and language integrations in scope.
- **CLI/server:** OpenCode-compatible command dispatch, interactive and non-interactive execution, HTTP/API and diagnostics, under the `ca` command and CodeAgent brand.
- **Distribution/security:** retain a working CodeAgent installer while porting upstream runtime security, trust, sandbox and credential boundaries.

## Non-negotiable removal rule

Once the corresponding upstream subsystem is operational, delete the replaced CodeAgent implementation and its dead tests, scripts, dependencies and documentation. Do not keep old runtime code under renamed directories. Keep only genuinely neutral utilities or explicitly approved CodeAgent-specific extensions that are directly consumed by the new architecture.

## Historical baseline — current implementation before full replacement

The following describes the legacy implementation that is being replaced. These checkboxes are historical inventory only; they do not satisfy the new OpenCode-port acceptance criteria:

- [x] CLI and non-interactive runner.
- [x] SolidJS + OpenTUI route-based Home/Session UI with a shared application shell, centered Home composer,
  Session footer composer, responsive transcript/sidebar, shared dialog stack with
  dedicated provider-auth, model-picker and searchable-selection components, permission prompts,
  command palette, model/agent/session pickers, themes, native scrolling and up to
  ten session tabs with numeric shortcuts.
- [x] OpenAI-compatible and Anthropic streaming adapters.
- [x] Custom provider endpoints, credential storage, retry and timeout handling.
- [x] Agent tool loop with read/write/edit/list/glob/grep/bash/todo/task tools.
- [x] Project instructions and AGENTS.md integration.
- [x] SQLite sessions, resume, list/show/delete/export and file snapshots.
- [x] File undo/redo, Git context and Git worktree management.
- [x] Image attachments, LSP diagnostics, Markdown commands and skills.
- [x] Local stdio and remote HTTP MCP tools.
- [x] Local JavaScript plugin hooks.
- [x] HTTP/SSE API and token authentication for external binds.
- [x] Diagnostics, token/cost summaries and CLI update/uninstall commands.
- [x] MIT LICENSE and independent-project NOTICE.


## Full application replacement gate (supersedes historical baseline)

The historical feature checklist below records what the pre-port CodeAgent implementation contains. It is not a list of components to preserve. Issue #25 and the pinned upstream source define the target architecture. A legacy feature is complete only after its behavior is ported to the OpenCode-derived implementation, covered by tests, and the replaced legacy implementation is removed.

Required replacement layers: application/bootstrap; CLI; TUI routes/components/dialogs/keybindings; server/API/event transport; sessions/messages/parts/context; agent loop; providers/auth/model catalog; tools/permissions; database/storage/migrations; configuration; MCP/plugins/hooks/skills/agents; security/sandbox/trust; diagnostics and packaging.

A migration utility may translate old CodeAgent data once. It must not load the old runtime, and it must not be used by normal application execution. No old CodeAgent backend service, registry, event bus, session store, provider client or tool runner may remain in the production dependency graph.

## Phase 0 — upstream audit, architecture port and compliance

- [x] Inspect the upstream OpenCode repository and current official documentation.
- [x] Record the main upstream feature areas for CLI/TUI parity.
- [x] Confirm CodeAgent's independent brand and command names.
- [x] Create a feature-by-feature implementation and verification ledger.
- [ ] Complete a source-code-level audit of all relevant upstream packages at the pinned commit and create a source-to-port ledger.
- [ ] Port the OpenCode application/backend architecture and replace the legacy CodeAgent runtime; do not delegate to old services.
- [ ] Generate a dependency license/SPDX inventory and check transitive licenses.
- [ ] Record any source reuse and preserve all upstream copyright/license notices.
- [ ] Review security implications of plugins, MCP, shell and remote API exposure.

Acceptance: every upstream module and behavior in scope appears in the parity ledger with its pinned source path, CodeAgent path, adaptation notes, evidence and status. The old runtime is not an accepted fallback.

## Phase 1 — core CLI, TUI and agent

- [x] OpenAI-compatible and Anthropic provider clients.
- [x] Provider registry, model listing and credential store.
- [x] Streamed tool loop, permissions and approval prompts.
- [x] SQLite sessions, resume, export, undo and redo.
- [x] SolidJS + OpenTUI runtime, route-specific Home/Session composition, shared
  state/action controllers, native scrollbox transcript, composer, pickers, palette
  and ten persistent session tabs.
- [x] CLI commands, JSONL mode and diagnostics.
- [x] MCP client/manager, local plugin host and AGENTS.md instructions.
- [x] Unit, agent-loop, CLI, API and TUI test suites exist.
- [ ] Add direct regression coverage for every implemented TUI tab operation,
  provider failure mode and tool permission boundary.
- [ ] Add cross-platform first-run and TUI smoke tests.

Acceptance: CodeAgent can complete an agent run against a mock streaming provider,
execute a real tool, persist the transcript, resume the session and undo/redo a
file change. The installed command starts and prints help.

## Phase 2 — close functional parity gaps

### P0: safe editing and recovery

- [x] Delete, move and rename file tools with explicit permission checks and
  snapshot undo/redo (directory operations intentionally unsupported).
- [x] Unified patch tool with clean-apply validation and checkpoint support.
- [x] Sandbox integrated in the Bash execution path (Linux bubblewrap and macOS
  Seatbelt); explicit opt-in, network disabled by default, clean environment.
- [x] Verify Linux bubblewrap with a real isolated process in CI (Ubuntu runner;
  `test/sandbox.test.ts`, host filesystem write denied and project write allowed).
- [ ] Verify macOS Seatbelt with the equivalent real isolated process on a macOS runner.
- [x] Detect unfinished assistant turns with active checkpoints after reopening
  the SQLite database; list and explicitly restore them with
  `ca sessions recover <checkpoint-id>`.
- [x] Recovery preflights backups and refuses missing blobs or paths redirected
  outside the project; rollback requires confirmation.
- [ ] Add process-level SIGKILL tests, recovery for interrupted messages created
  before snapshot registration, and concurrent-process/session lease handling.
- [ ] Automatic and manual context compaction with persisted summaries.
- [x] Ordered permission rules with last-match-wins resource matching, global-to-agent layering, and session-scoped saved approvals.
- [x] Enforce dedicated read/glob/grep/skill permission actions on their built-in tool paths.

### P1: OpenCode parity depth

- [ ] Provider catalog/adapters beyond the two built-in API protocols.
- [ ] Model variants, capabilities, custom request headers/body and provider options.
- [ ] Web search alongside the existing URL-fetch tool.
- [ ] MCP OAuth, resources, prompts, notifications, reconnect and full lifecycle.
- [x] Require explicit, project-scoped trust before importing project-local JavaScript plugins; bind approvals to canonical path and SHA-256, support revocation, and fail closed in non-interactive runtimes.
- [ ] Plugin package loading, more lifecycle hooks and plugin-provided tools/agents.
- [ ] OpenCode-compatible skills discovery paths, supporting resources and remote
  skill catalogs.
- [ ] File formatters and post-edit formatter reporting.
- [ ] File watcher and safe configuration/instruction reload.
- [ ] Full PTY terminal sessions with attach/interrupt/close lifecycle.
- [x] TUI external prompt editor (`$VISUAL`/`$EDITOR`), FIFO queued prompts and file-checkpoint timeline with confirmed undo/redo.
- [ ] Steering an active run.
  - [x] OpenCode shell mode (`!`) with permissioned command execution, streamed output and mode-aware history.
  - [x] Out-of-band side questions (`/btw`) and persistent session goals (`/goal`).
- [ ] Session rename/move and message-level conversation revert.
  - [x] Fork a new session from a selected message.
- [ ] More complete LSP features beyond post-edit diagnostics.
- [ ] Optional browser automation after a separate security review.

### P2: external integrations

- [ ] SDK or Agent Client Protocol adapter.
- [ ] Versioned API schema and client compatibility tests.
- [ ] Evaluate shareable sessions/cloud sync with a defined privacy model.
- [ ] Evaluate desktop/mobile integrations separately; they are not part of CLI
  acceptance unless explicitly requested.

Acceptance: every P0 item is implemented and tested; P1 features are either
implemented with tests or explicitly excluded with a documented reason. No
missing feature is described as complete.

## Phase 3 — distribution and hardening

- [x] Public curl installer: source archive download, build, user-local install,
  PATH instructions, local upgrade and uninstall round-trip verified in CI on
  Node 26.4.0.
- [ ] npm package publication with provenance, release tags and upgrade channels.
- [ ] Homebrew tap for macOS/Linux.
- [ ] Standalone binaries for selected OS/architectures.
- [ ] Cross-platform install/upgrade/uninstall tests.
- [ ] Telemetry design and opt-in controls only if telemetry is actually needed.
- [x] GitHub Actions matrix for Node 26.4.0 exists.
- [x] npm build-before-pack and clean-prefix package smoke test exists.
- [x] CI runs the public installer and PATH/upgrade/uninstall smoke checks.
- [ ] Add macOS CI and verify Seatbelt runtime isolation there.
- [ ] Verify Linux bubblewrap runtime isolation in CI (test introduced; current
  runner result pending).

Acceptance: a clean machine can install, run `ca --help`, configure a model,
complete a task, upgrade and uninstall without requiring sudo. CI passes on
all advertised platforms.

## Phase 4 — release qualification

- [ ] Build, typecheck and all tests pass on supported Node versions.
- [ ] First-run and model authentication tested with real provider credentials
  in a secured/manual release checklist (never store keys in CI logs).
- [ ] Streamed generation, tool calls, timeout, cancellation and rate-limit
  handling tested.
- [ ] File read/write/edit/delete/move/patch operations tested, including
  symlink traversal and permission denial.
- [ ] Git/worktree operations tested with clean and dirty worktrees.
- [ ] Session create/switch/resume/fork/undo/redo/recovery tested.
- [ ] Restart after normal exit and SIGINT tested.
- [ ] Full SIGKILL-level integration and concurrent process recovery tested.
- [ ] Linux/macOS install and uninstall tested from clean environments.
- [ ] Documentation, license inventory, release notes and rollback procedure
  reviewed.

Acceptance: no unresolved P0 defects; all release checks have durable CI or
manual evidence. Do not call the project a complete OpenCode equivalent while
critical parity gaps remain.

## Security constraints

- Shell commands execute with the CodeAgent process's OS privileges unless the
  opt-in OS sandbox is active.
- `--yes` is an explicit approval bypass and is suitable only for trusted
  projects and environments.
- The TUI and headless API must not leak API keys into tool output, logs or
  child-process environments.
- Non-loopback API binds require a bearer token.
- Sandbox claims require OS-level tests; a filtered environment alone is not a
  sandbox.
- User-global plugins and configured MCP processes are trusted code unless an OS sandbox is explicitly used. Project-local plugins are blocked before import until the user explicitly trusts the exact canonical file and content digest.

## Current limitations and scope

- The supplied "additional changes" section is a placeholder and contains no
  concrete extra requirements; keep the architecture extensible without
  inventing extra product features.
- The supplied technical brief was repeated verbatim; it is represented once.
- CodeAgent remains the product name and `ca` the command.
- OpenCode Desktop/mobile/hosted cloud products are tracked separately from
  terminal CLI parity.
- Current providers: OpenAI-compatible and Anthropic-compatible adapters with
  custom endpoints; this is not yet the broad multi-provider catalog advertised
  by OpenCode.
- Current MCP client supports tool discovery/calls over local stdio and remote
  HTTP, not the full MCP authentication/resources/prompts lifecycle.
- Current plugins are local JavaScript hooks, not full package-based extensions.
- Current LSP integration reports diagnostics; it is not yet a complete LSP
  feature surface.
- Bash sandbox integration is now wired and opt-in. Linux bubblewrap isolation
  passes a real CI runtime test; macOS Seatbelt runtime validation is still open.

## Sources

- Upstream repository: https://github.com/anomalyco/opencode
- Official overview: https://opencode.ai/
- TUI: https://opencode.ai/docs/cli/tui
- Keybinds: https://opencode.ai/docs/cli/keybinds
- Agents: https://opencode.ai/docs/agents
- Permissions: https://opencode.ai/docs/permissions
- Tools: https://opencode.ai/docs/tools
- Configuration: https://opencode.ai/docs/config
- Providers/models: https://opencode.ai/docs/providers and https://opencode.ai/docs/models
- MCP: https://opencode.ai/docs/mcp-servers
- Skills: https://opencode.ai/docs/skills
- Plugins: https://opencode.ai/docs/build/plugins
- Snapshots: https://opencode.ai/docs/snapshots


## Repository execution policy

- The only working branch is `main`. Implement approved work directly on `main`; do not create feature branches or pull requests for routine development.
- Before reusing any existing non-main branch, compare it with `main` and selectively carry over only verified, still-missing changes. Do not merge stale histories wholesale.
- Delete non-main branches once their unique work is either safely incorporated or confirmed obsolete. Never delete a branch with unreviewed unique work.
- The complete OpenCode UI **and backend/runtime replacement** is tracked in [Issue #25](https://github.com/gymnasticst/my-app/issues/25). Existing SolidJS scaffolding and CodeAgent core services are transitional legacy implementation, not acceptance. The final release must contain only the OpenCode-derived runtime adapted for CodeAgent.
