import { describe, expect } from "bun:test"
import { DateTime, Effect, Layer, Schema } from "effect"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Bus } from "@quati/core/bus"
import { ContextIndex } from "@quati/core/context-index/service"
import { ContextIndexMemory } from "@quati/core/context-index/memory"
import { Database } from "@quati/core/database/database"
import { ContextIndexSkill } from "@quati/core/context-index/skill"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Flag } from "@quati/core/flag"
import { Location } from "@quati/core/location"
import { Permission } from "@quati/core/permission"
import { Project } from "@quati/core/project"
import { ProjectTable } from "@quati/core/project/sql"
import { AbsolutePath } from "@quati/core/schema"
import { Session } from "@quati/core/session"
import { SessionEvent } from "@quati/core/session/event"
import { SessionMessage } from "@quati/core/session/message"
import { SessionMessageTable, SessionTable } from "@quati/core/session/sql"
import { SessionStore } from "@quati/core/session/store"
import { Skill } from "@quati/core/skill"
import { Tool } from "@quati/core/tool"
import { ContextSearchTools } from "@quati/core/tool/plugin/context-search"
import { Skill as SkillSchema } from "@quati/schema/skill"
import { Global } from "@quati/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { tempLocationLayer } from "./fixture/location"
import { TestDatabase } from "./lib/database"
import { testEffect } from "./lib/effect"
import { waitUntil } from "./lib/eventually"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const sessionID = Session.ID.make("ses_context_search_test")
const checked: Permission.AssertInput[] = []
let denySkill: string | undefined

const permission = permissionLayer({
  assertNotDenied: (input) =>
    Effect.sync(() => void checked.push(input)).pipe(
      Effect.andThen(
        denySkill !== undefined && input.resources.includes(denySkill)
          ? Effect.fail(
              new Permission.BlockedError({
                rules: [],
                permission: input.action,
                resources: input.resources,
                reason: "Blocked by policy",
              }),
            )
          : Effect.void,
      ),
    ),
})

const contextSearchNode = makeLocationNode({
  name: "test/context-search-tools",
  layer: Layer.effectDiscard(registerToolPlugin(ContextSearchTools.Plugin)),
  deps: [
    Tool.node,
    ContextIndex.node,
    Skill.node,
    Permission.node,
    Flag.node,
    Bus.node,
    Database.node,
    SessionStore.node,
    Location.node,
  ],
})

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Tool.node,
      contextSearchNode,
      ContextIndex.node,
      Skill.node,
      Bus.node,
      Database.node,
      SessionStore.node,
      Location.node,
    ]),
    [
      ...toolNodeReplacements(permission),
      TestDatabase.replacement,
      Location.node.replace(tempLocationLayer),
      Global.node.replace(tempGlobalLayer),
      Flag.node.replace(Flag.testLayer([], { overrides: "context_index" })),
    ],
  ),
)

const info = (id: string, name: string, content = "") =>
  SkillSchema.Info.make({
    id: SkillSchema.ID.make(id),
    name: SkillSchema.Name.make(name),
    path: AbsolutePath.make("/skills/" + id + "/SKILL.md"),
    content,
  })

const call = (input: { query: string; source?: string; limit?: number }) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-context-search", name: "quati_context_search", input },
})

/** Seeds the session row and its transcript so memory hits can resolve each message. */
const storeSession = (
  id: Session.ID,
  directory: AbsolutePath,
  messages: ReadonlyArray<SessionMessage.Info>,
) =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    yield* db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: directory, sandboxes: [] })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    yield* db
      .insert(SessionTable)
      .values({ id, project_id: Project.ID.global, slug: id, directory, title: id, version: "test" })
      .run()
      .pipe(Effect.orDie)
    yield* db
      .insert(SessionMessageTable)
      .values(
        messages.map((message, index) => {
          const { id: messageID, type, ...data } = Schema.encodeSync(SessionMessage.Info)(message)
          return {
            id: SessionMessage.ID.make(messageID),
            session_id: id,
            type,
            seq: index + 1,
            time_created: 0,
            data,
          }
        }),
      )
      .run()
      .pipe(Effect.orDie)
  })

const aliasID = "plugin:review"
const aliasSkill = info(aliasID, "Review", "# Review\n\nAlias walrus secret.\n")
const aliasApproval = (id: string) =>
  Object.assign(
    { resources: [id, `${id}@sha256:test`], save: [`${id}@sha256:test`] },
    { aliases: { [id]: ["review"] } },
  )
