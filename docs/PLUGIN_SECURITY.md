# Project plugin trust and execution boundary

CodeAgent supports JavaScript hook modules in two locations. Their trust policies are intentionally different.

- User-global plugins in the CodeAgent configuration directory are treated as code installed by the local user. Only install global plugins from sources you trust.
- Project-local plugins in .ca/plugins/ are untrusted by default. Opening a repository, starting the TUI, using ca run --yes, or starting a subagent does not grant trust and does not import project plugin code.

## Review, trust and revoke

List project plugins and inspect their trust status, canonical paths and SHA-256 digests:

~~~bash
ca plugins list
~~~

Review the source yourself, then approve one plugin:

~~~bash
ca plugins trust <name>
~~~

In an interactive terminal, CodeAgent displays the resolved path and digest and
asks for confirmation. In a non-interactive process, approval requires the
explicit `--yes` flag after you have reviewed the listing:

~~~bash
ca plugins trust <name> --yes
~~~

The command prints the plugin name, resolved canonical path, SHA-256 digest and trust scope before recording approval. Trust is limited to the canonical project root, plugin name, canonical file path and exact content digest. It is not a blanket approval for other repositories or future versions of the plugin.

Revoke approval:

~~~bash
ca plugins revoke <name>
~~~

The revocation applies to subsequent runtime creation. Restart an already-running CodeAgent process to ensure the plugin is no longer resident.

## Integrity and path rules

- Project plugin directory and file paths are resolved through realpath.
- A plugin directory that resolves outside the project is blocked.
- A plugin symlink whose target escapes .ca/plugins/ is blocked.
- Only regular .mjs, .cjs and .js files are candidates.
- Replacing the plugin contents or changing its canonical target invalidates the recorded approval. Review and trust the changed file again.
- An untrusted or blocked plugin is skipped before dynamic import, so its top-level JavaScript does not execute.

The trust record is stored in the user's CodeAgent state directory, not in the repository. A repository cannot grant itself trust by committing a trust record.

## Non-interactive use and permissions

Project plugin trust is separate from tool permissions. `ca run --yes` approves eligible tool permission prompts; it never approves project plugins. Headless execution, API runs and subagents fail closed for untrusted project plugins. First trust the exact plugin with `ca plugins trust <name> --yes` in the intended project; this is a separate, explicit plugin approval action.

Plugin code is arbitrary JavaScript and runs with the operating-system privileges of the CodeAgent process. Trust is not sandboxing. Do not approve plugins from repositories or authors you do not trust.

## Hook boundaries

- tool.execute.before receives an isolated copy of arguments. Its resulting arguments still pass through the tool's canonical schema parser and normal permission checks before execution.
- tool.execute.after receives immutable copies of the input and result. It may return a replacement visible output and title, but cannot change the original denial state, error state or metadata.
- Hook failures are isolated and logged; a failed hook does not grant tool permission.

These controls reduce accidental execution and prevent hook return values from rewriting the tool authorization outcome. They do not make a trusted plugin safe or constrain arbitrary code inside it.
