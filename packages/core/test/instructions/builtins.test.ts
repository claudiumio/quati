import { describe, expect } from "bun:test"
import os from "os"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Location } from "@quati/core/location"
import { FSUtil } from "@quati/util/fs-util"
import { Global } from "@quati/util/global"
import { AbsolutePath } from "@quati/core/schema"
import { InstructionBuiltIns } from "@quati/core/instructions/builtins"
import { location } from "../fixture/location"
import { testEffect } from "../lib/effect"
import { readInitial, readUpdate } from "../lib/instructions"

const directory = AbsolutePath.make(FSUtil.resolve("/repo/packages/core"))
const projectDirectory = AbsolutePath.make(FSUtil.resolve("/repo"))
const timestamp = Date.parse("2026-06-03T12:00:00.000Z")
const temporary = os.tmpdir()
const localDate = (time: number) => new Date(time).toDateString()
const locationLayer = Layer.succeed(
  Location.Service,
  Location.Service.of(
    location(
      { directory },
      { projectDirectory, vcs: { type: "git", store: AbsolutePath.make(FSUtil.resolve("/repo/.git")) } },
    ),
  ),
)
const it = testEffect(
  AppNodeBuilder.build(InstructionBuiltIns.node, [
    Location.node.replace(locationLayer),
    Global.node.replace(Global.layerWith({ config: temporary, tmp: temporary })),
  ]),
)

describe("InstructionBuiltIns", () => {
  it.effect("explains chart blocks only when the desktop app started the server", () =>
    Effect.gen(function* () {
      const context = yield* InstructionBuiltIns.Service
      const before = process.env.QUATI_CLIENT
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (before === undefined) delete process.env.QUATI_CLIENT
          else process.env.QUATI_CLIENT = before
        }),
      )
      delete process.env.QUATI_CLIENT
      expect((yield* readInitial(yield* context.load())).text).not.toContain("`chart`")
      process.env.QUATI_CLIENT = "desktop"
      expect((yield* readInitial(yield* context.load())).text).toContain("`chart`")
    }),
  )

  it.effect("loads location-scoped environment and host-local date instructions", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(timestamp)
      const context = yield* InstructionBuiltIns.Service
      const initialized = yield* readInitial(yield* context.load())

      expect(initialized.text).toBe(
        [
          `Today's date: ${localDate(timestamp)}`,
          "",
          "Act when the evidence settles the question. Do not re-derive a fact already established in the conversation, re-check what you just confirmed, or chain repository search, context search, and web search for a single yes/no question: one search that settles it is enough, and a wider search must be able to change the answer.",
          "Stay within the scope the question names: a question about this project is settled by this project's files, not by inspecting the installed program or the web. When a check that covers the whole place that would hold the answer (a manifest, a config file, a grep of the whole workspace) finds nothing, the absence is the answer: report it instead of searching the same tree again in another way.",
          "",
          "Here is some useful information about the environment you are running in:",
          "<env>",
          `  Working directory: ${directory}`,
          `  Workspace root folder: ${projectDirectory}`,
          "  Is directory a git repo: yes",
          `  Platform: ${process.platform}`,
          "</env>",
          "",
          `Prefer ${temporary} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`,
        ].join("\n"),
      )
    }),
  )

  it.effect("omits and removes the server temporary directory when running on a paired machine", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(timestamp)
      const context = yield* InstructionBuiltIns.Service

      const remote = yield* readInitial(yield* context.load({ cwd: { path: "gpu:/work/app", machine: "gpu" } }))
      expect(remote.values["core/temp-dir"]).toBeUndefined()
      expect(remote.text).not.toContain(temporary)

      const local = yield* readInitial(yield* context.load())
      expect(local.values["core/temp-dir"]).toBe(temporary)

      const movedToRemote = yield* readUpdate(
        yield* context.load({ cwd: { path: "gpu:/work/app", machine: "gpu" } }),
        local,
      )
      expect(movedToRemote.values["core/temp-dir"]).toBeUndefined()
      expect(movedToRemote.text).toContain(
        `The server temporary directory ${temporary} no longer applies while running on another machine.`,
      )

      const movedBack = yield* readUpdate(yield* context.load(), movedToRemote)
      expect(movedBack.values["core/temp-dir"]).toBe(temporary)
      expect(movedBack.text).toContain(
        `Prefer ${temporary} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`,
      )
    }),
  )

  it.effect("updates the date without repeating unchanged environment instructions", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(timestamp)
      const context = yield* InstructionBuiltIns.Service
      const initialized = yield* readInitial(yield* context.load())

      yield* TestClock.setTime(timestamp + 24 * 60 * 60 * 1000)
      const refreshed = yield* readUpdate(yield* context.load(), initialized)

      expect(refreshed.text).toBe(`Today's date is now: ${localDate(timestamp + 24 * 60 * 60 * 1000)}`)
    }),
  )

  it.effect("does not update again within the same local calendar day", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(timestamp)
      const context = yield* InstructionBuiltIns.Service
      const initialized = yield* readInitial(yield* context.load())

      yield* TestClock.setTime(timestamp + 60 * 60 * 1000)
      expect((yield* readUpdate(yield* context.load(), initialized)).changed).toBe(false)
    }),
  )
})