const aliasChecked: Array<{ input: Permission.AssertInput; options?: Permission.AssertOptions }> = []
let denyAlias = false
const aliasPermission = permissionLayer({
  assertNotDenied: (input, options) =>
    Effect.sync(() => void aliasChecked.push({ input, options })).pipe(
      Effect.andThen(
        denyAlias && options?.aliases?.[aliasID]?.includes("review")
          ? Effect.fail(
              new Permission.BlockedError({
                rules: [],
                permission: input.action,
                resources: input.resources,
                reason: "Blocked by alias",
              }),
            )
          : Effect.void,
      ),
    ),
})
const aliasNode = makeLocationNode({
  name: "test/context-search-tools-alias",
  layer: Layer.effectDiscard(registerToolPlugin(ContextSearchTools.Plugin)),
  deps: [
    Tool.node,
    ContextIndex.node,
    Skill.node,
    Permission.node,
    Flag.node,
    Bus.node,
    Database.node,
    SessionStore.node,
    Location.node,
  ],
})
const aliasIt = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Tool.node,
      aliasNode,
      ContextIndex.node,
      Skill.node,
      Bus.node,
      Database.node,
      SessionStore.node,
      Location.node,
    ]),
    [
      ...toolNodeReplacements(aliasPermission),
      Skill.node.replace(
        Layer.mock(Skill.Service, {
          get: (id) => Effect.succeed(id === aliasID ? aliasSkill : undefined),
          approval: (id) => Effect.succeed(aliasApproval(id)),
        }),
      ),
      TestDatabase.replacement,
      Location.node.replace(tempLocationLayer),
      Global.node.replace(tempGlobalLayer),
      Flag.node.replace(Flag.testLayer([], { overrides: "context_index" })),
    ],
  ),
)

