import { describe, expect } from "bun:test"
import { $ } from "bun"
import fs from "fs/promises"
import path from "path"
import { Context, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Database } from "@quati/core/database/database"
import { Automation } from "@quati/core/automation"
import { AutomationTable } from "@quati/core/automation/sql"
import { LocationServiceMap } from "@quati/core/location-service-map"
import { Project } from "@quati/core/project"
import { ProjectTable } from "@quati/core/project/sql"
import { Pty } from "@quati/core/pty"
import { AbsolutePath } from "@quati/core/schema"
import { SessionSchema } from "@quati/core/session/schema"
import { SessionTable } from "@quati/core/session/sql"
import { Worktree } from "@quati/core/worktree"
import { WorktreeCleanup } from "@quati/core/worktree/cleanup"
import { WorktreeTable } from "@quati/core/worktree/sql"
import { Global } from "@quati/util/global"
import { LayerNode } from "@quati/util/effect/layer-node"
import { eq } from "drizzle-orm"
import { initRepo } from "../fixture/git"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const DAY = 86_400_000
const it = testEffect(
  Layer.unwrap(
    Effect.gen(function* () {
      const data = yield* tmpdirScoped()
      return AppNodeBuilder.build(
        LayerNode.group([Database.node, LocationServiceMap.node, Worktree.node, WorktreeCleanup.node]),
        [Global.node.replace(Global.layerWith({ data: data.path }))],
      )
    }),
  ),
)

const setup = Effect.fnUntraced(function* () {
  const root = yield* tmpdirScoped()
  yield* Effect.promise(() => initRepo(root.path))
  const canonical = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
  const projectID = Project.ID.make("cleanup-project")
  const { db } = yield* Database.Service
  const worktrees = yield* Worktree.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: projectID, worktree: canonical, sandboxes: [], time_created: 1, time_updated: 1 })
    .run()
    .pipe(Effect.orDie)
  yield* db.insert(WorktreeTable).values({ project_id: projectID, directory: canonical }).run().pipe(Effect.orDie)

  const age = (directory: AbsolutePath, days: number) =>
    db
      .update(WorktreeTable)
      .set({ time_created: Date.now() - days * DAY })
      .where(eq(WorktreeTable.directory, directory))
      .run()
      .pipe(Effect.orDie)
  return {
    canonical,
    projectID,
    age,
    /** A worktree made `days` ago. */
    worktree: Effect.fnUntraced(function* (name: string, days = 30, directory?: AbsolutePath) {
      const created = yield* worktrees.create({ projectID, name, directory })
      yield* age(created.directory, days)
      return created.directory
    }),
    session: (directory: string, days: number, extra: Partial<typeof SessionTable.$inferInsert> = {}) => {
      const id = SessionSchema.ID.create()
      return db
        .insert(SessionTable)
        .values({
          id,
          project_id: projectID,
          slug: id,
          directory: AbsolutePath.make(directory),
          version: "test",
          time_created: Date.now() - days * DAY,
          time_updated: Date.now() - days * DAY,
          ...extra,
        })
        .run()
        .pipe(Effect.orDie)
    },
  }
})

const exists = (directory: string) =>
  Effect.promise(() =>
    fs.stat(directory).then(
      () => true,
      () => false,
    ),
  )

