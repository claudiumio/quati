import type { QuatiEvent } from "@quati/client"
import type { SelectedEvent, SubscribeOptions } from "@quati/client/promise/api"

// Space events go only to event stream subscribers of their space, never to plugins.
type EventType = Exclude<QuatiEvent["type"], "server.connected" | `experimental.space.${string}`>

export interface EventDomain {
  readonly subscribe: <Type extends EventType = EventType>(
    options?: SubscribeOptions<Type>,
  ) => AsyncIterable<SelectedEvent<QuatiEvent, Type>>
}
