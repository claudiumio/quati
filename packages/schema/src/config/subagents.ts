export * as ConfigSubagents from "./subagents.js"

import { Schema } from "effect"
import { PositiveInt, optional } from "../schema.js"

export const Autonomy = Schema.Literals(["off", "on-request", "auto", "always"]).annotate({
  identifier: "Config.SubagentAutonomy",
})
export type Autonomy = typeof Autonomy.Type

export class Info extends Schema.Class<Info>("Config.Subagents")({
  autonomy: Autonomy.pipe(optional).annotate({
    description:
      'How freely a thread may start subagents. "off" disables subagents, including Code Mode agent() and agent.start(); "on-request" allows them only when the user explicitly asks; "auto" lets the model delegate when it judges it useful (default); "always" encourages delegating separable work to subagents.',
  }),
  max_concurrent: PositiveInt.pipe(optional).annotate({
    description:
      "Maximum number of subagent sessions a parent session may run at the same time (default: 4). Extra subagents wait for a slot instead of running all at once.",
  }),
}) {}
