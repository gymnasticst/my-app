# Ferro — build plan

## Goal

Ferro is an independent terminal AI coding agent with an OpenCode-style
workflow under its own brand: a full-screen TUI, autonomous tool loop,
resumable sessions, provider-agnostic models, agents, permissions, MCP,
plugins and one ferro command.

A working release lets a developer install the package, configure an
OpenAI- or Anthropic-compatible model, ask Ferro to work in a project,
review permissions, inspect the changes, and undo file edits.

## Architecture

- Runtime: TypeScript, ESM, Node.js >=22.5; Node 24 recommended.
- TUI: Ink 6 + React 19.
- Agent runtime: stream responses, invoke tools, request permissions,
  persist sessions and checkpoints.
- Providers: OpenAI-compatible streaming and Anthropic streaming;
  custom providers implement one of these protocols.
- Tools: filesystem, shell, web fetch, diagnostics, skills and
  subagents; file writes are checkpointed.
- Storage: SQLite via node:sqlite; paths configurable through
  FERRO_HOME and FERRO_DB.
- Configuration: Zod schemas, JSONC files and layered global/project
  settings.
- API: optional headless HTTP/SSE server; loopback by default and
  bearer-token protected on non-loopback interfaces.
- Distribution: npm package ferro-code, executable ferro.
- Secrets: environment variables or local auth store (mode 0600).

## Phase 1: Working agent CLI and TUI

- [x] OpenAI-compatible and Anthropic provider clients.
- [x] Provider registry, model listing and credential store.
- [x] Tool loop, permissions, approval prompts and checkpoints.
- [x] SQLite sessions, resume, export, undo and redo.
- [x] Ink TUI, transcript, composer, pickers and command palette.
- [x] CLI command surface and diagnostics.
- [x] MCP client/manager, plugin host and AGENTS.md instructions.
- [x] Unit, agent-loop, CLI and TUI tests.
- [x] Strict TypeScript checks and production build.

Acceptance: an agent run can call a real tool against a mock provider,
persist the session, and return a useful result; the packaged command
starts and prints help.

## Phase 2: Parity depth

- [x] Headless ferro serve API with JSON and SSE runs.
- [x] LSP diagnostics fed back into the agent tool loop.
- [x] Skills and Markdown slash commands with frontmatter.
- [x] Image attachments for vision-capable models.
- [x] Token and estimated cost summaries through ferro stats.

The API is not a hosted sharing service; it is a local/headless
integration surface. Remote binding requires bearer-token auth.

## Phase 3: Distribution and hardening

- [ ] Homebrew tap and standalone binaries.
- [ ] Opt-in shell sandbox using a container or OS sandbox (Seatbelt).
- [x] ferro upgrade with semantic-version validation before install.
- [ ] Crash recovery verification across interrupted runs and
  interrupted checkpoints.
- [ ] Telemetry opt-in (not implemented; no telemetry is sent).
- [x] GitHub Actions verification on Node 22 and Node 24.
- [x] npm package build-before-pack and installed CLI smoke check.

## Security constraints and known limitations

- Shell commands run with the Ferro process's operating-system rights;
  there is no true OS/container sandbox yet.
- Shell, web fetch and MCP actions ask for approval by default.
  --yes is an explicit approval bypass for trusted environments.
- External filesystem paths require approval, including paths reached
  through symlinks.
- Only OpenAI-compatible and Anthropic-compatible provider protocols
  are currently implemented.
- The TUI requires a terminal. The headless API is intended for local
  integrations and must be given a bearer token when exposed externally.

## Release acceptance

A release candidate is ready when CI passes on the supported Node
versions, a packed npm artifact installs into a clean temporary prefix,
the installed ferro --help command runs, and a separate recovery test
proves that both a session and an interrupted file checkpoint can be
resumed or safely restored.
