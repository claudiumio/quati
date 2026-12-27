import { Option, Schema } from "effect"

declare const QUATI_VERSION: string
declare const QUATI_CHANNEL: string
declare const QUATI_ARTIFACT: string
declare const QUATI_RELEASE_HIGHLIGHTS: string

const version = typeof QUATI_VERSION === "string" ? QUATI_VERSION : "local"
const channel = typeof QUATI_CHANNEL === "string" ? QUATI_CHANNEL : "local"
const artifact = typeof QUATI_ARTIFACT === "string" ? QUATI_ARTIFACT : "cli"
// Stable release builds embed the release notes' Highlights; every other build has none.
const highlights =
  typeof QUATI_RELEASE_HIGHLIGHTS === "string"
    ? Option.getOrElse(
        Schema.decodeUnknownOption(
          Schema.fromJsonString(Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String }))),
        )(QUATI_RELEASE_HIGHLIGHTS),
        () => [],
      )
    : []

export {
  version as QUATI_VERSION,
  channel as QUATI_CHANNEL,
  artifact as QUATI_ARTIFACT,
  highlights as QUATI_HIGHLIGHTS,
}
export const QUATI_LOCAL = channel === "local"
