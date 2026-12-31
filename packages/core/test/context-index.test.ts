import { describe, expect } from "bun:test"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { ContextIndexStore } from "@quati/core/context-index/store"
import { EffectDrizzleSqlite } from "@quati/core/database/drizzle"
import { sql } from "drizzle-orm"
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

  it.effect("returns large stored text as a byte-bounded window around the match", () =>
    Effect.sync(() => {
      const body = "a".repeat(10_000) + " needletoken " + "b".repeat(10_000)
      const excerpt = ContextIndexStore.excerpt(body, "needletoken")
      expect(Buffer.byteLength(excerpt)).toBeLessThanOrEqual(ContextIndexStore.MaxHitContentBytes)
      expect(excerpt).toContain("needletoken")
      expect(excerpt).toStartWith("…")
      expect(excerpt).toEndWith("…")
      expect(ContextIndexStore.excerpt("short text", "short")).toBe("short text")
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

  it.effect("rebuilds an older schema version and leaves a newer one alone", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const write = (source: string, body: string) =>
        ContextIndexStore.add(database, { source, kind: "content", chunks: [{ title: source, body }] })
      yield* write("old", "conteúdo antigo")
      yield* database.run(sql`UPDATE context_index_meta SET value = '0' WHERE key = 'version'`).pipe(Effect.orDie)
      expect(yield* ContextIndexStore.ensure(database)).toEqual({ status: "ready" })
      expect(yield* ContextIndexStore.stats(database)).toEqual({ sources: 0, chunks: 0, bytes: 0 })
      expect(yield* ContextIndexStore.search(database, { query: "antigo" })).toHaveLength(0)
      yield* write("new", "conteúdo novo")
      yield* database.run(sql`UPDATE context_index_meta SET value = '999' WHERE key = 'version'`).pipe(Effect.orDie)
      expect(yield* ContextIndexStore.ensure(database)).toEqual({ status: "ready" })
      expect(yield* ContextIndexStore.stats(database)).toMatchObject({ sources: 1, chunks: 1 })
      expect(yield* ContextIndexStore.search(database, { query: "novo" })).toHaveLength(1)
    }),
  )

  it.effect("reports a platform without FTS5 as unsupported", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* database.run(sql.raw("CREATE TABLE temp.context_index_probe (blocked TEXT)")).pipe(Effect.orDie)
      expect(yield* ContextIndexStore.ensure(database)).toEqual({
        status: "unsupported",
        reason: "this SQLite cannot build a full-text index",
      })
    }),
  )

  it.effect("expires an unused source on open or on the next write without leaving chunks behind", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const write = (source: string, body: string, caps = ContextIndexStore.DefaultCaps) =>
        ContextIndexStore.add(database, { source, kind: "content", chunks: [{ title: source, body }] }, caps)
      yield* write("abandoned", "conteúdo abandonado")
      yield* database
        .run(sql`UPDATE context_index_source SET last_hit_at = 1 WHERE id = 'abandoned'`)
        .pipe(Effect.orDie)
      yield* ContextIndexStore.ensure(database)
      expect(yield* ContextIndexStore.stats(database)).toEqual({ sources: 0, chunks: 0, bytes: 0 })
      expect(yield* ContextIndexStore.search(database, { query: "abandonado" })).toHaveLength(0)

      const expiring = { ...ContextIndexStore.DefaultCaps, ttlMs: 0 }
      yield* write("a", "termo alfa", expiring)
      yield* write("b", "termo beta", expiring)
      expect(yield* ContextIndexStore.stats(database)).toEqual({ sources: 1, chunks: 1, bytes: 10 })
      expect(yield* ContextIndexStore.search(database, { query: "alfa" })).toHaveLength(0)
      expect(yield* ContextIndexStore.search(database, { query: "beta" })).toHaveLength(1)
    }),
  )

  it.effect("admits at the byte budget boundary and refuses a source larger than the total budget", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const caps = { ...ContextIndexStore.DefaultCaps, maxBytes: 10, maxFileBytes: 100 }
      const write = (source: string, body: string) =>
        ContextIndexStore.add(database, { source, kind: "content", chunks: [{ title: source, body }] }, caps)
      expect(yield* write("a", "alfa")).toMatchObject({ status: "added", evicted: [] })
      expect(yield* write("b", "beta12")).toMatchObject({ status: "added", evicted: [] })
      expect((yield* ContextIndexStore.stats(database)).bytes).toBe(10)
      expect(yield* write("c", "c")).toMatchObject({ status: "added", evicted: ["a"] })
      expect((yield* ContextIndexStore.stats(database)).bytes).toBe(7)
      expect(yield* write("huge", "x".repeat(11))).toEqual({
        status: "refused",
        reason: "larger than the total index budget",
      })
      expect(yield* ContextIndexStore.stats(database)).toEqual({ sources: 2, chunks: 2, bytes: 7 })
      expect(yield* ContextIndexStore.search(database, { query: "beta12" })).toHaveLength(1)
    }),
  )

  it.effect("re-indexing a source at the cap does not evict another source", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const caps = { ...ContextIndexStore.DefaultCaps, maxBytes: 10, maxFileBytes: 100, maxSources: 2 }
      const write = (source: string, body: string) =>
        ContextIndexStore.add(database, { source, kind: "content", chunks: [{ title: source, body }] }, caps)
      yield* write("a", "alfa")
      yield* write("b", "beta12")
      expect(yield* write("a", "gama")).toMatchObject({ status: "added", evicted: [] })
      expect(yield* ContextIndexStore.stats(database)).toEqual({ sources: 2, chunks: 2, bytes: 10 })
      expect(yield* ContextIndexStore.search(database, { query: "alfa" })).toHaveLength(0)
      expect(yield* ContextIndexStore.search(database, { query: "gama" })).toHaveLength(1)
      expect(yield* ContextIndexStore.search(database, { query: "beta12" })).toHaveLength(1)
    }),
  )

  it.effect("drops duplicate chunks inside one batch and counts their bytes once", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      expect(
        yield* ContextIndexStore.add(database, {
          source: "duplicado",
          kind: "content",
          chunks: [
            { title: "primeiro", body: "texto repetido" },
            { title: "segundo", body: "texto repetido" },
          ],
        }),
      ).toEqual({ status: "added", chunks: 1, evicted: [] })
      expect(yield* ContextIndexStore.stats(database)).toEqual({
        sources: 1,
        chunks: 1,
        bytes: Buffer.byteLength("texto repetido"),
      })
      expect(yield* ContextIndexStore.search(database, { query: "repetido" })).toHaveLength(1)
    }),
  )

  it.effect("filters hits by source and bounds the limit", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const write = (source: string, body: string) =>
        ContextIndexStore.add(database, { source, kind: "content", chunks: [{ title: source, body }] })
      yield* write("a", "termo alfa")
      yield* write("b", "termo beta")
      yield* write("c", "termo gama")
      expect(yield* ContextIndexStore.search(database, { query: "termo", source: "b" })).toMatchObject([
        { source: "b", title: "b" },
      ])
      expect(yield* ContextIndexStore.search(database, { query: "termo", limit: 2 })).toHaveLength(2)
      expect(yield* ContextIndexStore.search(database, { query: "termo", limit: 0 })).toEqual([])
      expect(yield* ContextIndexStore.search(database, { query: "termo", limit: -1 })).toEqual([])
      expect(yield* ContextIndexStore.search(database, { query: "termo", limit: 100 })).toHaveLength(3)
    }),
  )

  it.effect("centers the snippet on an accent-folded match beyond the first window", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      yield* ContextIndexStore.add(database, {
        source: "acentos",
        kind: "content",
        chunks: [
          {
            title: "longo",
            body: `${"x".repeat(200)} informação importante ${"y".repeat(200)}`,
          },
        ],
      })
      const [hit] = yield* ContextIndexStore.search(database, { query: "informacao" })
      expect(hit?.snippet).toContain("informação importante")
      expect(hit?.snippet.startsWith("…")).toBe(true)
      expect(hit?.snippet.endsWith("…")).toBe(true)
    }),
  )

  it.effect("refuses key material, lockfiles and media by content", () =>
    Effect.gen(function* () {
      const database = yield* db
      yield* ContextIndexStore.ensure(database)
      const refused = (source: string, body = "y", path?: string, maxFileBytes = 1024) =>
        ContextIndexStore.refused(
          { source, kind: "content", path, chunks: [{ title: "x", body }] },
          { ...ContextIndexStore.DefaultCaps, maxFileBytes },
        )
      expect(refused("/repo/tls/server.key")).toBe("secret-shaped path")
      expect(refused("/repo/tls/cert.pem")).toBe("secret-shaped path")
      expect(refused("/repo/bundle.p12")).toBe("secret-shaped path")
      expect(refused("/repo/.ssh/authorized_keys")).toBe("secret-shaped path")
      expect(refused("/repo/package-lock.json")).toBe("generated or vendored path")
      expect(refused("/repo/bun.lock")).toBe("generated or vendored path")
      expect(refused("/repo/Cargo.lock")).toBe("generated or vendored path")
      expect(refused("/repo/image.png", "\x89PNG\r\n\x1a\n" + "y".repeat(20))).toBe("binary content")
      expect(refused("/repo/acentos.txt", "éé", undefined, 3)).toBe("larger than the per-file cap")
    }),
  )
})
