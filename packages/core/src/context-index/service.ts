export * as ContextIndex from "./service.js"

import { makeLocationNode } from "@quati/util/effect/app-node"
import { FSUtil } from "@quati/util/fs-util"
import { Global } from "@quati/util/global"
import { Hash } from "@quati/util/hash"
import { sql } from "drizzle-orm"
import { Cause, Context, Effect, Layer } from "effect"
import path from "node:path"
import { sqliteLayer } from "#sqlite"
import { restrictToOwner } from "../database/database.js"
import { EffectDrizzleSqlite } from "../database/drizzle.js"
import { Flag } from "../flag.js"
import { Location } from "../location.js"
import * as Store from "./store.js"

export type { AddInput, AddResult, Chunk, Hit, Pointer, SearchInput, Stats } from "./store.js"

export interface Interface {
  readonly add: (input: Store.AddInput) => Effect.Effect<Store.AddResult>
  readonly search: (input: Store.SearchInput) => Effect.Effect<ReadonlyArray<Store.Hit>>
  readonly stats: () => Effect.Effect<Store.Stats>
  readonly purge: (source?: string) => Effect.Effect<void>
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

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const global = yield* Global.Service
    const location = yield* Location.Service
    const fs = yield* FSUtil.Service
    const filename = file(global.data, location.directory)
    // Opened when the Location's service graph builds. A file it cannot open degrades to no index, never a failure.

    const opened: Opened = yield* Effect.gen(function* () {
      yield* fs.ensureDir(path.dirname(filename)).pipe(Effect.orDie)
      yield* Effect.promise(() => restrictToOwner(filename))
      const context = yield* Layer.build(sqliteLayer({ filename }))
      const db = yield* EffectDrizzleSqlite.makeWithDefaults().pipe(Effect.provide(context))
      yield* db.run(sql.raw("PRAGMA journal_mode = WAL")).pipe(Effect.orDie)
      yield* db.run(sql.raw("PRAGMA synchronous = NORMAL")).pipe(Effect.orDie)
      yield* db.run(sql.raw("PRAGMA busy_timeout = 5000")).pipe(Effect.orDie)
      const ensured = yield* Store.ensure(db)
      return ensured.status === "unsupported" ? { db, unavailable: ensured.reason } : { db }
    }).pipe(
      // The index is a cache: a file it cannot open degrades to no index, never to a failed request.
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.logWarning("context index unavailable", { file: filename, cause }).pipe(
              Effect.as({ unavailable: "the index file could not be opened" }),
            ),
      ),
    )

    const off = {
      add: { status: "refused", reason: "the context index is turned off" } as const,
      hits: [] as ReadonlyArray<Store.Hit>,
      stats: Empty,
    }
    const flag = yield* Flag.Service
    const on = flag.enabled("context_index")

    return Service.of({
      add: (input) =>
        Effect.gen(function* () {
          if (!(yield* on)) return off.add
          if (opened.db === undefined)
            return { status: "refused", reason: opened.unavailable ?? "unavailable" } as const
          return yield* Store.add(opened.db, input)
        }),
      search: (input) =>
        Effect.gen(function* () {
          if (!(yield* on) || input.query.trim() === "" || opened.db === undefined) return off.hits
          return yield* Store.search(opened.db, input)
        }),
      stats: () =>
        Effect.gen(function* () {
          if (!(yield* on) || opened.db === undefined) return off.stats
          return yield* Store.stats(opened.db)
        }),
      purge: (source) =>
        Effect.gen(function* () {
          if (opened.db === undefined) return
          yield* Store.purge(opened.db, source)
        }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Global.node, Location.node, Flag.node],
})
