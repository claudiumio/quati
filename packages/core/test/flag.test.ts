import { describe, expect, test } from "bun:test"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Bus } from "@quati/core/bus"
import { LayerNode } from "@quati/util/effect/layer-node"
import { drain } from "./lib/clock"
import { App } from "@quati/core/app"
import { Config } from "@quati/core/config"
import { Flag } from "@quati/core/flag"
import { Document, Event, Info } from "@quati/schema/config"
import { ConfigExperimental } from "@quati/schema/config/experimental"
import { ConfigFlag } from "@quati/schema/config/flag"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { Effect, Layer, Record, Stream } from "effect"
import { testEffect } from "./lib/effect"

const typeGuards = () => {
  // @ts-expect-error Flag.enabled requires Flag.Service in context
  Flag.enabled("full_codemode") satisfies Effect.Effect<boolean, never, never>
  // @ts-expect-error Flag.all requires Flag.Service in context
  Flag.all satisfies Effect.Effect<Record<Flag.Key, Flag.State>, never, never>
  // @ts-expect-error A location node using App.Service must declare App.node in deps
  makeLocationNode({ service: App.Service, layer: Layer.effect(App.Service, App.Service), deps: [] })
  makeLocationNode({ service: App.Service, layer: Layer.effect(App.Service, App.Service), deps: [App.node] })
}
void typeGuards

const document = (experimental?: ConstructorParameters<typeof ConfigExperimental.Info>[0]) =>
  new Document({
    type: "document",
    info: new Info(experimental === undefined ? {} : { experimental: new ConfigExperimental.Info(experimental) }),
  })

// Build defaults and both wildcards leave opt-in flags off.
const every = (
  state: Flag.State,
  local: Flag.State = { enabled: false, source: "default" },
): Record<Flag.Key, Flag.State> => ({
  ...Record.map(ConfigFlag.registry, () => state),
  todo: state.source === "default" ? { enabled: true, source: "default" } : state,
  ...Record.map(
    { codemode: true, full_codemode: true, codemode_shell_timeout: true },
    (): Flag.State => (state.source === "default" ? { enabled: true, source: "default" } : state),
  ),
  model_speeds: { enabled: false, source: "default" },
  skill_lazy: { enabled: false, source: "default" },
  quati_api: local,
})

