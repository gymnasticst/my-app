# Ferro — build plan

## Goal and users

Ferro is a terminal AI coding agent for developers who want an
OpenCode-style workflow under their own brand: one `ferro` command, a
full-screen TUI, autonomous tools, resumable sessions, provider-agnostic
models, agents, permissions, MCP servers and plugins.

"Working" means: a developer installs the package, points it at any
OpenAI- or Anthropic-compatible endpoint, opens the TUI or runs
`ferro run "<task>"`, and the agent reads, edits and executes in the
project with approval, persists the session and can undo edits.

## Scope

In scope now:

- Provider layer (OpenAI-compatible streaming + Anthropic), custom
  providers, model registry, auth (env, `auth.json`).
- Tool loop: read, write, edit, list, glob, grep, bash, todo, webfetch,
  task (subagents); per-edit snapshots for undo/redo.
- Agents (build/plan/general + Markdown project agents), ordered
  permission rules, inline approvals.
- Sessions in SQLite (`node:sqlite`), resume, export, tabs.
- Config (`ferro.json`/`.jsonc`, global + project + parents, JSONC).
- MCP (stdio + HTTP), plugins (tool/session hooks), project
  instructions (`AGENTS.md`).
- TUI (Ink) and the CLI command surface.
- Tests: unit, agent-loop e2e against a local OpenAI-protocol server,
  CLI e2e, TUI frame render.

Out of scope for now: desktop/web clients, hosted sharing, LSP
integration, multi-user server mode, native installers.

## Architecture

- **Language/runtime**: TypeScript on Node ≥22.5, ESM, `tsc` to `dist/`.
  Reason: one binary-free install, `node:sqlite` needs no native build.
- **TUI**: Ink 6 + React 19. Reason: streaming text UI with input
  handling and no browser dependency.
- **Agent runtime** (`src/core/agent/runtime.ts`): stream → tool calls →
  permissions → execute → persist, with step/cost limits.
- **Providers** (`src/core/providers/`): registry resolves
  `provider/model`, streams via SSE, normalises usage/finish reasons.
- **Tools** (`src/core/tools/`): one `Tool` interface, approval through
  `PermissionEngine`, snapshots before writes.
- **Storage** (`src/core/session/`): SQLite sessions/messages/parts +
  snapshot table; paths from `FERRO_HOME`/`FERRO_DB`.
- **Config** (`src/core/config/`): zod schemas, JSONC loader, merge
  order global < parent < project.
- **Routes/APIs**: none (CLI product). MCP and provider HTTP are the
  only outbound calls.
- **Secrets**: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
  `FERRO_API_KEY_<PROVIDER>`, or `ferro auth login` (`auth.json` 0600).
- **Hosting**: npm package (`ferro-code`), bin `ferro`.

## Risks and assumptions

- Provider differences: only OpenAI and Anthropic wire formats are
  implemented; other vendors must expose one of them.
- Tool safety: bash runs with the user's rights; approvals and
  permission rules are the guardrail, not a sandbox.
- Terminal capture: the TUI needs a TTY; automated checks render the
  real Ink tree and separately exercise the agent loop.
- Assumption: Node ≥22.5 (for `node:sqlite`) and no native modules.

## Phase 1: Working agent CLI and TUI

Goal: a user can install, configure a model and complete a real task
with tools from the TUI or `ferro run`.

- [x] Provider registry, streaming OpenAI/Anthropic clients, auth store
- [x] Tool loop with permissions, approvals and snapshots
- [x] SQLite sessions, resume, export, undo/redo
- [x] Ink TUI: transcript, composer, palette, model/session/agent pickers
- [x] CLI surface (run, tui, sessions, models, agents, auth, config, mcp, doctor, …)
- [x] MCP client/manager, plugin host, AGENTS.md instructions
- [x] Unit, agent-loop e2e (mock SSE server), CLI e2e and TUI frame tests
- [x] Strict TypeScript (`strict` + `noUncheckedIndexedAccess`), build + pack verified

Acceptance: `npm test` is green; `ferro run --yes "<task>"` writes the
requested file through the real tool loop against a mock provider; the
TUI renders its frame and the packaged binary responds to `--help`.

## Phase 2: Parity depth

Goal: close the largest OpenCode gaps that affect daily use.

- [ ] Share/session links or a `ferro serve` headless API
- [ ] LSP diagnostics fed back into the tool loop
- [ ] Skills/commands directories with frontmatter, slash commands from files
- [ ] Image attachments in prompts for vision-capable models
- [ ] Cost/token dashboard per session (`ferro stats`)

Acceptance: each feature has a CLI/TUI entry point, tests, and works on
the packaged build.

## Phase 3: Distribution and hardening

Goal: installable everywhere and safe under real repositories.

- [ ] Homebrew tap and standalone binaries
- [ ] Sandboxed bash mode (container/seatbelt) opt-in
- [ ] Update flow (`ferro upgrade`) with version checks
- [ ] Crash-safe session recovery and telemetry opt-in

Acceptance: fresh-machine install documented and verified in CI; a
crash mid-run leaves a resumable session.
