export * as InstructionBuiltIns from "./builtins.js"

import { makeLocationNode } from "@quati/util/effect/app-node"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { Global } from "@quati/util/global"
import { Location } from "../location.js"
import { Instructions } from "./index.js"

/** A session's working directory as the model writes it, when one is set. */
export interface Cwd {
  /** A path on this server, or `machine:/path` for a paired machine. */
  readonly path: string
  /** The machine holding the directory, when it is not this server. */
  readonly machine?: string
}

export interface Interface {
  /** Loads the built-in instructions, with the session's working directory when it has one. */
  readonly load: (input?: { readonly cwd?: Cwd }) => Effect.Effect<Instructions.List>
}

export class Service extends Context.Service<Service, Interface>()("@quati/InstructionBuiltIns") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const global = yield* Global.Service
    const location = yield* Location.Service
    return Service.of({
      load: (input) =>
        Effect.succeed(
          Instructions.combine([
            Instructions.make({
              key: Instructions.Key.make("core/date"),
              codec: Schema.toCodecJson(Schema.String),
              read: DateTime.nowAsDate.pipe(Effect.map((date) => date.toDateString())),
              render: {
                initial: (date) => `Today's date: ${date}`,
                changed: (_previous, date) => `Today's date is now: ${date}`,
              },
            }),
            Instructions.make({
              key: Instructions.Key.make("core/evidence"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.succeed(EVIDENCE),
              render: {
                initial: (text) => text,
                changed: (_previous, text) => text,
              },
            }),
            Instructions.make({
              key: Instructions.Key.make("core/environment"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.sync(() =>
                environment(input?.cwd, {
                  directory: location.directory,
                  projectDirectory: location.project.directory,
                  git: location.vcs?.type === "git" ? "yes" : "no",
                  platform: process.platform,
                }),
              ),
              render: {
                initial: (environment) =>
                  ["Here is some useful information about the environment you are running in:", environment].join("\n"),
                changed: (_previous, environment) =>
                  ["The environment you are running in is now:", environment].join("\n"),
              },
            }),
            // Só o app desenha: no terminal, o bloco apareceria como JSON.
            Instructions.make({
              key: Instructions.Key.make("core/chart"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.sync(() => (process.env.QUATI_CLIENT === "desktop" ? chart : Instructions.removed)),
              render: {
                initial: (guide) => guide,
                changed: (_previous, guide) => guide,
                removed: () => "`chart` blocks are no longer drawn.",
              },
            }),
            Instructions.make({
              key: Instructions.Key.make("core/temp-dir"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.succeed(input?.cwd?.machine ? Instructions.removed : global.tmp),
              render: {
                initial: preferTemporary,
                changed: (_previous, path) => preferTemporary(path),
                removed: (path) =>
                  `The server temporary directory ${path} no longer applies while running on another machine.`,
              },
            }),
          ]),
        ),
    })
  }),
)

/**
 * The environment block. A cwd on a paired machine is a different computer, so this server's
 * workspace, repository and platform are left out rather than claimed for it.
 */
function environment(
  cwd: Cwd | undefined,
  local: {
    readonly directory: string
    readonly projectDirectory: string
    readonly git: string
    readonly platform: string
  },
) {
  if (!cwd || (cwd.machine === undefined && cwd.path === local.directory))
    return box([
      `  Working directory: ${local.directory}`,
      `  Workspace root folder: ${local.projectDirectory}`,
      `  Is directory a git repo: ${local.git}`,
      `  Platform: ${local.platform}`,
    ])
  if (cwd.machine)
    return box([
      `  Working directory: ${cwd.path}`,
      `  Machine: ${cwd.machine}`,
      `  Commands and relative paths run on ${cwd.machine}, not on this server.`,
    ])
  return box([`  Working directory: ${cwd.path}`, `  Platform: ${local.platform}`])
}

/** Stop condition for investigation loops; the same rule Claude Code and Codex-style prompts rely on. */
const EVIDENCE = [
  "Act when the evidence settles the question. Do not re-derive a fact already established in the conversation, re-check what you just confirmed, or chain repository search, context search, and web search for a single yes/no question: one search that settles it is enough, and a wider search must be able to change the answer.",
  "Stay within the scope the question names: a question about this project is settled by this project's files, not by inspecting the installed program or the web. When a check that covers the whole place that would hold the answer (a manifest, a config file, a grep of the whole workspace) finds nothing, the absence is the answer: report it instead of searching the same tree again in another way.",
].join("\n")

const chart = [
  "When a trend or comparison is easier to see than to read, you can draw it: write a fenced code block with the language `chart` and this JSON.",
  '{"kind": "bar" | "line", "title": "...", "unit": "...", "labels": ["..."], "series": [{"name": "...", "values": [1, 2]}]}',
  "Use only real numbers you have, and still say the takeaway in words.",
].join("\n")

const box = (lines: ReadonlyArray<string>) => ["<env>", ...lines, "</env>"].join("\n")

const preferTemporary = (path: string) =>
  `Prefer ${path} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`

export const node = makeLocationNode({ service: Service, layer, deps: [Global.node, Location.node] })