describe("Flag.resolve", () => {
  test.each([
    ["local", true],
    ["dev", true],
    ["latest", false],
    ["unknown", false],
  ] as const)("applies %s build defaults", (channel, enabled) => {
    expect(Flag.resolve({ entries: [], channel })).toEqual(
      every({ enabled, source: "default" }, { enabled, source: "default" }),
    )
  })

  test.each(["model_speeds", "skill_lazy"] as const)(
    "%s is opt-in only: on only when named in QUATI_FLAGS or experimental.%s",
    (key) => {
      expect(Flag.resolve({ entries: [], channel: "dev", overrides: "all" })[key]).toEqual({
        enabled: false,
        source: "default",
      })
      expect(Flag.resolve({ entries: [], channel: "latest", overrides: key })[key]).toEqual({
        enabled: true,
        source: "env",
      })
      expect(Flag.resolve({ entries: [document({ [key]: true })], channel: "latest" })[key]).toEqual({
        enabled: true,
        source: "config",
      })
    },
  )

  test.each(["codemode", "full_codemode", "codemode_shell_timeout"] as const)(
    "%s is on in every build until the user turns it off",
    (key) => {
      const resolve = (input: Partial<Parameters<typeof Flag.resolve>[0]>) =>
        Flag.resolve({ entries: [], channel: "latest", ...input })[key]
      for (const channel of ["local", "dev", "beta", "latest", "unknown"])
        expect(resolve({ channel })).toEqual({ enabled: true, source: "default" })
      expect(resolve({ entries: [document({ [key]: false })] })).toEqual({ enabled: false, source: "config" })
      expect(resolve({ overrides: `-${key}` })).toEqual({ enabled: false, source: "env" })
      // A project's own `experimental` block doesn't undo the global choice unless it sets the same key.
      expect(resolve({ entries: [document({ [key]: false }), document({ mcp_apps: true })] })).toEqual({
        enabled: false,
        source: "config",
      })
      expect(resolve({ entries: [document({ [key]: false }), document({ [key]: true })] })).toEqual({
        enabled: true,
        source: "config",
      })
    },
  )

  test("turning codemode off turns full_codemode off with it", () => {
    const resolve = (experimental: { codemode?: boolean; full_codemode?: boolean }) => {
      const flags = Flag.resolve({ entries: [document(experimental)], channel: "latest" })
      return [flags.codemode.enabled, flags.full_codemode.enabled]
    }
    expect(resolve({ codemode: false, full_codemode: true })).toEqual([false, false])
    expect(resolve({ codemode: false })).toEqual([false, false])
    expect(resolve({ full_codemode: false })).toEqual([true, false])
  })
  test("quati_api defaults to on in local and dev builds and stays unavailable in releases", () => {
    const resolve = (channel: string, overrides?: string, experimental?: { quati_api?: boolean }) =>
      Flag.resolve({ entries: experimental ? [document(experimental)] : [], channel, overrides }).quati_api
    expect(resolve("local")).toEqual({ enabled: true, source: "default" })
    expect(resolve("dev")).toEqual({ enabled: true, source: "default" })
    expect(resolve("dev", "all")).toEqual({ enabled: true, source: "env" })
    expect(resolve("dev", "-quati_api")).toEqual({ enabled: false, source: "env" })
    expect(resolve("dev", undefined, { quati_api: false })).toEqual({ enabled: false, source: "config" })
    for (const channel of ["beta", "latest", "my-branch", "unknown"])
      expect([
        resolve(channel),
        resolve(channel, "quati_api"),
        resolve(channel, undefined, { quati_api: true }),
      ]).toEqual([
        { enabled: false, source: "default" },
        { enabled: false, source: "default" },
        { enabled: false, source: "default" },
      ])
  })

  test.each(["codemode_repl", "sqlite_fts", "mcp_apps", "subagent_join"] as const)(
    "%s defaults to on in local and dev builds, off in releases, and follows overrides and wildcards",
    (key) => {
      expect(Flag.resolve({ entries: [], channel: "local" })[key]).toEqual({
        enabled: true,
        source: "default",
      })
      expect(Flag.resolve({ entries: [], channel: "dev" })[key]).toEqual({
        enabled: true,
        source: "default",
      })
      expect(Flag.resolve({ entries: [], channel: "latest" })[key]).toEqual({
        enabled: false,
        source: "default",
      })
      expect(Flag.resolve({ entries: [], channel: "latest", overrides: key })[key]).toEqual({
        enabled: true,
        source: "env",
      })
      expect(Flag.resolve({ entries: [document({ [key]: true })], channel: "latest" })[key]).toEqual({
        enabled: true,
        source: "config",
      })
      expect(Flag.resolve({ entries: [document({ [key]: false })], channel: "dev" })[key]).toEqual({
        enabled: false,
        source: "config",
      })
      expect(Flag.resolve({ entries: [], channel: "dev", overrides: `-${key}` })[key]).toEqual({
        enabled: false,
        source: "env",
      })
      expect(Flag.resolve({ entries: [document({ [key]: false })], channel: "latest", overrides: "all" })[key]).toEqual(
        { enabled: true, source: "env" },
      )
      expect(Flag.resolve({ entries: [document({ all_flags: true })], channel: "latest" })[key]).toEqual({
        enabled: true,
        source: "config",
      })
    },
  )

  test("config overrides the default and QUATI_FLAGS overrides config", () => {
    const entries = [document({ full_codemode: true, machines: false })]
    const flags = Flag.resolve({ entries, channel: "dev", overrides: " media_blob , -full_codemode,unknown_flag" })
    expect(
      [flags.full_codemode, flags.machines, flags.media_blob, flags.artifacts].map((flag) => [
        flag.enabled,
        flag.source,
      ]),
    ).toEqual([
      [false, "env"],
      [false, "config"],
      [true, "env"],
      [true, "default"],
    ])
  })

  test("reads experimental from the highest-priority document that sets it, as before", () => {
    const flags = Flag.resolve({
      entries: [document({ codemode_repl: true }), document({ subagent_depth: 2 }), document()],
      channel: "latest",
    })
    expect([flags.codemode_repl.enabled, flags.codemode_repl.source]).toEqual([false, "default"])
  })

  test("QUATI_FLAGS=all turns every flag on, and a -key in the same list still wins", () => {
    const entries = [document({ media_blob: false })]
    expect(Flag.resolve({ entries, channel: "latest", overrides: "all" })).toEqual(
      every({ enabled: true, source: "env" }),
    )
    expect(Flag.resolve({ entries: [], channel: "latest", overrides: " -media_blob , all, " })).toEqual({
      ...every({ enabled: true, source: "env" }),
      media_blob: { enabled: false, source: "env" },
    })
    expect(Flag.resolve({ entries, channel: "latest", overrides: "-all" })).toEqual(
      Flag.resolve({ entries, channel: "latest" }),
    )
  })

  test("experimental.all_flags turns every flag on below QUATI_FLAGS and below a per-flag setting", () => {
    const entries = [document({ all_flags: true, media_blob: false })]
    expect(Flag.resolve({ entries, channel: "latest", overrides: "-artifacts" })).toEqual({
      ...every({ enabled: true, source: "config" }),
      media_blob: { enabled: false, source: "config" },
      artifacts: { enabled: false, source: "env" },
    })
  })

  test("experimental.all_flags: false is not a kill switch, and all_flags in QUATI_FLAGS does nothing", () => {
    expect(Flag.resolve({ entries: [document({ all_flags: false })], channel: "dev" })).toEqual(
      every({ enabled: true, source: "default" }, { enabled: true, source: "default" }),
    )
    expect(Flag.resolve({ entries: [], channel: "latest", overrides: "all_flags" })).toEqual(
      Flag.resolve({ entries: [], channel: "latest" }),
    )
  })

  test("a global all_flags survives a project experimental block, and a project all_flags: false stops it", () => {
    const global = document({ all_flags: true })
    expect(
      Flag.resolve({ entries: [global, document({ subagent_depth: 2, full_codemode: false })], channel: "latest" }),
    ).toEqual({ ...every({ enabled: true, source: "config" }), full_codemode: { enabled: false, source: "config" } })
    expect(Flag.resolve({ entries: [global, document({ all_flags: false })], channel: "latest" })).toEqual(
      every({ enabled: false, source: "default" }),
    )
  })
})

