export * as ConfigSubagents from "./subagents.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

export const Autonomy = Schema.Literals(["off", "on-request", "auto", "always"]).annotate({
  identifier: "Config.SubagentAutonomy",
})
export type Autonomy = typeof Autonomy.Type

export class Info extends Schema.Class<Info>("Config.Subagents")({
  autonomy: Autonomy.pipe(optional).annotate({
    description:
      'How freely a thread may start subagents. "off" disables subagents, including Code Mode agent() and agent.start(); "on-request" allows them only when the user explicitly asks; "auto" lets the model delegate when it judges it useful (default); "always" encourages delegating separable work to subagents.',
  }),
}) {}
