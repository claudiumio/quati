import { describe, expect } from "bun:test"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { ContextIndexStore } from "@quati/core/context-index/store"
import { EffectDrizzleSqlite } from "@quati/core/database/drizzle"
import { Effect } from "effect"
import { testEffect } from "./lib/effect"

const it = testEffect(SqliteClient.layer({ filename: ":memory:", disableWAL: true }))

const db = EffectDrizzleSqlite.makeWithDefaults()

describe("ContextIndexStore", () => {
  it.effect("finds a chunk by any of its words, folding accents", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      yield* ContextIndexStore.add(database, {
        source: "skill:redacao-legislativa",
        kind: "content",
        chunks: [
          {
            title: "Numeração progressiva",
            body: "Use a numeração progressiva do Manual de Redação em seções normativas.",
          },
        ],
      })
      const hits = yield* ContextIndexStore.search(database, { query: "numeracao normativas" })
      expect(hits).toHaveLength(1)
      expect(hits[0]).toMatchObject({ source: "skill:redacao-legislativa", title: "Numeração progressiva" })
      expect(hits[0]?.snippet).toContain("numeração progressiva")
      expect(hits[0]?.snippet.length).toBeLessThan(400)
    }),
  )

  it.effect("returns a pointer for content whose home is elsewhere and counts only the projection", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      yield* ContextIndexStore.add(database, {
        source: "shell:build",
        kind: "pointer",
        path: "/logs/build.txt",
        chunks: [
          {
            title: "erro de compilação",
            body: "TypeError: cannot read properties of undefined",
            pointer: { path: "/logs/build.txt", startLine: 41, endLine: 58 },
          },
        ],
      })
      const hits = yield* ContextIndexStore.search(database, { query: "TypeError" })
      expect(hits[0]?.pointer).toEqual({ path: "/logs/build.txt", startLine: 41, endLine: 58 })
      // A 90 MB source costs the index its projection only, never its bytes. See `docs/adr/0002`.
      expect((yield* ContextIndexStore.stats(database)).bytes).toBeLessThan(100)
    }),
  )

  it.effect("refuses secrets, generated paths, oversized and binary sources", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const caps = { ...ContextIndexStore.DefaultCaps, maxFileBytes: 1024 }
      const refused = (source: string, body = "y", path?: string) =>
        ContextIndexStore.refused({ source, kind: "content", path, chunks: [{ title: "x", body }] }, caps)
      expect(refused("/repo/.env")).toBe("secret-shaped path")
      expect(refused("/repo/node_modules/pkg/index.js")).toBe("generated or vendored path")
      expect(refused("/repo/dist/app.js")).toBe("generated or vendored path")
      expect(refused("/repo/big.txt", "y".repeat(2048))).toBe("larger than the per-file cap")
      expect(refused("/repo/blob.bin", `a${String.fromCharCode(0)}b`)).toBe("binary content")
      expect(
        yield* ContextIndexStore.add(database, {
          source: "/repo/.env",
          kind: "content",
          chunks: [{ title: "x", body: "y" }],
        }),
      ).toEqual({
        status: "refused",
        reason: "secret-shaped path",
      })
      expect((yield* ContextIndexStore.stats(database)).sources).toBe(0)
    }),
  )

  it.effect("re-indexing a source replaces its chunks instead of accumulating", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const write = (body: string) =>
        ContextIndexStore.add(database, {
          source: "skill:unslop",
          kind: "content",
          chunks: [{ title: "marcas", body }],
        })
      yield* write("corte as marcas de texto gerado por inteligência artificial")
      yield* write("remova advérbios vazios e travessões decorativos")
      expect(yield* ContextIndexStore.search(database, { query: "inteligência" })).toHaveLength(0)
      expect(yield* ContextIndexStore.search(database, { query: "advérbios" })).toHaveLength(1)
      expect((yield* ContextIndexStore.stats(database)).chunks).toBe(1)
    }),
  )

  it.effect("evicts the least recently used source when the source budget is full", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const caps = { ...ContextIndexStore.DefaultCaps, maxSources: 2 }
      const write = (source: string, word: string) =>
        ContextIndexStore.add(
          database,
          { source, kind: "content", chunks: [{ title: source, body: `termo ${word}` }] },
          caps,
        )
      yield* write("a", "alfa")
      yield* write("b", "beta")
      expect(yield* ContextIndexStore.search(database, { query: "alfa" })).toHaveLength(1)
      expect(yield* write("c", "gama")).toMatchObject({ status: "added", evicted: ["b"] })
      expect(yield* ContextIndexStore.search(database, { query: "beta" })).toHaveLength(0)
      expect(yield* ContextIndexStore.search(database, { query: "alfa" })).toHaveLength(1)
      expect((yield* ContextIndexStore.stats(database)).sources).toBe(2)
    }),
  )

  it.effect("purges one source or everything", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const write = (source: string) =>
        ContextIndexStore.add(database, {
          source,
          kind: "content",
          chunks: [{ title: source, body: `conteúdo ${source}` }],
        })
      yield* write("um")
      yield* write("dois")
      yield* ContextIndexStore.purge(database, "um")
      expect(yield* ContextIndexStore.search(database, { query: "um" })).toHaveLength(0)
      yield* ContextIndexStore.purge(database)
      expect(yield* ContextIndexStore.stats(database)).toEqual({ sources: 0, chunks: 0, bytes: 0 })
    }),
  )
})
