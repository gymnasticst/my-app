# CodeAgent — product roadmap and release plan

Audit date: 2026-12-01  
Product: **CodeAgent**  
CLI command: **ca**  
npm package: **codeagent**  
Default branch: **main**

## Goal

Build a standalone terminal AI coding agent under the CodeAgent brand, using the
current OpenCode product and documentation as the feature reference. The goal
is a practical CLI/TUI parity target, not a UI mock or a thin chat wrapper.

The implementation must work against real project files, run real commands,
persist sessions, request permissions and verify changes. A feature is not
complete merely because a source file or menu item exists.

The full upstream comparison is maintained in
[docs/OPENCODE_PARITY.md](docs/OPENCODE_PARITY.md). That file is the detailed
feature-by-feature register and must be updated whenever parity work changes.

## Product architecture

- **Runtime:** TypeScript, ESM, Node.js >=26.4.0 (required by the OpenTUI renderer).
- **TUI:** SolidJS + `@opentui/solid` on OpenTUI; one active TUI runtime, with route-based Home/Session composition and shared providers.
- **Agent runtime:** streamed model responses, tool loop, permissions, sessions,
  event model, checkpoints and child agents.
- **Providers:** OpenAI-compatible and Anthropic-compatible adapters; custom
  endpoints are configurable.
- **Tools:** project filesystem, shell, web fetch, diagnostics, skills and
  subagents. The parity ledger lists tools still missing.
- **Storage:** SQLite via node:sqlite, WAL mode; paths configurable through
  CODEAGENT_HOME and CODEAGENT_DB.
- **Configuration:** Zod schemas, JSON/JSONC and layered global/project config.
- **API:** optional HTTP/SSE server, loopback by default, bearer-token protected
  when bound to a non-loopback interface.
- **Extensions:** local plugins, MCP servers, Markdown agents, commands and skills.
- **Distribution:** source installer, planned npm/Homebrew/binary channels.
- **Secrets:** environment variables or local auth store; POSIX auth files use
  restrictive permissions.

## Current baseline — implemented source surface

These are present in the source tree; individual test status is tracked in the
parity ledger and CI:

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

## Phase 0 — research, design and compliance

- [x] Inspect the upstream OpenCode repository and current official documentation.
- [x] Record the main upstream feature areas for CLI/TUI parity.
- [x] Confirm CodeAgent's independent brand and command names.
- [x] Create a feature-by-feature implementation and verification ledger.
- [ ] Complete a source-code-level architectural audit of all relevant upstream
  packages and compare implementation trade-offs.
- [ ] Generate a dependency license/SPDX inventory and check transitive licenses.
- [ ] Record any source reuse and preserve all upstream copyright/license notices.
- [ ] Review security implications of plugins, MCP, shell and remote API exposure.

Acceptance: every feature in the scope appears in the parity ledger with a
status, a gap description and a test/verification requirement.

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
- The complete OpenCode-compatible TUI migration is tracked in [Issue #25](https://github.com/gymnasticst/my-app/issues/25). SolidJS scaffolding is not acceptance; completion requires the issue's interaction, runtime and verification criteria.
