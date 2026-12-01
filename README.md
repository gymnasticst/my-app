# Ferro
[![CI](https://github.com/gymnasticst/my-app/actions/workflows/ci.yml/badge.svg)](https://github.com/gymnasticst/my-app/actions/workflows/ci.yml)


Ferro is an AI coding agent for the terminal. It combines a full-screen TUI,
an autonomous tool loop, resumable sessions, model providers, project
instructions, agents, MCP servers and plugins in one ferro command.

Ferro is an independent project inspired by the workflow and feature set
of OpenCode. It is not built by, endorsed by or affiliated with the
OpenCode team.

## Requirements and installation

- Linux or macOS.
- Node.js 26.4 or newer for the OpenTUI renderer (the launcher enables `--experimental-ffi`). Bun 1.3.14 or newer is also supported when running from source.
- curl and tar for the one-line installer. Git is recommended for project history and worktree features.

Install the latest version directly from the public GitHub repository:

~~~bash
curl -fsSL https://raw.githubusercontent.com/gymnasticst/my-app/main/install.sh | bash
~~~

The installer downloads the source archive over HTTPS, builds it in a
temporary directory and installs it into `~/.local/opt/ferro`. The
launcher is placed in `~/.local/bin/ferro`; no sudo or Git is required.
When the installer reports that `~/.local/bin` is not in PATH, add the
printed export line to your shell profile. After installation:

~~~bash
ferro --help
ferro doctor
cd /path/to/your/project
ferro
~~~

To install a particular branch, tag or commit:

~~~bash
curl -fsSL https://raw.githubusercontent.com/gymnasticst/my-app/main/install.sh | FERRO_REF=v0.1.0 bash
~~~

You can also install from npm once a published release is available:

~~~bash
npm install -g ferro-code
~~~

For a one-shot task:

~~~bash
ferro run --yes "fix the failing tests and explain the changes"
~~~

The npm package builds its TypeScript output before packing. To build
from a checkout:

~~~bash
npm install
npm run build
node --experimental-ffi dist/index.js --help
~~~

## Connect a model

Ferro supports OpenAI-compatible and Anthropic-compatible APIs,
including custom endpoints that implement either protocol.

Credentials can be supplied using environment variables:

~~~bash
export OPENAI_API_KEY=...
# or ANTHROPIC_API_KEY / FERRO_API_KEY_<PROVIDER>
~~~

Or store a credential in Ferro's local auth store:

~~~bash
ferro auth login openai
~~~

Keys stored by Ferro are written with restrictive file permissions
(mode 0600 on POSIX systems). Environment variables take precedence.

Enable web search by setting a Brave Search API key. The API key is read from
`BRAVE_SEARCH_API_KEY` (or `BRAVE_API_KEY`); it is not sent to custom endpoints
unless you explicitly set `websearch.apiKey` for that endpoint.

~~~bash
export BRAVE_SEARCH_API_KEY=...
~~~

Optionally configure result targeting in `ferro.json`:

~~~jsonc
{
  "websearch": {
    "provider": "brave",
    "country": "UA",
    "searchLang": "uk",
    "safeSearch": "moderate"
  }
}
~~~

The `websearch` tool searches the web and returns source URLs/snippets;
`webfetch` separately retrieves a known URL. Web searches require permission
and are not performed when permission is denied. Brave Search API requires
an active API key and plan.

Choose a model in the TUI with ctrl+k or set one in ferro.json:

~~~jsonc
{
  "model": "openai/gpt-4o",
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
          "limit": { "context": 32768, "output": 8192 }
        }
      }
    }
  }
}
~~~

Set model to local/coder to use the example provider. Both ferro.json and
ferro.jsonc are supported, including comments and trailing commas.
Configuration merges from global settings, parent directories and the
current project, with project configuration taking precedence.

## Commands

| Command | Purpose |
| --- | --- |
| ferro [dir] / ferro tui | Open the full-screen TUI |
| ferro run [prompt] | Execute one task; --json streams machine-readable events, --yes approves prompts |
| ferro sessions | List, inspect, delete and recover interrupted sessions |
| ferro export | Export a session as Markdown or JSON |
| ferro models | Show configured providers and available models |
| ferro agents | List, inspect and manage agents |
| ferro auth | Store and inspect API keys |
| ferro config | Read and change configuration |
| ferro commands | List file-based slash commands and skills |
| ferro stats | Token and estimated cost summaries |
| ferro mcp | Configure MCP servers |
| ferro serve | Start the headless HTTP API |
| ferro init | Generate project instructions in AGENTS.md |
| ferro undo / ferro redo | Restore or reapply file checkpoints |
| ferro worktree | Manage Git worktrees |
| ferro doctor | Diagnose Node, config, storage and connectivity |
| ferro paths | Print configuration and data locations |
| ferro upgrade | Check npm and install a newer release |
| ferro uninstall | Remove the CLI; --purge also deletes local data |

Every command supports --help; ferro --help lists the command surface.

### Recover an interrupted run

