import type { QuatiEvent } from "@quati/client"
import { useClient } from "./client"

type EventMetadata = {
  directory: string | undefined
}
type QuatiEventMap = { [Type in QuatiEvent["type"]]: Extract<QuatiEvent, { type: Type }> }

export function useEvent() {
  const client = useClient()

  function subscribe(handler: (event: QuatiEvent, metadata: EventMetadata) => void) {
    return client.event.listen(({ details }) => {
      if (details.type === "server.connected") return
      handler(details, { directory: details.location?.directory })
    })
  }

  function on<T extends QuatiEvent["type"]>(
    type: T,
    handler: (event: QuatiEventMap[T], metadata: EventMetadata) => void,
  ) {
    return client.event.on(type, (event) => {
      handler(event, { directory: event.location?.directory })
    })
  }

  return {
    subscribe,
    on,
  }
}
