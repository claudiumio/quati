export * as AISDKProvider from "./aisdk-provider.js"

import { Provider } from "@quati/ai/effect"
import type { Api } from "@quati/ai"

/** The provider an AI SDK model is served by: one language API, from `Api.make`, that runs the loaded model. */
export const make = (id: string, api: Api.Language) => Provider.make({ id, apis: { language: api } })()
