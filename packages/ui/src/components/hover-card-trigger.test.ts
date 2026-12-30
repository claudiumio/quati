import { describe, expect, test } from "bun:test"
import { hoverCardTriggerProps } from "./hover-card-trigger"

describe("hoverCardTriggerProps", () => {
  test("leaves the trigger tabbable through Kobalte instead of pinning tabIndex", () => {
    const props = hoverCardTriggerProps()

    expect(props).toEqual({ as: "div", "data-slot": "hover-card-trigger" })
    expect("tabIndex" in props).toBe(false)
  })
})
