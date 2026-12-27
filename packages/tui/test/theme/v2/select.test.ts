import { expect, test } from "bun:test"
import { selectTheme, selectThemeMode, supportsThemeMode, themeModes } from "@quati/theme/tui"
import { getQuatiClassicTheme } from "../../../src/theme"

test("selects complete light and dark themes independently", () => {
  const light = selectTheme(getQuatiClassicTheme(), "light")
  const dark = selectTheme(getQuatiClassicTheme(), "dark")
  expect(selectTheme(getQuatiClassicTheme())).toEqual(light)
  expect(light.hue).toEqual(getQuatiClassicTheme().light.hue)
  expect(dark.text).toEqual(getQuatiClassicTheme().base.text)
  expect(dark.hue).toEqual(getQuatiClassicTheme().dark.hue)
  expect(selectThemeMode(getQuatiClassicTheme(), "dark")).toEqual({ theme: dark, mode: "dark" })
})

test("selects the available mode when the requested mode is missing", () => {
  const lightOnly = { base: getQuatiClassicTheme().base, light: getQuatiClassicTheme().light } as const
  const darkOnly = { base: getQuatiClassicTheme().base, dark: getQuatiClassicTheme().dark } as const

  expect(themeModes(lightOnly)).toEqual(["light"])
  expect(themeModes(darkOnly)).toEqual(["dark"])
  expect(supportsThemeMode(lightOnly, "light")).toBeTrue()
  expect(supportsThemeMode(lightOnly, "dark")).toBeFalse()
  expect(selectThemeMode(lightOnly, "dark")).toEqual({ theme: selectTheme(getQuatiClassicTheme(), "light"), mode: "light" })
  expect(selectThemeMode(darkOnly, "light")).toEqual({ theme: selectTheme(getQuatiClassicTheme(), "dark"), mode: "dark" })
})
