<div align="center">

# CodeAgent

**An open-source AI coding agent for the terminal**

[![CI](https://github.com/gymnasticst/my-app/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/gymnasticst/my-app/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/gymnasticst/my-app?include_prereleases&sort=semver&style=flat-square)](https://github.com/gymnasticst/my-app/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-99.6%25-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://github.com/gymnasticst/my-app)
[![Telegram](https://img.shields.io/badge/Telegram-Contact-26A5E4?style=flat-square&logo=telegram&logoColor=white)](https://t.me/nthntr)

[Installation](#installation) · [Quick start](#quick-start) · [Features](#features) · [Configuration](#configuration) · [Development](#development)

</div>

CodeAgent is a terminal-native AI coding agent built with **TypeScript**, **SolidJS**, and **OpenTUI**. It combines a full-screen TUI, resumable sessions, provider integrations, agents, project instructions, MCP servers, plugins, file checkpoints, and command-line automation in one `ca` command.

> [!NOTE]
> CodeAgent is an independent project inspired by OpenCode. It is not built by, endorsed by, or affiliated with the OpenCode team.

## Features

- **Full-screen terminal UI** — SolidJS-powered Home and Session routes with tabs, dialogs, workspace metadata and a centered composer
- **Autonomous coding** — implementation tools, subagents, diagnostics, and permission-aware execution
- **Resumable sessions** — SQLite-backed session history and recovery for interrupted runs
- **Multiple model providers** — OpenAI-compatible and Anthropic-compatible APIs, provider catalogs, and local endpoints
- **Project context** — `AGENTS.md`, custom agents, slash commands, skills, and project configuration
- **MCP support** — local stdio and remote HTTP tool servers
- **Secure plugins** — project-local plugins require explicit path- and digest-scoped approval
- **Safe file operations** — checkpoints support undo, redo, and crash recovery
- **Headless automation** — JSON events and a local HTTP API for scripts and integrations

## Requirements

- **Linux or macOS** — native Windows is not currently supported; use WSL
- **Node.js 26.4.0 or newer** for the Solid/OpenTUI renderer
- **Bun 1.3.14+** is also supported when running from source
- `curl` and `tar` for the one-line installer
- Git is recommended for history and worktree features

## Installation

Install the latest version from the public repository:

```bash
curl -fsSL https://raw.githubusercontent.com/gymnasticst/my-app/main/install.sh | bash
```

The installer builds the project in a temporary directory and installs it to:

- Program: `~/.local/opt/ca`
- Launcher: `~/.local/bin/ca`

It also adds `~/.local/bin` to the shell profile when needed. Restart the terminal or run:

```bash
source ~/.bashrc
# or source ~/.zshrc
```

### Install a branch, tag, or commit

```bash
curl -fsSL https://raw.githubusercontent.com/gymnasticst/my-app/main/install.sh | CODEAGENT_REF=main bash
```

Example versions:

```bash
CODEAGENT_REF=v0.20.0 bash
CODEAGENT_REF=<commit-sha> bash
```

### Install the npm package

```bash
npm install -g codeagent
```

## Quick start

Open the TUI:

```bash
cd /path/to/your/project
ca
```

Run a one-shot task:

```bash
ca run --yes "fix the failing tests and explain the changes"
```

Check the available commands:

```bash
ca --help
ca doctor
```

## Connect a model

CodeAgent supports OpenAI-compatible and Anthropic-compatible APIs, including custom endpoints.

### Environment variables

```bash
export OPENAI_API_KEY="..."
# or
export ANTHROPIC_API_KEY="..."
export CODEAGENT_API_KEY_<PROVIDER>="..."
```

### Local credential store

```bash
ca auth login openai
```

Credentials stored by CodeAgent are written with restrictive POSIX permissions (`0600`). Environment variables take precedence over stored credentials.

### Configure a custom provider

Create or edit `ca.json`:

```jsonc
{
  "model": "local/coder",
  "default_agent": "build",
  "provider": {
    "local": {
      "name": "Local OpenAI-compatible server",
      "api": "openai",
      "options": {
        "baseURL": "http://127.0.0.1:8080/v1",
        "apiKey": "local-key"
      },
      "models": {
        "coder": {
          "name": "Local coder",
          "limit": {
            "context": 32768,
            "output": 8192
          }
        }
      }
    }
  }
}
```

Both `ca.json` and `ca.jsonc` are supported. Configuration is merged in this order:

1. Global settings
2. Parent-directory configuration
3. Current-project configuration

The nearest project configuration takes precedence.

## Web search

Enable Brave Search with an API key:

```bash
export BRAVE_SEARCH_API_KEY="..."
# accepted alias:
export BRAVE_API_KEY="..."
```

Optional configuration:

```jsonc
{
  "websearch": {
    "provider": "brave",
    "country": "UA",
    "searchLang": "uk",
    "safeSearch": "moderate"
  }
}
```

Web searches require permission and are not sent to custom endpoints unless explicitly configured. Use `webfetch` for a known URL.

## Commands

| Command | Purpose |
| --- | --- |
| `ca [dir]`, `ca tui` | Open the full-screen terminal UI |
| `ca run [prompt]` | Execute a task; use `--json` for events and `--yes` to approve prompts |
| `ca sessions` | List, inspect, delete, and recover sessions |
| `ca export` | Export a session as Markdown or JSON |
| `ca models` | Show providers and available models |
| `ca agents` | List, inspect, and manage agents |
| `ca auth` | Store and inspect API credentials |
| `ca config` | Read or change configuration |
| `ca commands` | List slash commands and skills |
| `ca stats` | Show token and estimated-cost summaries |
| `ca mcp` | Configure MCP servers |
| `ca plugins` | Trust or revoke project-local plugins |
| `ca serve` | Start the local HTTP API |
| `ca init` | Generate project instructions in `AGENTS.md` |
| `ca undo`, `ca redo` | Restore or reapply file checkpoints |
| `ca worktree` | Manage Git worktrees |
| `ca doctor` | Diagnose Node, config, storage, and connectivity |
| `ca paths` | Print configuration and data locations |
| `ca upgrade` | Update from GitHub or npm |
| `ca uninstall` | Remove the CLI; `--purge` also deletes local data |

Every command supports `--help`.

## TUI shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>Enter</kbd> | Send prompt |
| <kbd>Ctrl</kbd>+<kbd>J</kbd> | Insert newline |
| <kbd>Tab</kbd> | Complete file mentions (`@`) and slash commands (`/`) |
| <kbd>Ctrl</kbd>+<kbd>P</kbd> | Open command palette |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> | Open model picker |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> | Open session picker |
| <kbd>Ctrl</kbd>+<kbd>Tab</kbd> | Next tab |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd> | Previous tab |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> | Reopen the latest closed tab |
| <kbd>Ctrl</kbd>+<kbd>1</kbd>–<kbd>9</kbd> | Switch to a tab by number |
| <kbd>Ctrl</kbd>+<kbd>X</kbd>, then <kbd>Enter</kbd> | Queue a prompt |
| <kbd>Esc</kbd> | Close a dialog; press twice in 3 seconds to stop a task |

File mentions can include source line ranges:

```text
@src/app.ts#20
@src/app.ts#20-45
```

Only the selected lines are included in the model context.

### Custom key bindings

```jsonc
{
  "keybinds": {
    "command.palette.show": "ctrl+shift+p",
    "session.new": "alt+n",
    "session.list": false,
    "app.exit": "<leader>q",
    "leader": "ctrl+space",
    "leader.timeout": 1500
  }
}
```

Bindings accept one shortcut, comma-separated alternatives, or `false`/`"none"` to disable an action.

## Security and permissions

CodeAgent asks before shell commands, web requests, and MCP tool calls by default. External filesystem paths require approval, while project-local file operations remain available by default.

> [!WARNING]
> `ca run --yes` and `ca serve --yes` auto-approve permission prompts. Use them only with trusted models and project contents.

### Optional command sandbox

Linux supports Bubblewrap; macOS supports Seatbelt:

```bash
ca run --sandbox "inspect the project and run its tests"
ca run --sandbox --sandbox-network "install dependencies and run tests"
```

TUI default:

```jsonc
{
  "sandbox": {
    "enabled": true,
    "network": false
  }
}
```

Sandbox support is platform-dependent and is not available on native Windows. Sandboxing does not replace permissions or backup review.

### Plugin trust

Project-local JavaScript plugins under `.ca/plugins/` are skipped until explicitly trusted.

```bash
ca plugins list
ca plugins trust <name>
ca plugins revoke <name>
```

Approval is scoped to the project, canonical path, and exact content digest. See [Plugin Security](docs/PLUGIN_SECURITY.md).

### HTTP server

The server binds to `127.0.0.1` by default. For a non-loopback interface:

```bash
export CODEAGENT_SERVER_TOKEN="$(openssl rand -hex 32)"
ca serve --host 0.0.0.0 --port 4096
```

Send the token as:

```http
Authorization: Bearer <token>
```

Available endpoints include:

- `GET /health`
- `GET /models`
- `GET /sessions`
- `GET /sessions/:id`
- `GET /sessions/:id/export`
- `POST /run`

## Recovery

If CodeAgent or the terminal is interrupted during a file-editing run:

```bash
ca sessions recover
```

Stop the original process first, select a checkpoint ID, and restore it explicitly:

```bash
ca sessions recover <checkpoint-id>
```

Recovery never runs silently at startup. Restoration can overwrite edits made after the crash, and missing backups or paths resolving outside the project are refused.

## Architecture

```text
src/
├── cli/       CLI commands and argument handling
├── core/      runtime and application services
├── server/    headless HTTP API
├── tui/       SolidJS/OpenTUI terminal interface
└── util/      shared utilities

packages/
├── core/      application runtime primitives
└── schema/    runtime schemas and data contracts

test/          CLI, session, provider, API, permission, and TUI tests
```

The active interface uses separate Home and Session routes with shared providers. Home shows the installed package version, GitHub repository and active project directory above the composer. Sessions use SQLite, while provider, tool, MCP, plugin, agent, and permission services compose through the application runtime.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
npm pack
```

The test suite covers provider streams and agent tool loops with a local mock HTTP server, as well as CLI, session, API, permission, path, and TUI behavior.

Useful documentation:

- [OpenCode parity ledger](docs/OPENCODE_PARITY.md)
- [Plugin security](docs/PLUGIN_SECURITY.md)
- [Release policy](docs/RELEASE_POLICY.md)
- [Changelog](CHANGELOG.md)

## Updates

CodeAgent checks GitHub when the TUI starts. If a newer release is available, the shared dialog offers **Update now** and **Later**. Updating runs the existing upgrade flow; restart CodeAgent after installation to use the new version. A known available release is cached for up to 24 hours, while a previous "up to date" result is checked again on the next launch.

Disable the update check with:

```bash
export CODEAGENT_DISABLE_UPDATE_CHECK=1
```

Or disable it under **Settings → Updates → Check for updates**.

## License

Released under the [MIT License](LICENSE).

## Contact

Questions, feedback, or collaboration: [@nthntr on Telegram](https://t.me/nthntr)