const configLayer = Config.testLayer([document({ artifacts: true })])
const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Flag.node, Bus.node]), [
    Config.node.replace(configLayer),
    App.node.replace(App.layer({ channel: "latest" })),
  ]).pipe(Layer.provideMerge(configLayer), Layer.provide(Layer.succeed(Flag.Overrides, "media_blob"))),
)

describe("Flag.enabled", () => {
  it.effect("publishes only enabled-state flips, batching keys and refreshing sources on no-op edits", () =>
    Effect.gen(function* () {
      const config = yield* Config.Test
      const bus = yield* Bus.Service
      const flags = yield* Flag.Service
      const changes: ReadonlySet<Flag.Key>[] = []
      yield* flags.changes().pipe(
        Stream.runForEach((keys) => Effect.sync(() => changes.push(keys))),
        Effect.forkScoped({ startImmediately: true }),
      )
      expect(flags.current().artifacts.enabled).toBe(true)
      yield* config.setEntries([document({ artifacts: true, codemode_repl: false, subagent_depth: 2 })])
      yield* bus.publish(Event.Updated, {})
      yield* drain
      expect(changes).toEqual([])
      expect(flags.current().codemode_repl).toEqual({ enabled: false, source: "config" })

      yield* config.setEntries([document({ artifacts: false, codemode_repl: true })])
      yield* bus.publish(Event.Updated, {})
      yield* drain
      expect(changes).toEqual([new Set(["artifacts", "codemode_repl"])])
      expect(flags.current().codemode_repl.enabled).toBe(true)
      yield* bus.publish(Event.Updated, {})
      yield* drain
      expect(changes).toHaveLength(1)
    }),
  )

  it.effect("reads the Config, channel and QUATI_FLAGS in scope and follows config updates", () =>
    Effect.gen(function* () {
      const config = yield* Config.Test
      const bus = yield* Bus.Service
      expect(yield* Flag.enabled("artifacts")).toBe(true)
      expect(yield* Flag.enabled("media_blob")).toBe(true)
      expect(yield* Flag.enabled("codemode_repl")).toBe(false)
      expect((yield* Flag.all).media_blob).toEqual({ enabled: true, source: "env" })

      yield* config.setEntries([document({ artifacts: false, codemode_repl: true })])
      yield* bus.publish(Event.Updated, {})
      yield* drain
      expect(yield* Flag.enabled("artifacts")).toBe(false)
      expect(yield* Flag.enabled("codemode_repl")).toBe(true)
    }),
  )
})
