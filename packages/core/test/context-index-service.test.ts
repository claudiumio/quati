import { afterAll, describe, expect } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ContextIndex } from "@quati/core/context-index/service"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Flag } from "@quati/core/flag"
import { Location } from "@quati/core/location"
import { AbsolutePath } from "@quati/core/schema"
import { Global } from "@quati/util/global"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Effect, Layer } from "effect"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

const data = mkdtempSync(path.join(os.tmpdir(), "quati-context-index-"))
afterAll(() => rmSync(data, { recursive: true, force: true }))

const project = location({ directory: AbsolutePath.make("/project-indexed") })

const harness = (overrides: string, where = project) =>
  testEffect(
    AppNodeBuilder.build(LayerNode.group([ContextIndex.node]), [
      Global.node.replace(
        Layer.succeed(Global.Service, Global.Service.of(Global.make({ data, config: data, tmp: data }))),
      ),
      Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(where))),
      Flag.node.replace(Flag.testLayer([], { overrides })),
    ]) as unknown as Layer.Layer<unknown, never>,
  )

const on = harness("context_index")
const offProject = location({ directory: AbsolutePath.make("/project-index-off") })
const off = harness("-context_index", offProject)
const brokenProject = location({ directory: AbsolutePath.make("/project-index-broken") })
mkdirSync(ContextIndex.file(data, brokenProject.directory), { recursive: true })
const broken = harness("context_index", brokenProject)

describe("ContextIndex service", () => {
  on.effect("stores and finds in its own file under the app data directory", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const added = yield* index.add({
        source: "shell:build",
        kind: "pointer",
        path: "/logs/build.txt",
        chunks: [
          {
            title: "falha de compilação",
            body: "Cannot find module './missing'",
            pointer: { path: "/logs/build.txt", startLine: 41, endLine: 58 },
          },
        ],
      })
      expect(added).toMatchObject({ status: "added", chunks: 1 })
      const hits = yield* index.search({ query: "missing" })
      expect(hits[0]?.pointer).toEqual({ path: "/logs/build.txt", startLine: 41, endLine: 58 })
      const file = ContextIndex.file(data, project.directory)
      expect(existsSync(file)).toBe(true)
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(file.startsWith(path.join(data, "context-index"))).toBe(true)
      expect(yield* index.stats()).toMatchObject({ sources: 1, chunks: 1 })
      yield* index.purge("shell:build")
      expect(yield* index.stats()).toEqual({ sources: 0, chunks: 0, bytes: 0 })
    }),
  )

  off.effect("does nothing while the flag is off", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      expect(
        yield* index.add({ source: "shell:a", kind: "content", chunks: [{ title: "x", body: "palavra" }] }),
      ).toEqual({
        status: "refused",
        reason: "the context index is turned off",
      })
      expect(yield* index.search({ query: "palavra" })).toEqual([])
      expect(yield* index.stats()).toEqual({ sources: 0, chunks: 0, bytes: 0 })
      yield* index.purge()
      expect(existsSync(ContextIndex.file(data, offProject.directory))).toBe(false)
    }),
  )

  broken.effect("degrades to no index when its file cannot be opened", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      expect(
        yield* index.add({ source: "shell:a", kind: "content", chunks: [{ title: "x", body: "palavra" }] }),
      ).toEqual({
        status: "refused",
        reason: "the index file could not be opened",
      })
      expect(yield* index.search({ query: "palavra" })).toEqual([])
      expect(yield* index.stats()).toEqual({ sources: 0, chunks: 0, bytes: 0 })
      yield* index.purge()
    }),
  )
})
