export * as ConfigFlag from "./flag.js"

/** The `QUATI_FLAGS` entry that enables all flags except opt-in-only flags, as in `all,-media_blob`. */
export const wildcard = "all"

/**
 * Flags default to on in local and dev builds and off in releases. `alwaysOn` and `defaultOn` flags default on in
 * every build; `optInOnly` flags must be named explicitly in `experimental.<key>` or `QUATI_FLAGS`.
 * Read a flag with Core's `Flag.enabled("<key>")`.
 */
export const registry = {
  todo: "Give the agent a plan it keeps up to date, shown over the message box. On by default in every build; turn it off with QUATI_FLAGS=-todo or experimental.todo: false.",
  media_blob: "Store new session media once in a deduplicated blob table instead of inline in every message row.",
  context_index:
    "Keep a per-project full-text index of oversized shell output, loaded skill sections, and compacted session memory, with quati.context.search returning pointers for exact reads or stored text. See docs/adr/0001-0006.",
  session_asset:
    "List the images, videos, audio and documents a session shows at GET /api/experimental/session/:sessionID/asset, from a server-side index that session.asset.* events keep current.",
  artifacts: "Enable experimental artifacts backed by pluggable providers.",
  console_watches:
    "Watch Slack threads, GitHub pull requests, issues, commits and Actions runs, and the workspace's MCP servers' events through Quati Console, and wake sessions when they change.",
  model_promotions:
    "Send a model's promotion from models.dev with it (free, or a share off its price until a day), for the model picker to show what's on offer.",
  model_speeds:
    "Offer a model's faster and slower service tiers (fast, flex…) as speeds of that model: one entry in the model picker with a speed selector, instead of a separate entry per tier such as gpt-5.5-fast.",
  codemode:
    "Let the agent run Code Mode scripts with execute. Turned off, every tool is called directly, MCP tools included, and full_codemode is off too. On by default in every build.",
  full_codemode:
    "Run Quati's own tools, such as shell, read and edit, inside Code Mode scripts too. Turned off, only MCP and plugin tools go through scripts. On by default in every build. Requires codemode.",
  subagent_join:
    "Let subagent work join before it reports: mark a shell persistent to keep it running after its session reports.",
  subagent_autonomy:
    'Let the "subagents.autonomy" setting control how freely a thread delegates to subagents: off, on-request, auto (default) or always.',
  subagent_limit:
    'Queue subagents past "subagents.max_concurrent" (default 4) running at once under one parent session, instead of starting them all.',
  codemode_repl:
    "Keep Code Mode top-level declarations alive across execute calls within a session, persisted to SQLite with lazy unloading of cold bindings. Requires full_codemode.",
  codemode_shell_timeout:
    "Give the shell tool in Code Mode a `timeout` (default 10 minutes, max 2 hours) that stops the command and returns its output so far with `timedOut: true`, instead of letting it run until it exits. On by default in every build.",
  codemode_agents:
    "Let Code Mode scripts start subagents with agent() and make single model calls with llm(), each optionally returning a value checked against a schema, so one script can fan work out, verify it and combine the results.",
  machines: "Let a tool path name a machine, as in gpu:/work/train.py, and act on that machine's files and processes.",
  home_memory:
    "Give sessions a shared global memory/, docs/ and scripts/ workspace the agent can use freely, tidied by a daily maintenance session that reads recent conversations across projects.",
  project_overlay:
    "Load a personal config dir for each project from ~/.config/quati/project/<project-id>/, read like an extra .quati dir that ranks above the repo's own.",
  quati_api:
    'Let Code Mode scripts call the Quati HTTP API with fetch("quati:///api/..."), in-process and already signed in, with calls checked as the equivalent quati api shell command. On by default in local and dev builds and unavailable in releases.',
  compaction_jobs:
    "List a session's subagents, with their session IDs, and its running background jobs in its compaction checkpoints, so the agent can still continue or account for them after compacting.",
  skill_lazy:
    "List each skill on one line with a short description, within 20,000 tokens, tell the model to call the skill tool first on each new request, and let that tool search every skill's name and full description by relevance. In full Code Mode, replace that list with a few request-matched skills and short hints that load in parallel. Shorter skill context costs fewer prompt tokens in sessions with many skills.",
  sqlite_fts:
    "Build an SQLite full-text index of session titles and message text in the background, and enable the quati.session.search and quati.session.read tools. The index covers every session in the database and starts while any loaded location enables it; SQLite keeps it current from then on, also after this is turned off.",
  litellm_gateways: "Connect named LiteLLM gateways separately, each with its own browser sign-in and model catalog.",
  portkey:
    "Offer Portkey in /connect and load the models a Portkey API key can use from its Model Catalog, with limits, capabilities and prices from models.dev.",
  bifrost:
    "Offer Bifrost in /connect and load the models a Bifrost virtual key can use from the gateway, with its limits and prices and capabilities from models.dev.",
  browser_stream_tunnel:
    "Stream remote desktop browser TCP traffic over one prewarmed, ticket-authenticated binary WebSocket per live browser attachment instead of per-chunk RPC.",
  rich_media:
    "In the TUI, show videos inline, in a fullscreen viewer and in picture-in-picture, and attach videos to prompts.",
  mcp_apps:
    "Show MCP Apps (the io.modelcontextprotocol/ui extension) in the desktop app: the interactive view an MCP server attaches to a tool draws in a sandboxed frame under the call, and can call that server's tools with the session's permissions. Tools the server shows only to its app are hidden from the model.",
  tool_loop_guard:
    "Tell the agent when it repeats the same tool calls three times in a row, or the same short cycle of calls, interrupt it with a loop notice after 25 repeats, and stop its turn with an error only if it loops for another 25. A new user message starts over.",
  mcp_authenticate:
    "Let the agent ask the user to sign in to an MCP server, or save its API key, in the client's own dialog. The agent learns only whether the server connected, never the key.",
  no_project: "Start desktop sessions without choosing a project, each in its own persistent working directory.",
  sidebar_multi_select:
    "In the desktop and web app sidebar, select several sessions or tabs with shift-click and cmd/ctrl-click and act on them together: archive, delete, pin, mute, mark read, regenerate titles and close tabs.",
  second_thread_dock:
    "In the desktop app, drag sessions from the sidebar to work with several side by side: each keeps its live timeline, and clicking one moves the composer to it.",
} as const satisfies Record<string, string>
export type Key = keyof typeof registry

/** Flags the server reports to clients at `GET /api/experimental/flag`, so they can adapt their UI. */
export const ui: readonly Key[] = ["codemode", "full_codemode", "mcp_apps", "skill_lazy", "sidebar_multi_select", "no_project", "second_thread_dock"]

export const optInOnly: ReadonlySet<Key> = new Set(["model_speeds", "skill_lazy"])

/** Ligadas em qualquer versão. O plano do agente faz parte da tela da conversa. */
export const alwaysOn: ReadonlySet<Key> = new Set(["todo"])

/**
 * On in every build until the user turns them off. Each is read from the highest-priority document that sets that key,
 * so a project with its own `experimental` block doesn't undo what the user chose in Settings.
 */
export const defaultOn: ReadonlySet<Key> = new Set(["codemode", "full_codemode", "codemode_shell_timeout"])

/** Flags that stay off outside local and dev builds, whatever `QUATI_FLAGS` or config say. */
export const localOnly: ReadonlySet<Key> = new Set(["quati_api"])
