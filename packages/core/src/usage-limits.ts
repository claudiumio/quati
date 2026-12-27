export * as UsageLimits from "./usage-limits.js"

import { UsageLimits } from "@quati/schema/usage-limits"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { Context, Effect, Layer, Schema } from "effect"

export const Info = UsageLimits.Info
export type Info = UsageLimits.Info

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("UsageLimits.UnavailableError", {
  message: Schema.String,
}) {}

export interface Interface {
  /** Limites de uso da conta. Os que existiam eram do Console do opencode, que saiu. */
  readonly get: () => Effect.Effect<Info | undefined, UnavailableError>
}

export class Service extends Context.Service<Service, Interface>()("@quati/UsageLimits") {}

export const layer = Layer.succeed(Service, Service.of({ get: () => Effect.succeed(undefined) }))

export const node = makeLocationNode({ service: Service, layer, deps: [] })
