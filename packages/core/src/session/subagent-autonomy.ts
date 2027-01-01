export * as SubagentAutonomy from "./subagent-autonomy.js"

import { ConfigSubagents } from "@quati/schema/config/subagents"
import type { Generate } from "@quati/schema/generate"
import type { Model } from "@quati/schema/model"
import type { TokenUsage } from "@quati/schema/token-usage"
import { Effect, Schema } from "effect"
import { Config } from "../config.js"
import { Flag } from "../flag.js"
import { Instructions } from "../instructions/index.js"
import { SessionUsage } from "./usage.js"

export const DEFAULT: ConfigSubagents.Autonomy = "auto"

/** The configured subagent autonomy, or "auto" while the flag is off or nothing is set. */
export const current = Effect.fn("SubagentAutonomy.current")(function* (
  config: Config.Interface,
  flags: Pick<Flag.Interface, "current">,
) {
  if (!flags.current().subagent_autonomy.enabled) return DEFAULT
  // Read per field, so a project that sets only another `subagents` field keeps the user's global autonomy.
  return (
    (yield* config.entries())
      .flatMap((entry) => (entry.type === "document" ? [entry.info.subagents?.autonomy] : []))
      .findLast((autonomy) => autonomy !== undefined) ?? DEFAULT
  )
})

const instructionsKey = Instructions.Key.make("core/subagent-autonomy")
const instructionsCodec = Schema.toCodecJson(ConfigSubagents.Autonomy)

const ON_REQUEST = `## Subagents

Only start a subagent when the user explicitly asks you to delegate or to use a subagent. Otherwise do the work yourself.`

const ALWAYS = `## Subagents

Default to delegating: split the work into smaller parts and use subagents for separable or parallelizable parts, then combine and verify their results. Skip delegation only when the task is a single small step.`

const guidance = (autonomy: ConfigSubagents.Autonomy) => (autonomy === "on-request" ? ON_REQUEST : ALWAYS)

const REQUEST_SOURCE = [
  String.raw`(?<!\b(?:the|an?|this|that)\s+)\bdelegat(?:e|ing)\b`,
  String.raw`\bdeleg(?:ar|ue|a|am|ando)\b(?!ç)`,
  String.raw`\b(?:spawn|start|use|run|launch|create|invoke|usar|usem|utilize|utilizar|crie|criar|inicie|iniciar|rode|rodar|lance|lançar|lancar|chame|chamar|acione|acionar)\s+(?:(?:an?|some|multiple|two|three|several|dois|duas|vários|varias|alguns|algumas)\s+)?(?:sub)?(?:agents?|agentes?)\b`,
  String.raw`\b(?:parallel|concurrent|paralelos?|paralelas?|concorrentes?)\s+(?:sub)?(?:agents?|agentes?)\b`,
  String.raw`\b(?:sub)?(?:agents?|agentes?)\s+(?:in\s+parallel|em\s+paralelo)\b`,
  String.raw`\b(?:parallelize|paralelizar|paralelize)\b`,
  String.raw`\b(?:split|divide|dividir|divida)\s+(?:the\s+)?(?:work|trabalho|tarefa|task)\b`,
].join("|")
const NEGATION =
  /\b(?:não|nao|nunca|jamais|never|without|sem|not|dont|don'?t|avoid|stop|instead\s+of|evit(?:e|ar|em)|par(?:a|e|ar|em)\s+de|nada\s+de|em\s+vez\s+de|ao\s+inv[eé]s\s+de)\b|\bno\s+(?:need|reason|point|sense|way)\b/i
const NO_BEFORE = /\bno\s*$/i
// A trailing clause can negate the request too: "Use subagents? No, do it yourself" or "Use subagents must not...".
const NEGATION_AFTER = /^(?:\s*[?.!,;:—–-]\s*(?:no|não|nao|never|don'?t|dont)\b|\s+(?:must|should|may|can|will)\s+not\b)/i

const REQUEST_PATTERN = new RegExp(REQUEST_SOURCE, "gi")

/**
 * Whether a user message explicitly asks for subagent delegation. Deterministic fast path for the on-request gate:
 * an affirmative delegation verb (delegate/delegar, spawn/use/run agents, parallel work); bare mentions such as
 * "Explain what a subagent is" or "Subagents must not be used" are not requests and fall through to classification.
 * Matches negated just before or directly after them do not count.
 */
export function explicitlyRequested(text: string) {
  for (const match of text.matchAll(REQUEST_PATTERN)) {
    const index = match.index ?? 0
    const end = index + match[0].length
    const before = text.slice(Math.max(0, index - 32), index)
    if (NEGATION.test(before) || NO_BEFORE.test(before)) continue
    if (NEGATION_AFTER.test(text.slice(end, end + 32))) continue
    return true
  }
  return false
}

/** The single predicate asked of the decision model when keywords find no explicit request. */
export const delegationQuestion: Generate.DecisionQuestion = {
  type: "predicate",
  name: "delegation",
  instructions:
    "The user explicitly asks the assistant to delegate work to subagents or to use agents in parallel. Asking for the task itself without mentioning delegation is false.",
  criteria: {
    true: "The user asks for subagents, delegation, or parallel agents, in any language.",
    false: "The user gives a task without asking for delegation, asks about subagents without requesting delegation, or tells the assistant not to delegate.",
  },
}

/** Conservative: a false negative only asks the user, while a false positive would bypass the on-request gate. */
export const CLASSIFY_THRESHOLD = 0.7

export function classifiedRequest(result: Generate.DecisionResult | undefined) {
  const answer = result?.answers.find((item) => item.name === "delegation")
  return answer?.type === "predicate" && answer.probability >= CLASSIFY_THRESHOLD
}

/** Tokens and cost of one classifier call, for recording on the session like any other generation. */
export function classifierUsage(result: Generate.DecisionResult, costs: Model.Info["cost"]): SessionUsage.Recorded {
  const tokens: TokenUsage.Info = {
    input: Math.max(0, result.tokens?.input ?? 0),
    output: Math.max(0, result.tokens?.output ?? 0),
    reasoning: 0,
    cache: { read: 0, write: 0 },
  }
  return { tokens, cost: result.cost ?? SessionUsage.calculateCost(costs, tokens) }
}

/** Prompt guidance for the levels that change how freely the model delegates; auto and off add no text. */
export const instructions = (autonomy: ConfigSubagents.Autonomy): Instructions.List =>
  Instructions.make({
    key: instructionsKey,
    codec: instructionsCodec,
    read: Effect.succeed(autonomy === "on-request" || autonomy === "always" ? autonomy : Instructions.removed),
    render: {
      initial: (value) => guidance(value),
      changed: (previous, current) =>
        previous === current ? undefined : `Subagent delegation guidance changed:\n\n${guidance(current)}`,
      removed: (previous) =>
        previous === "on-request" || previous === "always"
          ? "The earlier subagent delegation guidance no longer applies."
          : undefined,
    },
  })
