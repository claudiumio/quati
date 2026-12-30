import { describe, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createTextFieldValue } from "./text-field-machine"

describe("createTextFieldValue", () => {
  test("an uncontrolled field copies its live typed value instead of the initial defaultValue", () => {
    createRoot((dispose) => {
      const field = createTextFieldValue(() => undefined, "https://example.com/invite/abc")

      expect(field.current()).toBe("https://example.com/invite/abc")

      field.update("https://example.com/invite/edited")

      expect(field.current()).toBe("https://example.com/invite/edited")
      dispose()
    })
  })

  test("a controlled value wins over the draft", () => {
    createRoot((dispose) => {
      const [value, setValue] = createSignal<string | undefined>("controlled")
      const field = createTextFieldValue(value, "initial")

      field.update("typed")

      expect(field.current()).toBe("controlled")

      setValue(undefined)

      expect(field.current()).toBe("typed")
      dispose()
    })
  })
})
