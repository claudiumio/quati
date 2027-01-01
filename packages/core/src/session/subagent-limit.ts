export * as SubagentLimit from "./subagent-limit.js"

import { Automation } from "@quati/schema/automation"
import { Effect, Semaphore } from "effect"
import { Config } from "../config.js"
import { Flag } from "../flag.js"
import type { Instance } from "../instance/service.js"
import type { SessionSchema } from "./schema.js"

/** Subagents one parent session may run at the same time before the rest wait for a slot. */
export const DEFAULT_MAX_CONCURRENT = 4

type Slot = {
  readonly semaphore: Semaphore.Semaphore
  limit: number
  users: number
}

const slots = new Map<SessionSchema.ID, Slot>()

/** The parent whose subagent slots a delegated child takes, or undefined for roots, forks and automation runs. */
export const slotParent = (session: SessionSchema.Info) =>
  session.parentID !== undefined && session.fork === undefined && !Automation.isRunSession(session.id)
    ? session.parentID
    : undefined

/** The configured per-parent concurrency limit, or undefined while the flag is off. */
export const current = Effect.fn("SubagentLimit.current")(function* (
  config: Config.Interface,
  flags: Pick<Flag.Interface, "current">,
) {
  if (!flags.current().subagent_limit.enabled) return undefined
  // Read per field, so a project that sets only another `subagents` field keeps the user's global limit.
  return (
    (yield* config.entries())
      .flatMap((entry) => (entry.type === "document" ? [entry.info.subagents?.max_concurrent] : []))
      .findLast((limit) => limit !== undefined) ?? DEFAULT_MAX_CONCURRENT
  )
})

/** The line that tells the model about the limit in a delegation tool's description. */
export const describe = (limit: number | undefined) =>
  limit === undefined
    ? []
    : [
        `Up to ${limit} subagents run at once per session; extra calls wait for a slot, so batch work thoughtfully instead of starting dozens at once.`,
      ]

/** Resolves the limit through the Session's Location, or no limit when it is unavailable. */
export const forSession = (instances: Pick<Instance.Interface, "provide">, session: SessionSchema.Info) =>
  Effect.gen(function* () {
    return yield* current(yield* Config.Service, yield* Flag.Service)
  }).pipe(
    instances.provide(session),
    Effect.catchTag("FileSystem.DirectoryNotFoundError", () => Effect.succeed(undefined)),
    Effect.catchDefect(() => Effect.succeed(undefined)),
  )

/** Runs `effect` while holding one of `parentID`'s subagent slots, waiting in order when all are busy. */
export const withSlot = <A, E, R>(
  parentID: SessionSchema.ID,
  limit: number,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const existing = slots.get(parentID)
    const slot: Slot = existing ?? { semaphore: Semaphore.makeUnsafe(limit), limit, users: 0 }
    if (existing === undefined) slots.set(parentID, slot)
    slot.users++
    const release = Effect.sync(() => {
      slot.users--
      if (slot.users === 0 && slots.get(parentID) === slot) slots.delete(parentID)
    })
    const resize =
      slot.limit === limit
        ? Effect.void
        : Effect.sync(() => {
            slot.limit = limit
          }).pipe(Effect.andThen(slot.semaphore.resize(limit)))
    return resize.pipe(Effect.andThen(slot.semaphore.withPermit(effect)), Effect.ensuring(release))
  })
