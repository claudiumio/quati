export * as CodeModeApi from "./api.js"

import { makeGlobalNode } from "@quati/util/effect/app-node"
import { Context, Effect, Layer } from "effect"

export interface Interface {
  readonly fetch: (request: Request) => Effect.Effect<Response, Error>
}

/** Sends a Code Mode `quati://` request to this process's Quati API. The server provides the real one. */
export class Service extends Context.Service<Service, Interface>()("@quati/CodeModeApi") {}

const failing = (message: string): Interface => ({ fetch: () => Effect.fail(new Error(message)) })

export const unavailable = failing("quati:// URLs are unavailable in this environment.")

export const disabled = failing(
  'quati:// URLs are off. In a local or dev build, enable them with QUATI_FLAGS=quati_api or "experimental": { "quati_api": true }.',
)

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.succeed(Service, unavailable),
  deps: [],
})

/**
 * The API path and query an `quati:///api/...` URL names.
 * Only that form is accepted: no host (which keeps `quati://<host>/` free for reaching another server later) and
 * nothing outside `/api/`.
 */
export function path(raw: string) {
  const parsed = URL.parse(raw)
  if (!parsed || !raw.startsWith("quati:///") || !parsed.pathname.startsWith("/api/"))
    return Effect.fail(
      new TypeError(`Invalid quati URI "${raw}": use quati:///api/..., for example "quati:///api/session".`),
    )
  return Effect.succeed(`${parsed.pathname}${parsed.search}`)
}
