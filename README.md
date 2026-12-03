# CodeAgent
[![CI](https://github.com/gymnasticst/my-app/actions/workflows/ci.yml/badge.svg)](https://github.com/gymnasticst/my-app/actions/workflows/ci.yml)[![CodeQL](https://github.com/gymnasticst/my-app/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/gymnasticst/my-app/actions/workflows/github-code-scanning/codeql)[![Release](https://github.com/gymnasticst/my-app/actions/workflows/release.yml/badge.svg)](https://github.com/gymnasticst/my-app/actions/workflows/release.yml)


CodeAgent is an AI coding agent for the terminal. It combines a full-screen TUI,
an autonomous tool loop, resumable sessions, model providers, project
instructions, agents, MCP servers and plugins in one ca command.

CodeAgent is an independent project inspired by the workflow and feature set
of OpenCode. It is not built by, endorsed by or affiliated with the
OpenCode team.

## Requirements and installation

- Linux or macOS.
- Node.js 26.4 or newer for the Solid/OpenTUI renderer (the launcher enables `--experimental-ffi` and `--conditions=browser`). Bun 1.3.14 or newer is also supported when running from source.
- curl and tar for the one-line installer. Git is recommended for project history and worktree features.

Install the latest version directly from the public GitHub repository:

~~~bash
curl -fsSL https://raw.githubusercontent.com/gymnasticst/my-app/main/install.sh | bash
~~~

The installer downloads the source archive over HTTPS, builds it in a
temporary directory and installs it into `~/.local/opt/ca`. The
launcher is placed in `~/.local/bin/ca`; no sudo or Git is required.
The installer adds `~/.local/bin` to your shell profile automatically.
Run the printed `source` command once (or open a new terminal) to activate it.
After installation:

~~~bash
ca --help
ca doctor
cd /path/to/your/project
ca
~~~

To install a particular branch, tag or commit:

~~~bash
curl -fsSL https://raw.githubusercontent.com/gymnasticst/my-app/main/install.sh | CODEAGENT_REF=main bash
~~~

You can also install from npm once a published release is available:

~~~bash
npm install -g codeagent
~~~

For a one-shot task:

~~~bash
ca run --yes "fix the failing tests and explain the changes"
~~~

When you enter the TUI, CodeAgent checks GitHub for a newer version in the
background. The result is cached for 24 hours. An update notice includes the
`ca upgrade` command; updates are never installed without confirmation.
Disable the check in Settings → Updates → Check for updates, or set
`CODEAGENT_DISABLE_UPDATE_CHECK=1`.

The npm package builds its TypeScript output before packing. To build
from a checkout:

~~~bash
npm install
npm run build
node --experimental-ffi --conditions=browser dist/index.js --help
~~~

## TUI architecture

The active terminal interface is built with SolidJS and `@opentui/solid`.
Home and Session are separate routes, with shared route, dialog, session,
permission and agent-runtime providers. The TUI uses CodeAgent's existing
session database, provider registry, tools, MCP manager and AgentRuntime;
there is one active terminal interface.

## Connect a model

CodeAgent supports OpenAI-compatible and Anthropic-compatible APIs,
including custom endpoints that implement either protocol.

Credentials can be supplied using environment variables:

~~~bash
export OPENAI_API_KEY=...
# or ANTHROPIC_API_KEY / CODEAGENT_API_KEY_<PROVIDER>
~~~

Or store a credential in CodeAgent's local auth store:

~~~bash
ca auth login openai
~~~

Keys stored by CodeAgent are written with restrictive file permissions
(mode 0600 on POSIX systems). Environment variables take precedence.

Enable web search by setting a Brave Search API key. The API key is read from
`BRAVE_SEARCH_API_KEY` (or `BRAVE_API_KEY`); it is not sent to custom endpoints
unless you explicitly set `websearch.apiKey` for that endpoint.

~~~bash
export BRAVE_SEARCH_API_KEY=...
~~~

Optionally configure result targeting in `ca.json`:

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

Choose a model in the TUI with ctrl+k or set one in ca.json:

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

Set model to local/coder to use the example provider. Both ca.json and
ca.jsonc are supported, including comments and trailing commas.
Configuration merges from global settings, parent directories and the
current project, with project configuration taking precedence.

## Commands

| Command | Purpose |
| --- | --- |
| ca [dir] / ca tui | Open the full-screen TUI |
| ca run [prompt] | Execute one task; --json streams machine-readable events, --yes approves prompts |
| ca sessions | List, inspect, delete and recover interrupted sessions |
| ca export | Export a session as Markdown or JSON |
| ca models | Show configured providers and available models |
| ca agents | List, inspect and manage agents |
| ca auth | Store and inspect API keys |
| ca config | Read and change configuration |
| ca commands | List file-based slash commands and skills |
| ca stats | Token and estimated cost summaries |
| ca mcp | Configure MCP servers |
| ca plugins | Review, trust and revoke project-local plugins |
| ca serve | Start the headless HTTP API |
| ca init | Generate project instructions in AGENTS.md |
| ca undo / ca redo | Restore or reapply file checkpoints |
| ca worktree | Manage Git worktrees |
| ca doctor | Diagnose Node, config, storage and connectivity |
| ca paths | Print configuration and data locations |
| ca upgrade | Update CodeAgent from GitHub source or npm |
| ca uninstall | Remove the CLI; --purge also deletes local data |

Every command supports --help; ca --help lists the command surface.

### Recover an interrupted run

If CodeAgent or the terminal process is killed during a file-editing run, list
checkpoints whose assistant turn did not finish:

~~~bash
ca sessions recover
~~~

Stop the original CodeAgent process first. Select the checkpoint ID and run:

~~~bash
ca sessions recover <checkpoint-id>
~~~

CodeAgent asks for confirmation before restoring the pre-run file versions. This
can overwrite project edits made after the crash. Missing backups and paths
that now resolve through a symlink outside the project are refused. Recovery
is manual; CodeAgent does not silently roll back files on startup.

## TUI keys

| Key | Action |
| --- | --- |
| enter | Send the prompt |
| ctrl+j | Insert a newline |
| tab | Complete file mentions (@) and slash commands (/) |

File mentions can include source line ranges, for example `@src/app.ts#20`
or `@src/app.ts#20-45`. Only the selected lines are added to the model context.
| ctrl+p | Command palette |
| ctrl+k | Model picker |
| ctrl+o | Session picker |
| ctrl+tab / ctrl+shift+tab | Switch to next / previous tab |
| ctrl+shift+t | Reopen the most recently closed tab |
| ctrl+1..9 | Switch to tab by number |
| ctrl+x, then enter | Queue a prompt while CodeAgent is working |
| esc | Close a dialog; press twice within 3 seconds to stop a running task |

TUI shortcuts can be overridden in the global `ca.json`:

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
with `leader.timeout`. Supported action IDs include
`command.palette.show`, `session.tab.next`, `session.tab.previous` and
`session.tab.reopen`, `session.new`, `session.list`, `model.list`,
`agent.list`, `theme.switch`, `settings.open` (legacy alias: `opencode.settings`), `session.tab.close`,
`session.interrupt`, `session.page.up`, `session.page.down`,
`agent.cycle`, `agent.cycle.reverse` and `app.exit`. Leader sequences are supported. The full OpenCode binding descriptor format is not yet implemented.

`/status` also shows the eight most recent status notifications, so short-lived results can be reviewed later.\n\n## Security and permissions

CodeAgent asks before shell commands, web requests and MCP tool calls by
default. The TUI presents approval prompts inline. External filesystem
paths also require approval; paths reached through symbolic links are
resolved before project-boundary checks. Project-local file operations
remain available by default.

ca run --yes and ca serve --yes explicitly auto-approve permission
prompts. Use these flags only in environments where the model and the
project contents are trusted.

Bash commands normally run with the operating-system rights of the CodeAgent
process. An opt-in OS sandbox is available for shell tools on Linux
(bubblewrap) and macOS (Seatbelt):

~~~bash
ca run --sandbox "inspect the project and run its tests"
ca run --sandbox --sandbox-network "install dependencies and run tests"
~~~

The first command runs without network access inside the sandbox. Network
access is enabled only by the explicit `--sandbox-network` flag. TUI runs
can enable the same default in `ca.json`:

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
sandbox mode still have the operating-system rights of the CodeAgent process.
Do not treat sandboxing as a replacement for reviewing commands, permissions
or backups.

Project-local JavaScript plugins in .ca/plugins/ are untrusted and skipped before
import until explicitly approved. Review the canonical path and content digest with
`ca plugins list`, approve one plugin with `ca plugins trust <name>` (the command asks for confirmation), and revoke it
with `ca plugins revoke <name>`. Approval is scoped to the project, canonical file
path and exact content hash; changing the file requires a new approval. `ca run --yes`
never approves plugins; `ca plugins trust <name> --yes` is the explicit non-interactive approval command. User-global plugins in the CodeAgent config directory
are treated as user-installed code. See [plugin security](docs/PLUGIN_SECURITY.md).

The HTTP API binds to 127.0.0.1 by default. Binding to a non-loopback
interface requires a bearer token:

~~~bash
export CODEAGENT_SERVER_TOKEN="$(openssl rand -hex 32)"
ca serve --host 0.0.0.0 --port 4096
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
  .ca/agents/ or ~/.config/ca/agents/.
- Sessions: SQLite under ~/.local/share/ca; override locations with
  CODEAGENT_HOME or CODEAGENT_DB. Resume with ca run --session <id> or from
  the TUI.
- Checkpoints: file writes are snapshotted for undo and redo. After a crash,
  use `ca sessions recover` to list interrupted turns; select a checkpoint
  to restore its pre-run files after explicit confirmation.
- LSP: configured language servers can report diagnostics after edits.
- MCP: local stdio and remote HTTP servers expose external tools.
- Plugins: user-global JavaScript modules in ~/.config/ca/plugins/ are treated as
  user-installed code; project-local modules in .ca/plugins/ require explicit,
  hash- and path-scoped trust before import. See docs/PLUGIN_SECURITY.md.

## Development and verification

~~~bash
npm install
npm run typecheck
npm test
npm run build
npm pack
~~~

Tests exercise the provider stream and agent tool loop against a local
mock HTTP server, along with CLI, session, API, permission, path and TUI
behaviour. GitHub Actions runs type-checking, tests, build and packaged
CLI installation checks on Node 26.4.0.

## License

MIT. See LICENSE and NOTICE.
