# Ferro

Ferro is an AI coding agent for the terminal: a full-screen TUI, an
autonomous tool loop, sessions you can resume, provider-agnostic models,
project instructions, agents, MCP servers and plugins — packaged as one
`ferro` command.

Ferro is an independent product inspired by the feature set of
[OpenCode](https://opencode.ai). It is not built by, endorsed by or
affiliated with the OpenCode team.

## Install

```bash
npm install -g ferro-code     # installs the `ferro` command
ferro                         # open the TUI in the current project
ferro run "fix the failing tests"   # one-shot, non-interactive
```

Requires Node.js 22.5 or newer.

## Connect a model

Ferro talks to any OpenAI-compatible or Anthropic-compatible endpoint.
Pick either path:

```bash
# 1. environment variables (highest precedence)
export OPENAI_API_KEY=sk-...
# or ANTHROPIC_API_KEY / FERRO_API_KEY_<PROVIDER>

# 2. stored credentials (written with mode 0600)
ferro auth login openai

# 3. a provider block in ferro.json (see below)
```

Then choose the default model, either in the TUI with `ctrl+k`, or in
`ferro.json` at the project root:

```jsonc
{
  "model": "mock/mock-1",            // provider/model
  "default_agent": "build",
  "provider": {
    "mock": {
      "name": "Mock",
      "api": "openai",               // "openai" or "anthropic"
      "options": { "baseURL": "http://127.0.0.1:8080/v1", "apiKey": "test-key" },
      "models": { "mock-1": { "name": "Mock model", "limit": { "context": 8192, "output": 2048 } } }
    }
  }
}
```

`ferro.json` and `ferro.jsonc` are both read (comments and trailing
commas allowed). Settings merge from global config, project config and
`ferro.json` in parent directories; project wins.

## Commands

| Command | What it does |
| --- | --- |
| `ferro [dir]` / `ferro tui` | Open the full-screen TUI |
| `ferro run [prompt]` | Run one task, stream to stdout (`--json` for machine output, `--yes` to auto-approve) |
| `ferro sessions` | List, show, delete, export sessions |
| `ferro export` | Export a session as Markdown or JSON |
| `ferro models` | Configured providers/models, live listings |
| `ferro agents` | List, inspect, create, remove agents |
| `ferro auth` | Store and inspect API keys |
| `ferro config` | Read and change configuration |
| `ferro mcp` | Add, remove and list MCP servers |
| `ferro init` | Generate `AGENTS.md` from the real project |
| `ferro undo` / `ferro redo` | Restore or reapply file checkpoints |
| `ferro worktree` | Manage git worktrees |
| `ferro doctor` | Diagnose installation, config and connectivity |
| `ferro paths` | Show config, data and database locations |

Every command supports `--help`; `ferro --help` lists the whole surface.

## TUI keys

| Key | Action |
| --- | --- |
| `enter` | Send the prompt |
| `ctrl+j` | Newline |
| `tab` | Complete (`@` files, `/` commands) |
| `ctrl+p` | Command palette |
| `ctrl+k` | Model picker |
| `ctrl+o` | Sessions |
| `esc` | Cancel the current run / close a dialog |

## How it works

- **Tools**: read, write, edit, list, glob, grep, bash, todo, webfetch, task
  (subagents). Every edit is snapshotted, so `ferro undo` restores the
  file.
- **Agents**: `build` (full access), `plan` (read-only), `general`
  (subagent). Custom agents are Markdown with frontmatter in
  `~/.config/ferro/agents/` or `.ferro/agents/`.
- **Permissions**: ordered allow/ask/deny rules per action and resource;
  `ferro run --yes` auto-approves, the TUI asks inline.
- **Sessions**: SQLite under `~/.local/share/ferro` (override with
  `FERRO_HOME` or `FERRO_DB`), resume with `ferro run --session <id>` or
  from the TUI.
- **MCP**: local stdio and remote HTTP servers; tools appear as
  `<server>_<tool>`.
- **Plugins**: JavaScript files in `~/.config/ferro/plugins/` can hook
  tool execution and lifecycle events.

## Development

```bash
npm install
npm run typecheck   # tsc --noEmit, strict + noUncheckedIndexedAccess
npm test            # node:test via tsx: unit, CLI e2e, TUI frame render
npm run build       # emit dist/
npm run dev         # run from source
```

The tests use a real local HTTP server that speaks the OpenAI streaming
protocol, so the agent loop, tool execution, session persistence, CLI
and the rendered TUI frame are exercised without a network or an API
key.

## License

MIT.
