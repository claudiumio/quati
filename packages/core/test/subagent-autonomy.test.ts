import { describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Config } from "@quati/core/config"
import { Flag } from "@quati/core/flag"
import { Instructions } from "@quati/core/instructions/index"
import { SubagentAutonomy } from "@quati/core/session/subagent-autonomy"
import { Document, Info } from "@quati/schema/config"
import { ConfigExperimental } from "@quati/schema/config/experimental"
import { ConfigSubagents } from "@quati/schema/config/subagents"
import type { Generate } from "@quati/schema/generate"
import { Money } from "@quati/schema/money"
import { Model } from "@quati/schema/model"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

const document = (autonomy: ConfigSubagents.Autonomy, enabled = true) =>
  new Document({
    type: "document",
    info: new Info({
      subagents: new ConfigSubagents.Info({ autonomy }),
      experimental: new ConfigExperimental.Info({ subagent_autonomy: enabled }),
    }),
  })

const layers = (autonomy: ConfigSubagents.Autonomy, enabled = true) => {
  const entries = [document(autonomy, enabled)]
  return Layer.merge(Config.testLayer(entries), Flag.testLayer(entries))
}

const read = (autonomy: ConfigSubagents.Autonomy) =>
  Effect.gen(function* () {
    const list = SubagentAutonomy.instructions(autonomy)
    const observed = yield* Instructions.read(list)
    const values = Object.fromEntries(
      observed.flatMap((entry) => (entry.value === Instructions.removed ? [] : [[entry.key, entry.value]])),
    )
    return { value: observed[0]?.value, rendered: Instructions.join(Instructions.renderInitial(list, values)) }
  })

describe("SubagentAutonomy", () => {
  it.effect("reads the configured autonomy while the flag is on and defaults to auto otherwise", () =>
    Effect.gen(function* () {
      const readAutonomy = Effect.gen(function* () {
        const config = yield* Config.Service
        const flags = yield* Flag.Service
        return yield* SubagentAutonomy.current(config, flags)
      })
      expect(yield* readAutonomy.pipe(Effect.provide(layers("off")))).toBe("off")
      expect(yield* readAutonomy.pipe(Effect.provide(layers("always")))).toBe("always")
      expect(yield* readAutonomy.pipe(Effect.provide(layers("off", false)))).toBe("auto")
    }),
  )

  it.effect("keeps the global autonomy when a project sets only another subagents field", () =>
    Effect.gen(function* () {
      const project = new Document({
        type: "document",
        info: new Info({ subagents: new ConfigSubagents.Info({}) }),
      })
      const entries = [document("off"), project]
      const autonomy = yield* Effect.gen(function* () {
        return yield* SubagentAutonomy.current(yield* Config.Service, yield* Flag.Service)
      }).pipe(Effect.provide(Layer.merge(Config.testLayer(entries), Flag.testLayer(entries))))
      expect(autonomy).toBe("off")
    }),
  )

  it.effect("recognizes explicit delegation requests and ignores negated ones", () =>
    Effect.gen(function* () {
      for (const text of [
        "Use subagents to review these files",
        "delegue isso para um subagente",
        "spawn an agent for the docs search",
        "run two agents in parallel",
        "paralelize a revisão",
        "split the work into smaller parts",
        "Use subagents, not the shell",
        "use dois subagentes para revisar",
        "crie subagentes para esta tarefa",
        "rode dois agentes em paralelo",
        "agentes em paralelo para esta tarefa",
        "utilize subagentes para revisar",
      ])
        expect(SubagentAutonomy.explicitlyRequested(text)).toBe(true)
      for (const text of [
        "fix the bug in src/app.ts",
        "do not use subagents for this",
        "não use subagentes",
        "without delegating, just answer",
        "no subagents needed",
        "Subagents must not be used; do this yourself",
        "Explain what a subagent is",
        "What is a subagent?",
        "Use subagents? No, do it yourself",
        "Use subagents must not happen here",
        "No need to use subagents for this",
        "There is no reason to delegate this",
        "não precisa usar subagentes",
        "Explain what subagents are",
        "evite usar subagentes",
        "jamais use subagentes",
        "nada de usar subagentes",
        "pare de usar agentes em paralelo",
        "em vez de usar subagentes, faça você mesmo",
        "instead of running parallel agents, do it yourself",
        "explain how event delegation works in jQuery",
        "rename the delegate property in AppDelegate.swift",
        "corrija o bug de delegação de eventos",
      ])
        expect(SubagentAutonomy.explicitlyRequested(text)).toBe(false)
    }),
  )

  it.effect("reads the classifier answer at the conservative threshold only", () =>
    Effect.gen(function* () {
      const result = (answer: Generate.DecisionAnswer | undefined): Generate.DecisionResult => ({
        answers: answer ? [answer] : [],
      })
      expect(
        SubagentAutonomy.classifiedRequest(result({ type: "predicate", name: "delegation", probability: 0.7 })),
      ).toBe(true)
      expect(
        SubagentAutonomy.classifiedRequest(result({ type: "predicate", name: "delegation", probability: 0.69 })),
      ).toBe(false)
      expect(
        SubagentAutonomy.classifiedRequest(result({ type: "predicate", name: "other", probability: 0.99 })),
      ).toBe(false)
      expect(
        SubagentAutonomy.classifiedRequest(result({ type: "error", name: "delegation", reason: "refusal" })),
      ).toBe(false)
      expect(SubagentAutonomy.classifiedRequest(result(undefined))).toBe(false)
      expect(SubagentAutonomy.classifiedRequest(undefined)).toBe(false)
    }),
  )

  it.effect("records classifier tokens and falls back to catalog pricing without a provider cost", () =>
    Effect.gen(function* () {
      const cost = Schema.decodeUnknownSync(Model.Cost)({ input: 1, output: 2, cache: { read: 0, write: 0 } })
      expect(
        SubagentAutonomy.classifierUsage({ answers: [], tokens: { input: 120, output: 8 } }, [cost]),
      ).toEqual({
        tokens: { input: 120, output: 8, reasoning: 0, cache: { read: 0, write: 0 } },
        cost: Money.USD.make(0.000136),
      })
      expect(
        SubagentAutonomy.classifierUsage(
          { answers: [], tokens: { input: 120, output: 8 }, cost: Money.USD.make(0.0004) },
          [cost],
        ).cost,
      ).toBe(Money.USD.make(0.0004))
      expect(SubagentAutonomy.classifierUsage({ answers: [] }, []).tokens).toEqual({
        input: 0,
        output: 0,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      })
    }),
  )

  it.effect("adds prompt guidance only for on-request and always", () =>
    Effect.gen(function* () {
      const onRequest = yield* read("on-request")
      expect(onRequest.value).toBe("on-request")
      expect(onRequest.rendered).toContain("explicitly asks")
      const always = yield* read("always")
      expect(always.value).toBe("always")
      expect(always.rendered).toContain("Default to delegating")
      for (const level of ["auto", "off"] as const) {
        const none = yield* read(level)
        expect(none.value).toBe(Instructions.removed)
        expect(none.rendered).toBe("")
      }
    }),
  )
})