describe("ContextSearchTools", () => {
  it.effect("returns exact skill section text and hides denied or removed skills", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const skills = yield* Skill.Service
      const allowed = info("allowed", "Allowed", "# Allowed\n\nAllowed walrus instructions.\n")
      const denied = info("denied", "Denied", "# Denied\n\nDenied walrus secret.\n")
      yield* skills.transform((editor) => {
        editor.add(allowed)
        editor.add(denied)
      })
      yield* ContextIndexSkill.capture({ index, skill: allowed, content: allowed.content })
      yield* ContextIndexSkill.capture({ index, skill: denied, content: denied.content })
      yield* ContextIndexSkill.capture({
        index,
        skill: info("removed", "Removed"),
        content: "# Removed\n\nRemoved walrus instructions.\n",
      })

      denySkill = "denied"
      const result = yield* executeTool(yield* Tool.Service, call({ query: "walrus" }))
      expect(result.status).toBe("completed")
      const found = (result.output as { results: ReadonlyArray<{ source: string; title: string; content?: string }> })
        .results
      expect(found.map((hit) => hit.source)).toEqual(["skill:allowed"])
      expect(found[0]).toMatchObject({
        title: "Allowed",
        content: "# Allowed\n\nAllowed walrus instructions.",
      })
      expect(found[0]).not.toHaveProperty("stamp")
      expect(JSON.stringify(result)).not.toContain("Denied walrus secret")
      expect(checked).toMatchObject([
        { action: "skill", resources: ["allowed"] },
        { action: "skill", resources: ["denied"] },
      ])

      const narrowed = yield* executeTool(yield* Tool.Service, call({ query: "walrus", source: "skill:denied" }))
      expect(narrowed.status).toBe("completed")
      expect((narrowed.output as { results: unknown[] }).results).toEqual([])

      denySkill = undefined
      const all = yield* executeTool(yield* Tool.Service, call({ query: "walrus", limit: 2 }))
      expect(all.status).toBe("completed")
      expect((all.output as { results: ReadonlyArray<{ source: string }> }).results.map((hit) => hit.source)).toEqual([
        "skill:allowed",
        "skill:denied",
      ])
    }),
  )

  it.effect("returns this session's compacted memory and hides another session's", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const db = (yield* Database.Service).db
      const otherSession = Session.ID.make("ses_context_search_other")
      const message = SessionMessage.User.make({
        id: SessionMessage.ID.create(),
        type: "user",
        text: "The narwhal_cache belongs to this session.",
        time: { created: DateTime.makeUnsafe(0) },
      })
      yield* db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
      yield* db
        .insert(SessionTable)
        .values({
          id: sessionID,
          project_id: Project.ID.global,
          slug: sessionID,
          directory: "/project",
          title: sessionID,
          version: "test",
        })
        .run()
        .pipe(Effect.orDie)
      const { id, type, ...data } = Schema.encodeSync(SessionMessage.Info)(message)
      yield* db
        .insert(SessionMessageTable)
        .values({ id: SessionMessage.ID.make(id), session_id: sessionID, type, seq: 1, time_created: 0, data })
        .run()
        .pipe(Effect.orDie)
      yield* index.add({
        source: ContextIndexMemory.source(sessionID, message.id),
        kind: "pointer",
        chunks: [
          { title: "User", body: ContextIndexMemory.projection("[User]: The narwhal_cache belongs to this session.") },
        ],
      })
      yield* index.add({
        source: ContextIndexMemory.source(otherSession, "message_two"),
        kind: "pointer",
        chunks: [{ title: "User", body: "[User]: The narwhal_cache belongs to another session." }],
      })

      const result = yield* executeTool(yield* Tool.Service, call({ query: "narwhal_cache" }))
      expect(result.status).toBe("completed")
      const found = (result.output as { results: ReadonlyArray<{ source: string; content?: string; snippet: string }> })
        .results
      expect(found).toHaveLength(1)
      expect(found[0]).toMatchObject({
        source: ContextIndexMemory.source(sessionID, message.id),
        title: "User",
        content: "[User]: The narwhal_cache belongs to this session.",
      })
      expect(found[0]?.snippet).toContain("narwhal_cache")
    }),
  )

  it.effect("drops sections from an old version of a skill that kept its ID", () =>
    Effect.gen(function* () {
      denySkill = undefined
      const index = yield* ContextIndex.Service
      const skills = yield* Skill.Service
      const oldSkill = info("deploy", "Deploy", "# Deploy\n\nRun old_walrus rollout.\n")
      yield* skills.transform((editor) => editor.add(oldSkill))
      yield* ContextIndexSkill.capture({ index, skill: oldSkill, content: oldSkill.content })

      const before = yield* executeTool(yield* Tool.Service, call({ query: "old_walrus" }))
      expect(before.status).toBe("completed")
      expect((before.output as { results: ReadonlyArray<{ content?: string }> }).results[0]?.content).toContain(
        "old_walrus",
      )

      const newSkill = info("deploy", "Deploy", "# Deploy\n\nRun new_narwhal rollout.\n")
      yield* skills.transform((editor) => editor.add(newSkill))
      const stale = yield* executeTool(yield* Tool.Service, call({ query: "old_walrus" }))
      expect(stale.status).toBe("completed")
      expect((stale.output as { results: unknown[] }).results).toEqual([])

      yield* ContextIndexSkill.capture({ index, skill: newSkill, content: newSkill.content })
      const fresh = yield* executeTool(yield* Tool.Service, call({ query: "new_narwhal" }))
      expect(fresh.status).toBe("completed")
      expect((fresh.output as { results: ReadonlyArray<{ content?: string }> }).results).toMatchObject([
        { content: "# Deploy\n\nRun new_narwhal rollout." },
      ])
      const gone = yield* executeTool(yield* Tool.Service, call({ query: "old_walrus" }))
      expect((gone.output as { results: unknown[] }).results).toEqual([])
    }),
  )

  it.effect("keeps sections of a loaded unversioned lazy skill and drops them when it changes", () =>
    Effect.gen(function* () {
      denySkill = undefined
      const index = yield* ContextIndex.Service
      const skills = yield* Skill.Service
      let loads = 0
      const body = "# Lazy docs\n\nLazy walrus instructions.\n"
      const lazy = info("lazy-docs", "Lazy docs")
      yield* skills.transform((editor) =>
        editor.add({
          ...lazy,
          content: Effect.sync(() => {
            loads += 1
            return body
          }),
        }),
      )
      expect((yield* skills.get(lazy.id))?.content).toBe("")
      const content = yield* skills.instructions(lazy.id)
      expect(loads).toBe(1)
      yield* ContextIndexSkill.capture({ index, skill: (yield* skills.get(lazy.id))!, content })
      expect(yield* skills.instructions(lazy.id)).toBe(body)
      expect(loads).toBe(1)

      const found = yield* executeTool(yield* Tool.Service, call({ query: "walrus" }))
      expect(found.status).toBe("completed")
      expect((found.output as { results: ReadonlyArray<unknown> }).results).toMatchObject([
        { source: "skill:lazy-docs", title: "Lazy docs", content: "# Lazy docs\n\nLazy walrus instructions." },
      ])

      const nextBody = "# Lazy docs\n\nLazy narwhal instructions.\n"
      yield* skills.transform((editor) =>
        editor.add({
          ...lazy,
          content: Effect.sync(() => {
            loads += 2
            return nextBody
          }),
        }),
      )
      const stale = yield* executeTool(yield* Tool.Service, call({ query: "walrus" }))
      expect(stale.status).toBe("completed")
      expect((stale.output as { results: unknown[] }).results).toEqual([])
      const nextContent = yield* skills.instructions(lazy.id)
      yield* ContextIndexSkill.capture({ index, skill: (yield* skills.get(lazy.id))!, content: nextContent })
      const fresh = yield* executeTool(yield* Tool.Service, call({ query: "narwhal" }))
      expect(fresh.status).toBe("completed")
      expect((fresh.output as { results: ReadonlyArray<unknown> }).results).toMatchObject([
        { source: "skill:lazy-docs", content: "# Lazy docs\n\nLazy narwhal instructions." },
      ])
    }),
  )

  it.effect("pages past denied hits that fill the first result batch", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const skills = yield* Skill.Service
      const allowed = info("allowed-late", "Allowed late", "# Allowed\n\nAllowed walrus instructions.\n")
      const noisyBody = Array.from(
        { length: 40 },
        (_, position) => `# Denied ${position}\n\nDenied walrus walrus walrus secret ${position}.\n`,
      ).join("\n")
      const noisy = info("noisy", "Noisy", noisyBody)
      yield* skills.transform((editor) => {
        editor.add(noisy)
        editor.add(allowed)
      })
      yield* ContextIndexSkill.capture({ index, skill: noisy, content: noisyBody })
      yield* ContextIndexSkill.capture({ index, skill: allowed, content: allowed.content })
      denySkill = "noisy"

      const result = yield* executeTool(yield* Tool.Service, call({ query: "walrus", limit: 1 }))
      expect(result.status).toBe("completed")
      expect((result.output as { results: ReadonlyArray<unknown> }).results).toMatchObject([
        { source: "skill:allowed-late", content: "# Allowed\n\nAllowed walrus instructions." },
      ])
      expect(JSON.stringify(result)).not.toContain("Denied walrus")
      denySkill = undefined
    }),
  )

  it.effect("confirms a versioned lazy skill without loading its body", () =>
    Effect.gen(function* () {
      denySkill = undefined
      const index = yield* ContextIndex.Service
      const skills = yield* Skill.Service
      let loads = 0
      const body = "# Lazy\n\nLazy walrus instructions.\n"
      const lazy = info("docs:lazy", "Lazy")
      yield* skills.transform((editor) => {
        editor.add(
          {
            ...lazy,
            content: Effect.sync(() => {
              loads += 1
              return body
            }),
          },
          undefined,
          { type: "mcp", server: "docs", version: "sha256:v1" },
        )
      })
      const version = "docs:lazy@sha256:v1"
      yield* ContextIndexSkill.capture({
        index,
        skill: lazy,
        content: body,
        approval: { resources: ["docs:lazy", version], save: [version] },
      })
      expect(loads).toBe(0)

      const result = yield* executeTool(yield* Tool.Service, call({ query: "walrus" }))
      expect(result.status).toBe("completed")
      expect((result.output as { results: ReadonlyArray<unknown> }).results).toMatchObject([
        { source: "skill:docs:lazy", title: "Lazy", content: "# Lazy\n\nLazy walrus instructions." },
      ])
      expect(loads).toBe(0)
    }),
  )

  it.effect("hides compacted skill bodies and user-attached skills that policy denies", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const denied = SessionMessage.Skill.make({
        id: SessionMessage.ID.create(),
        type: "skill",
        skill: SkillSchema.ID.make("sealed"),
        name: SkillSchema.Name.make("Sealed"),
        text: "# Sealed\n\nSealed pangolin_secret instructions.",
        time: { created: DateTime.makeUnsafe(0) },
      })
      const attached = SessionMessage.User.make({
        id: SessionMessage.ID.create(),
        type: "user",
        text: "Follow the attached skill.",
        skills: [
          {
            id: SkillSchema.ID.make("sealed"),
            name: SkillSchema.Name.make("Sealed"),
            text: "Attached penguin_secret guidance.",
          },
        ],
        time: { created: DateTime.makeUnsafe(0) },
      })
      const allowed = SessionMessage.Skill.make({
        id: SessionMessage.ID.create(),
        type: "skill",
        skill: SkillSchema.ID.make("open"),
        name: SkillSchema.Name.make("Open"),
        text: "# Open\n\nOpen otter_token instructions.",
        time: { created: DateTime.makeUnsafe(0) },
      })
      yield* storeSession(sessionID, AbsolutePath.make("/project"), [denied, attached, allowed])
      yield* ContextIndexMemory.capture({ index, sessionID, messages: [denied, attached, allowed] })

      denySkill = "sealed"
      const blocked = yield* executeTool(yield* Tool.Service, call({ query: "secret" }))
      expect(blocked.status).toBe("completed")
      expect((blocked.output as { results: unknown[] }).results).toEqual([])
      expect(JSON.stringify(blocked)).not.toContain("pangolin_secret")
      expect(JSON.stringify(blocked)).not.toContain("penguin_secret")
      const userText = yield* executeTool(yield* Tool.Service, call({ query: "Follow" }))
      expect((userText.output as { results: unknown[] }).results).toEqual([])

      const permitted = yield* executeTool(yield* Tool.Service, call({ query: "otter_token" }))
      expect(permitted.status).toBe("completed")
      expect((permitted.output as { results: ReadonlyArray<unknown> }).results).toMatchObject([
        {
          source: ContextIndexMemory.source(sessionID, allowed.id),
          content: "[Skill activated: Open]\n# Open\n\nOpen otter_token instructions.",
        },
      ])

      denySkill = undefined
      const opened = yield* executeTool(yield* Tool.Service, call({ query: "pangolin" }))
      expect(
        (opened.output as { results: ReadonlyArray<{ source: string }> }).results.map((hit) => hit.source),
      ).toEqual([ContextIndexMemory.source(sessionID, denied.id)])
    }),
  )

  it.effect("drops this session's compacted memory when the session moves to another Location", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const bus = yield* Bus.Service
      const location = yield* Location.Service
      const moved = Session.ID.make("ses_context_search_moved")
      const note = SessionMessage.User.make({
        id: SessionMessage.ID.create(),
        type: "user",
        text: "The manatee_token detail belongs to the old Location.",
        time: { created: DateTime.makeUnsafe(0) },
      })
      yield* storeSession(moved, AbsolutePath.make(location.directory), [note])
      yield* ContextIndexMemory.capture({ index, sessionID: moved, messages: [note] })
      expect(yield* index.search({ query: "manatee_token" })).toHaveLength(1)

      yield* bus.publish(SessionEvent.Moved, {
        sessionID: moved,
        location: Location.Ref.make({ directory: AbsolutePath.make("/elsewhere") }),
        projectID: Project.ID.global,
      })
      yield* waitUntil(index.search({ query: "manatee_token" }).pipe(Effect.map((hits) => hits.length === 0)))
    }),
  )
})

