export * as WorktreeCleanup from "./cleanup.js"

import { and, eq, inArray, isNotNull } from "drizzle-orm"
import { Clock, Context, Duration, Effect, Layer, Schedule, Schema, Semaphore } from "effect"
import { FSUtil } from "@quati/util/fs-util"
import { makeGlobalNode } from "@quati/util/effect/app-node"
import { AutomationTable } from "../automation/sql.js"
import { Database } from "../database/database.js"
import { EnvironmentHost } from "../environment/host.js"
import { KV } from "../kv.js"
import type { Location } from "../location.js"
import { LocationServiceMap } from "../location-service-map.js"
import type { Project } from "../project.js"
import { Pty } from "../pty.js"
import type { AbsolutePath } from "../schema.js"
import { SessionTable } from "../session/sql.js"
import { Worktree } from "../worktree.js"
import { WorktreeTable } from "./sql.js"

/** Machine-wide and kept out of config files, so a repository can't turn on deleting folders. */
const KEY = "worktree.cleanup"
const DEFAULTS: Worktree.CleanupSettings = { inactiveDays: null, onSessionDelete: false }
const START_DELAY = Duration.minutes(5)
const INTERVAL = Duration.hours(1)

const isSettings = Schema.is(Worktree.CleanupSettings)

export interface Interface {
  readonly settings: Effect.Effect<Worktree.CleanupSettings>
  readonly update: (settings: Worktree.CleanupSettings) => Effect.Effect<Worktree.CleanupSettings>
  /** Removes the worktree a deleted session worked in, unless another session, an automation (paused ones too) or a terminal still uses it. */
  readonly sessionDeleted: (session: {
    readonly projectID: Project.ID
    readonly location: Location.Ref
  }) => Effect.Effect<void>
  /** Removes worktrees whose sessions have all been inactive for the configured number of days. */
  readonly sweep: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@quati/WorktreeCleanup") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const fs = yield* FSUtil.Service
    const host = yield* EnvironmentHost.Service
    const kv = yield* KV.Service
    const locations = yield* LocationServiceMap.Service
    const worktrees = yield* Worktree.Service
    const lock = Semaphore.makeUnsafe(1)

    const settings = kv.get(KEY).pipe(Effect.map((value) => (isSettings(value) ? value : DEFAULTS)))

    // Sessions and automations keep the path they were given, which can reach a worktree through a symlink.
    const resolved = Effect.fnUntraced(function* <A extends { readonly directory: string }>(rows: readonly A[]) {
      const paths = new Map(
        yield* Effect.forEach(
          new Set(rows.map((row) => row.directory).filter(Boolean)),
          (directory) => fs.resolve(directory).pipe(Effect.map((real) => [directory, real] as const)),
          { concurrency: 16 },
        ),
      )
      return rows.flatMap((row) => {
        const directory = paths.get(row.directory)
        return directory ? [{ ...row, directory }] : []
      })
    })

    /** Loaded local Locations. `ref` is the key as loaded; `directory` is its real path. */
    const loaded = locations.keys.pipe(
      Effect.flatMap((keys) =>
        resolved(
          [...keys].filter((ref) => !ref.workspaceID).map((ref) => ({ ref, directory: ref.directory as string })),
        ),
      ),
    )

    /** Where running terminals are: the folder they opened in, and the Location that ends them when it closes. */
    const terminals = Effect.gen(function* () {
      const refs = (yield* locations.keys).filter((ref) => !ref.workspaceID)
      const found = yield* Effect.forEach(refs, (ref) =>
        locations.cachedContexts(ref).pipe(
          Effect.flatMap(Effect.forEach((context) => Context.get(context, Pty.Service).list())),
          Effect.map((lists) =>
            lists
              .flat()
              .filter((terminal) => terminal.status === "running")
              .flatMap((terminal) => [{ directory: terminal.cwd }, { directory: ref.directory as string }]),
          ),
          Effect.scoped,
        ),
      )
      return yield* resolved(found.flat())
    })

    /** What uses worktrees right now. */
    const usage = Effect.fnUntraced(function* () {
      return {
        sessions: yield* resolved(
          yield* db
            .select({
              directory: SessionTable.directory,
              updated: SessionTable.time_updated,
              viewed: SessionTable.time_viewed,
              idle: SessionTable.time_idle,
              claimed: SessionTable.time_suspended,
            })
            .from(SessionTable)
            .all()
            .pipe(Effect.orDie),
        ),
        automations: yield* resolved(
          yield* db
            .select({ directory: AutomationTable.directory })
            .from(AutomationTable)
            // Paused ones keep their folder for when they resume.
            .where(inArray(AutomationTable.status, ["active", "paused"]))
            .all()
            .pipe(Effect.orDie),
        ),
        terminals: yield* terminals,
      }
    })