describe("WorktreeCleanup", () => {
  it.live("deletes nothing until the user turns it on", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const old = yield* input.worktree("old", 400)
      expect(yield* cleanup.settings).toEqual({ inactiveDays: null, onSessionDelete: false })
      yield* cleanup.sweep
      expect(yield* exists(old)).toBe(true)
    }),
  )

  it.live("sweeps only worktrees inactive for the chosen number of days", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const worktrees = yield* Worktree.Service
      const stale = yield* input.worktree("stale")
      const unused = yield* input.worktree("unused")
      const fresh = yield* input.worktree("fresh", 1)
      const active = yield* input.worktree("active")
      const nested = yield* input.worktree("nested")
      const claimed = yield* input.worktree("claimed")
      yield* input.session(stale, 10)
      yield* input.session(active, 10)
      yield* input.session(active, 2)
      yield* input.session(path.join(nested, "packages"), 2)
      yield* input.session(claimed, 10, { time_suspended: Date.now() })

      yield* cleanup.update({ inactiveDays: 7, onSessionDelete: false })
      yield* cleanup.sweep

      expect(yield* exists(stale)).toBe(false)
      expect(yield* exists(unused)).toBe(false)
      for (const kept of [fresh, active, nested, claimed, input.canonical]) expect(yield* exists(kept)).toBe(true)
      expect((yield* worktrees.list({ projectID: input.projectID })).map((item) => item.directory).toSorted()).toEqual(
        [input.canonical, fresh, active, nested, claimed].toSorted(),
      )
    }),
  )

  it.live("keeps a worktree open through a symlink", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const locations = yield* LocationServiceMap.Service
      const links = yield* tmpdirScoped()
      const open = yield* input.worktree("open")
      const link = AbsolutePath.make(path.join(links.path, "link"))
      yield* Effect.promise(() => fs.symlink(open, link, "junction"))
      yield* cleanup.update({ inactiveDays: 7, onSessionDelete: false })

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(locations.get({ directory: link }))
          yield* cleanup.sweep
          expect(yield* exists(open)).toBe(true)
        }),
      )
      yield* locations.invalidate({ directory: link })
      yield* cleanup.sweep
      expect(yield* exists(open)).toBe(false)
    }),
  )

  it.live("keeps worktrees the user made with git, even when the repository names their folder as its own", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const worktrees = yield* Worktree.Service
      const theirs = yield* tmpdirScoped()
      const own = path.join(theirs.path, "own")
      // A clean worktree the user made with git, outside Quati's folder.
      yield* Effect.promise(() => $`git worktree add ${own} -b own`.cwd(input.canonical).quiet())
      // The repository's own config widens its worktree folder to cover the user's worktree.
      yield* Effect.promise(() =>
        Bun.write(path.join(input.canonical, "quati.json"), JSON.stringify({ worktree: { directory: theirs.path } })),
      )
      yield* worktrees.refresh({ projectID: input.projectID })
      yield* input.age(AbsolutePath.make(own), 30)
      // Quati's own worktree in the same widened folder, for contrast.
      const made = yield* input.worktree("made", 30, AbsolutePath.make(path.join(theirs.path, "made")))

      yield* cleanup.update({ inactiveDays: 7, onSessionDelete: false })
      yield* cleanup.sweep
      expect(yield* exists(own)).toBe(true)
      expect(yield* exists(made)).toBe(false)
    }),
  )

  it.live("keeps worktrees of a paused automation", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const { db } = yield* Database.Service
      const sweep = yield* input.worktree("sweep")
      const resumed = yield* input.worktree("resumed")
      const deleted = yield* input.worktree("deleted")
      const automation = (id: string, directory: string, status: "paused" | "done") =>
        db
          .insert(AutomationTable)
          .values({
            id: Automation.ID.make(id),
            project_id: input.projectID,
            directory: AbsolutePath.make(directory),
            name: id,
            trigger: { type: "at", at: new Date().toISOString() },
            tz: "UTC",
            action: { type: "prompt", prompt: "Run", to: { session: SessionSchema.ID.create() } },
            status,
          })
          .run()
          .pipe(Effect.orDie)
      yield* automation("aut_sweep", sweep, "paused")
      yield* automation("aut_done", sweep, "done")
      yield* automation("aut_resumed", resumed, "paused")
      yield* automation("aut_deleted", deleted, "paused")
      yield* input.session(deleted, 90, { time_archived: Date.now() })

      yield* cleanup.update({ inactiveDays: 7, onSessionDelete: false })
      yield* cleanup.sweep
      yield* cleanup.sessionDeleted({ projectID: input.projectID, location: { directory: deleted } })
      expect(yield* exists(sweep)).toBe(true)
      expect(yield* exists(resumed)).toBe(true)
      expect(yield* exists(deleted)).toBe(true)

      yield* db.delete(AutomationTable).run().pipe(Effect.orDie)
      yield* cleanup.sweep
      yield* cleanup.sessionDeleted({ projectID: input.projectID, location: { directory: deleted } })
      expect(yield* exists(sweep)).toBe(false)
      expect(yield* exists(resumed)).toBe(false)
      expect(yield* exists(deleted)).toBe(false)
    }),
  )

  it.live("keeps a worktree with a running terminal", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const locations = yield* LocationServiceMap.Service
      const own = yield* input.worktree("own")
      const visited = yield* input.worktree("visited")
      yield* cleanup.update({ inactiveDays: 7, onSessionDelete: false })
      const deleteSessions = Effect.forEach([own, visited], (directory) =>
        cleanup.sessionDeleted({ projectID: input.projectID, location: { directory } }),
      )

      yield* Effect.scoped(
        Effect.gen(function* () {
          const open = Effect.fnUntraced(function* (directory: AbsolutePath, cwd: string) {
            const pty = Context.get(yield* locations.contextEffect({ directory }), Pty.Service)
            const terminal = yield* pty.create({
              command: process.execPath,
              args: ["-e", "setInterval(() => {}, 1000)"],
              cwd,
            })
            return pty.remove(terminal.id)
          })
          const close = [yield* open(own, own), yield* open(input.canonical, visited)]
          yield* deleteSessions
          yield* cleanup.sweep
          expect(yield* Effect.forEach([own, visited], exists)).toEqual([true, true])
          yield* Effect.all(close)
        }),
      )
      // The Location is still loaded, as it always is right after deleting a session.
      yield* deleteSessions
      expect(yield* Effect.forEach([own, visited], exists)).toEqual([false, false])
    }),
  )

  it.live("keeps worktrees holding work that would be lost, and those made elsewhere", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const outside = yield* tmpdirScoped()
      const modified = yield* input.worktree("modified")
      const untracked = yield* input.worktree("untracked")
      const detached = yield* input.worktree("detached")
      const branched = yield* input.worktree("branched")
      const locked = yield* input.worktree("locked")
      const elsewhere = yield* input.worktree("elsewhere", 30, AbsolutePath.make(outside.path))
      // The message differs so that two commits made in the same second don't share a hash.
      const commit = (directory: string, message: string) =>
        $`git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit --allow-empty -m ${message}`
          .cwd(directory)
          .quiet()
      yield* Effect.promise(async () => {
        await Bun.write(path.join(modified, "staged.txt"), "work")
        await $`git add staged.txt`.cwd(modified).quiet()
        await Bun.write(path.join(untracked, "new.txt"), "work")
        await commit(detached, "loose")
        await $`git switch -c saved`.cwd(branched).quiet()
        await commit(branched, "work")
        await $`git worktree lock ${locked}`.cwd(input.canonical).quiet()
      })

      yield* cleanup.update({ inactiveDays: 7, onSessionDelete: false })
      yield* cleanup.sweep

      for (const kept of [modified, untracked, detached, locked, elsewhere]) expect(yield* exists(kept)).toBe(true)
      // Its commit stays on the branch.
      expect(yield* exists(branched)).toBe(false)
      expect(yield* Effect.promise(() => $`git log -1 --format=%s saved`.cwd(input.canonical).text())).toBe("work\n")
    }),
  )

  it.live("keeps a worktree holding ignored files", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      yield* Effect.promise(async () => {
        await Bun.write(path.join(input.canonical, ".gitignore"), "*.local\n")
        await $`git add .gitignore`.cwd(input.canonical).quiet()
        await $`git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -m ignore`
          .cwd(input.canonical)
          .quiet()
      })
      const ignored = yield* input.worktree("ignored")
      yield* Effect.promise(() => Bun.write(path.join(ignored, "secret.local"), "work"))

      yield* cleanup.update({ inactiveDays: 7, onSessionDelete: false })
      yield* cleanup.sweep

      expect(yield* exists(ignored)).toBe(true)
    }),
  )

  it.live("deletes a deleted session's worktree once no other session uses it", () =>
    Effect.gen(function* () {
      const input = yield* setup()
      const cleanup = yield* WorktreeCleanup.Service
      const { db } = yield* Database.Service
      const shared = yield* input.worktree("shared", 0)
      const session = { projectID: input.projectID, location: { directory: shared } }
      yield* input.session(shared, 90, { time_archived: Date.now() })

      yield* cleanup.sessionDeleted(session)
      expect(yield* exists(shared)).toBe(true)

      yield* db.delete(SessionTable).run().pipe(Effect.orDie)
      yield* cleanup.sessionDeleted(session)
      expect(yield* exists(shared)).toBe(false)

      yield* cleanup.sessionDeleted({ projectID: input.projectID, location: { directory: input.canonical } })
      expect(yield* exists(input.canonical)).toBe(true)
    }),
  )
})
