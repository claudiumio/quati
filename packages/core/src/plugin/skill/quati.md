# Quati

This is an index of core Quati concepts. Quati has no documentation site yet,
so check what you say against this machine: `quati <command> --help` for the
terminal, `quati api get /openapi.json` for the server, and the source at
<https://github.com/claudiumio/quati> for the rest. If none of them settles a
question, say so instead of guessing.

## CLI

Terminal and TUI preferences (`run`, `mini`, themes, input, sessions, tabs,
diffs, alerts, keybindings, terminal plugins, debugging) live in global
`~/.config/quati/cli.json` (or `$XDG_CONFIG_HOME/quati/cli.json`).
There is no project-local CLI config. `QUATI_CLI_CONFIG_CONTENT` merges
inline JSON over it. Most settings are also under `Ctrl+P` → **Open settings**.

- CLI settings: terminal-only settings;
  do not put these in `quati.json(c)`.
- Keybinds: configured under
  `keybinds` in `cli.json` (`keybinds.leader` for the leader key,
  `leader.timeout` for timing; values can be a string, string array, or object
  with `preventDefault`; disable with `"none"` or `false`). Never guess
  command IDs, defaults, or key syntax.

## Quati configuration

Server and project configuration uses JSON or JSONC.

Global config lives at `~/.config/quati/quati.json(c)`. Project config
lives in any directory as `quati.json(c)` or `.quati/quati.json(c)`.
Discovery walks from the filesystem root down to the current Location directory,
merging direct `quati.json(c)` files first, then `.quati/quati.json(c)`
files — so any `.quati` config overrides any direct config, and both
override global config.

Common fields: `model`, `default_agent`, `permissions`, `agents`,
`commands`, `plugins`, `providers`, `mcp`, `skills`, `instructions`,
`references`, `formatter`, `lsp`.

Config changes apply live without a restart; Quati watches config files and
reloads agents, commands, skills, MCP servers, and plugins on save (and the TUI
watches `cli.json`). Use `/reload` to force a full reload. Don't tell the
user to restart Quati after editing config.

Preserve unrelated settings when editing, and never guess field shapes.

## MCP servers

Configured under `mcp.servers`. Prefer the CLI so unrelated config is
preserved; pass `--global` unless the user wants project-local config:

```sh
quati mcp add <name> --global --url <remote-url>
quati mcp list
```

Remote servers use OAuth by default. If `mcp list` shows a server needs auth,
tell the user to run `/mcps`, select it, and sign in. Do not run
`quati mcp auth` through the shell tool (its interactive auth link can be
hidden). Report the server as awaiting sign-in until status confirms connected.

Do not ask for or store an API key when OAuth is supported. For header-based
auth, use `{env:MCP_API_KEY}` instead of inline secrets.

## Plugins

Covers hooks, transforms, tools, plugin context, and package entrypoints. Also
see CLI plugins for TUI
extensions and RPC for custom
methods and events shared across plugins or clients.

## Service

Clients such as the TUI connect to a shared background service that owns
sessions, config, plugins, permissions, and tool execution. It starts
automatically; only restart it if stuck or unhealthy, not for config changes:

```sh
quati service restart
quati service status
```

## API

The server exposes an HTTP API described at `/openapi.json`.

Use your built-in tools first (including `tools.quati.*` and other Code Mode
namespaces in `search(...)`). Only fall back to `quati api` for things they
do not cover; it handles service discovery and auth and accepts either
`<method> <path>` or an OpenAPI operation ID:

```sh
quati api get /api/info
quati api post /api/example --data '{"key":"value"}'
quati api get /api/example --header 'X-Example:value'
```

Request bodies default to `Content-Type: application/json`. When connected to
an explicit server, reuse its configured server and auth context.

## Troubleshooting

First determine whether the problem is in the client, shared server, or one
project:

- Check `quati service status` and `quati api get /api/info`.
- Run `quati --standalone` (private server) to isolate shared-service issues.
- Inspect `~/.local/share/quati/log/quati.log` (`role=cli` for client
  startup, `role=server` for sessions, providers, plugins, permissions, tools).
- Reproduce once with `QUATI_LOG_LEVEL=DEBUG` when normal logs aren't enough.
- Do not delete or edit the database, service registration, or service config
  while diagnosing; back up persistent data before inspecting externally.
- Redact API keys, auth headers, prompts, file contents, and other sensitive
  data before sharing diagnostics.
