export * as ConfigCompaction from "./compaction.js"

import { Schema } from "effect"
import { NonNegativeInt, optional } from "../schema.js"

export class Keep extends Schema.Class<Keep>("Config.Compaction.Keep")({
  tokens: NonNegativeInt.pipe(optional),
}) {}

/** A share of the model's window such as "20%" or "12.5%", from 1% up to but not including 100%. */
export const Percent = Schema.String.check(Schema.isPattern(/^([1-9]\d?(\.\d+)?)%$/u)).annotate({
  identifier: "Config.Compaction.Percent",
})
export type Percent = typeof Percent.Type

/** How compaction treats the conversation it discards. */
export const Mode = Schema.Literals(["standard", "searchable"]).annotate({
  identifier: "Config.Compaction.Mode",
})
export type Mode = typeof Mode.Type

/** Below this the instructions, summary and recent messages alone could refill the context and compact on every step. */
export const Limit = Schema.Int.check(Schema.isGreaterThanOrEqualTo(20_000)).annotate({
  identifier: "Config.Compaction.Limit",
})

export class Info extends Schema.Class<Info>("Config.Compaction")({
  auto: Schema.Boolean.pipe(optional),
  background: Schema.Boolean.pipe(optional).annotate({
    description:
      "Write the summary in the background as the session nears automatic compaction, so it does not wait for one (default: true). A summary that is never used still costs tokens.",
  }),
  keep: Keep.pipe(optional),
  mode: Mode.pipe(optional).annotate({
    description:
      'Compaction mode: "standard" summarizes and discards the excess; "searchable" (Compactação com memória pesquisável) also stores the discarded transcript in the local context index so the agent retrieves it by search. Opt-in; falls back to standard when the index is unavailable.',
  }),
  limit: Limit.pipe(optional).annotate({
    description:
      "Context size, in tokens, at which automatic compaction runs, such as 300000. A model whose window is too small for it compacts at 70% full, or at `buffer` when set.",
  }),
  buffer: Schema.Union([Percent, NonNegativeInt]).pipe(optional).annotate({
    description:
      'Room kept free below the model\'s context window before automatic compaction, as a share of the window from "1%" to "99%", such as "20%" to compact at 80% full. A token count is also accepted.',
  }),
}) {}
