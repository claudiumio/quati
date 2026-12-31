export * as ContextIndex from "./service.js"

import { makeLocationNode } from "@quati/util/effect/app-node"
import { FSUtil } from "@quati/util/fs-util"
import { Global } from "@quati/util/global"
import { Hash } from "@quati/util/hash"
import { sql } from "drizzle-orm"
import { Cause, Context, Effect, Layer, Option, Scope } from "effect"
import path from "node:path"
import { sqliteLayer } from "#sqlite"
import { restrictToOwner } from "../database/database.js"
import { EffectDrizzleSqlite } from "../database/drizzle.js"
import { Flag } from "../flag.js"
import { Location } from "../location.js"
import * as Store from "./store.js"

export type { AddInput, AddResult, Chunk, Pointer, SearchInput, Stats } from "./store.js"

/** A search hit after the service checked whether its backing file still matches what was indexed. */
export type Hit = {
  readonly source: string
  readonly title: string
  readonly snippet: string
  readonly score: number
  readonly pointer?: Store.Pointer
  /** Exact stored text for a content hit, such as a skill section. */
  readonly content?: string
  /** Version or identity captured with the source, so callers can check a hit against the current source. */
  readonly stamp?: string
  /** The backing file changed or disappeared after indexing; its snippet and range can no longer be trusted. */
  readonly stale?: true
}

export interface Interface {
  readonly add: (input: Store.AddInput) => Effect.Effect<Store.AddResult>
  readonly search: (input: Store.SearchInput) => Effect.Effect<ReadonlyArray<Hit>>
  readonly stats: () => Effect.Effect<Store.Stats>
  readonly purge: (source?: string) => Effect.Effect<void>
  /** Removes every source whose ID begins with `prefix`. */
  readonly purgePrefix: (prefix: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@quati/ContextIndex") {}

const Empty: Store.Stats = { sources: 0, chunks: 0, bytes: 0 }

/** One index file per Location, in the app data directory, never in the session database or the working tree. */
export const file = (data: string, directory: string) =>
  path.join(data, "context-index", `${Hash.fast(directory)}.sqlite`)

type Opened = {
  readonly db?: Effect.Success<ReturnType<typeof EffectDrizzleSqlite.makeWithDefaults>>
  readonly unavailable?: string
}

/** ADR 0002: a pointer hit whose backing file changed or disappeared reports stale instead of old text. */
const check = Effect.fnUntraced(function* (fs: FSUtil.Interface, hit: Store.Hit) {
  const { file, ...rest } = hit
  if (file === undefined || hit.pointer === undefined) return rest
  const info = yield* fs.stat(hit.pointer.path).pipe(Effect.orElseSucceed(() => undefined))
  const mtime = info === undefined ? undefined : Option.getOrUndefined(info.mtime)?.getTime()
  if (info === undefined || info.type !== "File" || Number(info.size) !== file.size || mtime !== file.mtimeMs) {
    return { ...rest, snippet: "Stale: the backing file changed or was removed.", stale: true as const }
  }
  return rest
})

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const global = yield* Global.Service
    const location = yield* Location.Service
    const fs = yield* FSUtil.Service
    const filename = file(global.data, location.directory)
    // Opened on the first enabled call, or by a purge of an existing file, so the flag being off leaves no file
    // behind. A file it cannot open degrades to no index, never a failure.
    const scope = yield* Effect.scope
    const opened = yield* Effect.cached(
      Effect.gen(function* () {
        yield* fs.ensureDir(path.dirname(filename)).pipe(Effect.orDie)
        yield* Effect.promise(() => restrictToOwner(filename))
        const context = yield* Layer.build(sqliteLayer({ filename }))
        const db = yield* EffectDrizzleSqlite.makeWithDefaults().pipe(Effect.provide(context))
        yield* db.run(sql.raw("PRAGMA journal_mode = WAL")).pipe(Effect.orDie)
        yield* db.run(sql.raw("PRAGMA synchronous = NORMAL")).pipe(Effect.orDie)
        yield* db.run(sql.raw("PRAGMA busy_timeout = 5000")).pipe(Effect.orDie)
        const ensured = yield* Store.ensure(db)
        if (ensured.status === "unsupported") return { db: undefined, unavailable: ensured.reason } satisfies Opened
        return { db, unavailable: undefined } satisfies Opened
      }).pipe(
        // The index is a cache: a file it cannot open degrades to no index, never to a failed request.
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.logWarning("context index unavailable", { file: filename, cause }).pipe(
                Effect.as({ db: undefined, unavailable: "the index file could not be opened" } satisfies Opened),
              ),
        ),
        Effect.provideService(Scope.Scope, scope),
      ),
    )

    const off = {
      add: { status: "refused", reason: "the context index is turned off" } as const,
      hits: [] as ReadonlyArray<Hit>,
      stats: Empty,
    }
    const flag = yield* Flag.Service
    const on = flag.enabled("context_index")
    // Deletion still reaches an index written before the flag was turned off; it never creates the file.
    const existing = Effect.gen(function* () {
      const info = yield* fs.stat(filename).pipe(Effect.orElseSucceed(() => undefined))
      if (info === undefined) return undefined
      const index = yield* opened
      return index.db
    })

    return Service.of({
      add: (input) =>
        Effect.gen(function* () {
          if (!(yield* on)) return off.add
          const index = yield* opened
          if (index.db === undefined) return { status: "refused", reason: index.unavailable ?? "unavailable" } as const
          return yield* Store.add(index.db, input)
        }),
      search: (input) =>
        Effect.gen(function* () {
          if (!(yield* on) || input.query.trim() === "") return off.hits
          const index = yield* opened
          if (index.db === undefined) return off.hits
          const hits = yield* Store.search(index.db, input)
          return yield* Effect.forEach(hits, (hit) => check(fs, hit))
        }),
      stats: () =>
        Effect.gen(function* () {
          if (!(yield* on)) return off.stats
          const index = yield* opened
          if (index.db === undefined) return off.stats
          return yield* Store.stats(index.db)
        }),
      purge: (source) =>
        Effect.gen(function* () {
          const database = yield* existing
          if (database === undefined) return
          yield* Store.purge(database, source)
        }),
      purgePrefix: (prefix) =>
        Effect.gen(function* () {
          const database = yield* existing
          if (database === undefined) return
          yield* Store.purgePrefix(database, prefix)
        }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Global.node, Location.node, Flag.node],
})