describe("ContextSearchTools aliases", () => {
  aliasIt.effect("passes approval aliases to the second assertNotDenied argument and hides blocked sections", () =>
    Effect.gen(function* () {
      aliasChecked.length = 0
      denyAlias = true
      const index = yield* ContextIndex.Service
      yield* ContextIndexSkill.capture({
        index,
        skill: aliasSkill,
        content: aliasSkill.content,
        approval: aliasApproval(aliasID),
      })

      const blocked = yield* executeTool(yield* Tool.Service, call({ query: "walrus" }))
      expect(blocked.status).toBe("completed")
      expect((blocked.output as { results: unknown[] }).results).toEqual([])
      expect(JSON.stringify(blocked)).not.toContain("Alias walrus secret")

      denyAlias = false
      const allowed = yield* executeTool(yield* Tool.Service, call({ query: "walrus" }))
      expect(allowed.status).toBe("completed")
      const found = (allowed.output as { results: ReadonlyArray<Record<string, unknown>> }).results
      expect(found).toHaveLength(1)
      expect(found[0]).toMatchObject({
        source: `skill:${aliasID}`,
        title: "Review",
        content: "# Review\n\nAlias walrus secret.",
      })
      expect(found[0]).not.toHaveProperty("stamp")

      expect(aliasChecked).toHaveLength(2)
      expect(aliasChecked[0]?.input).toMatchObject({
        action: "skill",
        resources: [aliasID, `${aliasID}@sha256:test`],
        save: [`${aliasID}@sha256:test`],
      })
      expect(aliasChecked[0]?.input).not.toHaveProperty("aliases")
      expect(aliasChecked[0]?.options).toEqual({ aliases: { [aliasID]: ["review"] } })
      expect(aliasChecked[1]?.options).toEqual({ aliases: { [aliasID]: ["review"] } })
    }),
  )
})