    const reclaim = (projectID: Project.ID, directory: AbsolutePath) =>
      worktrees.reclaim({ projectID, directory }).pipe(
        Effect.tap((removed) =>
          removed ? Effect.logInfo("worktree reclaimed", { projectID, directory }) : Effect.void,
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("worktree cleanup failed", { projectID, directory, cause }).pipe(Effect.as(false)),
        ),
      )

    const sessionDeleted = Effect.fn("WorktreeCleanup.sessionDeleted")(
      function* (session: { readonly projectID: Project.ID; readonly location: Location.Ref }) {
        if (!host.available || session.location.workspaceID) return
        const directory = yield* fs.resolve(session.location.directory)
        const rows = yield* db
          .select({ directory: WorktreeTable.directory })
          .from(WorktreeTable)
          .where(
            and(
              eq(WorktreeTable.project_id, session.projectID),
              isNotNull(WorktreeTable.strategy),
              eq(WorktreeTable.managed, true),
            ),
          )
          .all()
          .pipe(Effect.orDie)
        const worktree = rows.find((row) => FSUtil.contains(row.directory, directory))
        if (!worktree) return
        const used = yield* usage()
        if (
          [...used.sessions, ...used.automations, ...used.terminals].some((row) =>
            FSUtil.contains(worktree.directory, row.directory),
          )
        )
          return
        // Read before removal, since a symlink to a removed folder no longer resolves.
        const inside = (yield* loaded).filter((item) => FSUtil.contains(worktree.directory, item.directory))
        if (!(yield* reclaim(session.projectID, worktree.directory))) return
        yield* Effect.forEach(inside, (item) => locations.invalidate(item.ref), { discard: true })
      },
      (effect) => lock.withPermit(effect),
    )

    const sweep = Effect.gen(function* () {
      const days = (yield* settings).inactiveDays
      if (!host.available || days === null) return
      const cutoff = (yield* Clock.currentTimeMillis) - Duration.toMillis(Duration.days(days))
      const rows = yield* db
        .select()
        .from(WorktreeTable)
        .where(isNotNull(WorktreeTable.strategy))
        .all()
        .pipe(Effect.orDie)
      yield* Effect.forEach(
        rows.filter((row) => row.managed && row.time_created < cutoff),
        Effect.fnUntraced(function* (row) {
          // Read again for each worktree: removing the ones before it can take a while.
          const used = yield* usage()
          const inside = (item: { readonly directory: string }) => FSUtil.contains(row.directory, item.directory)
          if ([...used.automations, ...used.terminals].some(inside)) return
          if (
            used.sessions.some(
              (session) =>
                inside(session) &&
                (session.claimed !== null ||
                  Math.max(session.updated, session.viewed ?? 0, session.idle ?? 0) >= cutoff),
            )
          )
            return
          // A loaded Location was used in the last hour, or a background job or client connection keeps it open.
          if ((yield* loaded).some(inside)) return
          yield* reclaim(row.project_id, row.directory)
        }),
        { discard: true },
      )
    }).pipe(lock.withPermit, Effect.withSpan("WorktreeCleanup.sweep"))

    return Service.of({
      settings,
      update: Effect.fn("WorktreeCleanup.update")(function* (next) {
        yield* kv.set(KEY, { inactiveDays: next.inactiveDays, onSessionDelete: next.onSessionDelete })
        return next
      }),
      sessionDeleted,
      sweep,
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, FSUtil.node, EnvironmentHost.node, KV.node, LocationServiceMap.node, Worktree.node],
})

export const sweepNode = makeGlobalNode({
  name: "worktree-cleanup-sweep",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      // Without local worktrees there is nothing to sweep, and a pending timer would keep a Durable Object awake.
      if (!(yield* EnvironmentHost.Service).available) return
      const cleanup = yield* Service
      yield* cleanup.sweep.pipe(
        Effect.ignoreCause({ log: "Error", message: "Worktree cleanup sweep failed" }),
        Effect.repeat(Schedule.spaced(INTERVAL)),
        // Sessions a restart resumes claim their worktrees first.
        Effect.delay(START_DELAY),
        Effect.forkScoped,
      )
    }),
  ),
  deps: [node, EnvironmentHost.node],
})