If Ferro or the terminal process is killed during a file-editing run, list
checkpoints whose assistant turn did not finish:

~~~bash
ferro sessions recover
~~~

Stop the original Ferro process first. Select the checkpoint ID and run:

~~~bash
ferro sessions recover <checkpoint-id>
~~~

Ferro asks for confirmation before restoring the pre-run file versions. This
can overwrite project edits made after the crash. Missing backups and paths
that now resolve through a symlink outside the project are refused. Recovery
is manual; Ferro does not silently roll back files on startup.

## TUI keys

| Key | Action |
| --- | --- |
| enter | Send the prompt |
| ctrl+j | Insert a newline |
| tab | Complete file mentions (@) and slash commands (/) |
| ctrl+p | Command palette |
| ctrl+k | Model picker |
| ctrl+o | Session picker |
| esc | Cancel the current run or close a dialog |

TUI shortcuts can be overridden in the global `ferro.json`:

~~~jsonc
{
  "keybinds": {
    "command.palette.show": "ctrl+shift+p",
    "session.new": "alt+n",
    "session.list": false,
    "app.exit": "<leader>q",
    "leader": "ctrl+space"
  }
}
~~~

A binding accepts one shortcut, comma-separated alternatives, or `false`/`"none"`
to disable that action. Prefix a shortcut with `<leader>` to create a two-key
sequence; the default leader key is `ctrl+x` and its timeout is configurable
with `leader.timeout`. Supported initial action IDs include
`command.palette.show`, `session.new`, `session.list`, `model.list`,
`agent.list`, `theme.switch`, `opencode.settings`, `session.tab.close`,
`session.interrupt`, `session.page.up`, `session.page.down`,
`agent.cycle`, `agent.cycle.reverse` and `app.exit`. This is an initial
subset; leader sequences and the full OpenCode binding descriptor format are
not implemented yet.

## Security and permissions

Ferro asks before shell commands, web requests and MCP tool calls by
default. The TUI presents approval prompts inline. External filesystem
paths also require approval; paths reached through symbolic links are
resolved before project-boundary checks. Project-local file operations
remain available by default.

ferro run --yes and ferro serve --yes explicitly auto-approve permission
prompts. Use these flags only in environments where the model and the
project contents are trusted.

Bash commands normally run with the operating-system rights of the Ferro
process. An opt-in OS sandbox is available for shell tools on Linux
(bubblewrap) and macOS (Seatbelt):

~~~bash
ferro run --sandbox "inspect the project and run its tests"
ferro run --sandbox --sandbox-network "install dependencies and run tests"
~~~

The first command runs without network access inside the sandbox. Network
access is enabled only by the explicit `--sandbox-network` flag. TUI runs
can enable the same default in `ferro.json`:

~~~jsonc
{
  "sandbox": {
    "enabled": true,
    "network": false
  }
}
~~~

Sandbox support is opt-in and currently has platform-specific prerequisites;
it is not available on native Windows (use WSL). Shell commands outside
sandbox mode still have the operating-system rights of the Ferro process.
Do not treat sandboxing as a replacement for reviewing commands, permissions
or backups.

The HTTP API binds to 127.0.0.1 by default. Binding to a non-loopback
interface requires a bearer token:

~~~bash
export FERRO_SERVER_TOKEN="$(openssl rand -hex 32)"
ferro serve --host 0.0.0.0 --port 4096
~~~

Send the token as Authorization: Bearer <token>. The API provides
GET /health, GET /models, GET /sessions, GET /sessions/:id,
GET /sessions/:id/export and POST /run. Disconnecting an SSE client
cancels the associated run.

## How it works

- Tools: read, write, edit, delete, move, patch, list, glob, grep, bash,
  todo, websearch, webfetch, diagnostics, skills and task subagents.
- Agents: build for implementation, plan for read-only planning and
  general for subagents. Custom agents use Markdown frontmatter under
  .ferro/agents/ or ~/.config/ferro/agents/.
- Sessions: SQLite under ~/.local/share/ferro; override locations with
  FERRO_HOME or FERRO_DB. Resume with ferro run --session <id> or from
  the TUI.
- Checkpoints: file writes are snapshotted for undo and redo. After a crash,
  use `ferro sessions recover` to list interrupted turns; select a checkpoint
  to restore its pre-run files after explicit confirmation.
- LSP: configured language servers can report diagnostics after edits.
- MCP: local stdio and remote HTTP servers expose external tools.
- Plugins: JavaScript modules can hook tool execution and session
  lifecycle events under ~/.config/ferro/plugins/ or .ferro/plugins/.

## Development and verification

~~~bash
npm ci
npm run typecheck
npm test
npm run build
npm pack
~~~

Tests exercise the provider stream and agent tool loop against a local
mock HTTP server, along with CLI, session, API, permission, path and TUI
behaviour. GitHub Actions runs type-checking, tests, build and packaged
CLI installation checks on Node 22 and Node 24.

## License

MIT. See LICENSE and NOTICE.
