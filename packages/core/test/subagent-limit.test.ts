import { expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Config } from "@quati/core/config"
import { Flag } from "@quati/core/flag"
import { SubagentLimit } from "@quati/core/session/subagent-limit"
import { Document, Info } from "@quati/schema/config"
import { ConfigExperimental } from "@quati/schema/config/experimental"
import { ConfigSubagents } from "@quati/schema/config/subagents"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

const read = (enabled: boolean) => {
  const entries = [
    new Document({
      type: "document",
      info: new Info({
        subagents: new ConfigSubagents.Info({ max_concurrent: 8 }),
        experimental: new ConfigExperimental.Info({ subagent_limit: enabled }),
      }),
    }),
    new Document({ type: "document", info: new Info({ subagents: new ConfigSubagents.Info({ autonomy: "auto" }) }) }),
  ]
  return Effect.gen(function* () {
    return yield* SubagentLimit.current(yield* Config.Service, yield* Flag.Service)
  }).pipe(Effect.provide(Layer.merge(Config.testLayer(entries), Flag.testLayer(entries))))
}

it.effect("keeps the global limit when a project sets only another subagents field", () =>
  Effect.gen(function* () {
    expect(yield* read(true)).toBe(8)
  }),
)

it.effect("has no limit while the flag is off", () =>
  Effect.gen(function* () {
    expect(yield* read(false)).toBeUndefined()
  }),
)
