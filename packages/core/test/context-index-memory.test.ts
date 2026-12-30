import { afterAll, describe, expect } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { DateTime, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { ContextIndex } from "@quati/core/context-index/service"
import { ContextIndexMemory } from "@quati/core/context-index/memory"
import { Flag } from "@quati/core/flag"
import { Location } from "@quati/core/location"
import { AbsolutePath } from "@quati/core/schema"
import { Session } from "@quati/core/session"
import { SessionMessage } from "@quati/core/session/message"
import { Global } from "@quati/util/global"
import { LayerNode } from "@quati/util/effect/layer-node"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

const data = mkdtempSync(path.join(os.tmpdir(), "quati-context-index-memory-"))
afterAll(() => rmSync(data, { recursive: true, force: true }))

const project = location({ directory: AbsolutePath.make("/project-memory-indexed") })
const indexed = testEffect(
  AppNodeBuilder.build(LayerNode.group([ContextIndex.node]), [
    Global.node.replace(
      Layer.succeed(Global.Service, Global.Service.of(Global.make({ data, config: data, tmp: data }))),
    ),
    Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(project))),
    Flag.node.replace(Flag.testLayer([], { overrides: "context_index" })),
  ]) as unknown as Layer.Layer<unknown, never>,
)

let contextIndexOn = true
// The same index, with a flag that can be turned off after it was written to.
const toggle = testEffect(
  AppNodeBuilder.build(LayerNode.group([ContextIndex.node]), [
    Global.node.replace(
      Layer.succeed(Global.Service, Global.Service.of(Global.make({ data, config: data, tmp: data }))),
    ),
    Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(project))),
    Flag.node.replace(
      Layer.mock(Flag.Service, {
        current: () => Flag.resolve({ entries: [], channel: "local" }),
        enabled: () => Effect.sync(() => contextIndexOn),
      }),
    ),
  ]) as unknown as Layer.Layer<unknown, never>,
)

const sessionID = Session.ID.make("ses_memory_test")
const message = (text: string) =>
  SessionMessage.User.make({
    id: SessionMessage.ID.create(),
    type: "user",
    text,
    time: { created: DateTime.makeUnsafe(0) },
  })

describe("ContextIndexMemory", () => {
  indexed.effect("captures discarded messages as searchable content and can purge them by session prefix", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const first = message("The walrus_migration flag must stay off.")
      const second = message("Keep the octopus_token secret out of logs.")
      const captured = yield* ContextIndexMemory.capture({ index, sessionID, messages: [first, second] })
      expect(captured).toEqual({ status: "indexed", messages: 2 })

      const hits = yield* index.search({ query: "walrus_migration" })
      expect(hits).toHaveLength(1)
      expect(hits[0]).toMatchObject({
        source: ContextIndexMemory.source(sessionID, first.id),
        title: "User",
      })
      expect(hits[0]?.snippet).toContain("walrus_migration")
      expect(hits[0]?.content).toBeUndefined()
      expect(hits[0]?.pointer).toBeUndefined()

      const otherSession = Session.ID.make("ses_memory_other")
      const other = message("The walrus_migration note belongs elsewhere.")
      yield* ContextIndexMemory.capture({ index, sessionID: otherSession, messages: [other] })
      expect((yield* index.search({ query: "walrus_migration" })).map((hit) => hit.source).sort()).toEqual(
        [ContextIndexMemory.source(sessionID, first.id), ContextIndexMemory.source(otherSession, other.id)].sort(),
      )

      yield* index.purgePrefix(ContextIndexMemory.prefix(sessionID))
      expect((yield* index.search({ query: "walrus_migration" })).map((hit) => hit.source)).toEqual([
        ContextIndexMemory.source(otherSession, other.id),
      ])
      expect(yield* index.search({ query: "octopus_token" })).toEqual([])

      yield* index.purgePrefix(ContextIndexMemory.prefix(otherSession))
      expect(yield* index.search({ query: "walrus_migration" })).toEqual([])
    }),
  )

  indexed.effect("skips empty messages and keeps earlier compaction summaries", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const id = Session.ID.make("ses_memory_summary")
      const compaction = SessionMessage.CompactionCompleted.make({
        id: SessionMessage.ID.create(),
        type: "compaction",
        status: "completed",
        reason: "auto",
        summary: "## Objective\n- Keep pelican_state stable",
        time: { created: DateTime.makeUnsafe(0) },
      })
      const blank = SessionMessage.CompactionCompleted.make({
        id: SessionMessage.ID.create(),
        type: "compaction",
        status: "completed",
        reason: "auto",
        summary: "   ",
        time: { created: DateTime.makeUnsafe(0) },
      })
      const captured = yield* ContextIndexMemory.capture({ index, sessionID: id, messages: [compaction, blank] })
      expect(captured).toEqual({ status: "indexed", messages: 1 })
      const hits = yield* index.search({ query: "pelican_state" })
      expect(hits).toHaveLength(1)
      expect(hits[0]).toMatchObject({
        source: ContextIndexMemory.source(id, compaction.id),
        title: "Compaction summary",
      })
      expect(hits[0]?.snippet).toContain("pelican_state")
      expect(hits[0]?.content).toBeUndefined()
      expect(ContextIndexMemory.text(compaction)).toBe(
        "[Previous compaction summary]:\n## Objective\n- Keep pelican_state stable",
      )
    }),
  )

  toggle.effect("keeps deleting indexed memory after the flag is turned off", () =>
    Effect.gen(function* () {
      contextIndexOn = true
      const index = yield* ContextIndex.Service
      const id = Session.ID.make("ses_memory_off_purge")
      const note = message("The pus_fence_token must not survive deletion.")
      yield* ContextIndexMemory.capture({ index, sessionID: id, messages: [note] })
      expect(yield* index.search({ query: "pus_fence_token" })).toHaveLength(1)

      contextIndexOn = false
      yield* index.purgePrefix(ContextIndexMemory.prefix(id))
      contextIndexOn = true
      expect(yield* index.search({ query: "pus_fence_token" })).toEqual([])
    }),
  )
})
