import { ensurePluginRuntime, provides } from "@quati/plugin/runtime"
import { Plugin, PluginContextProvider, usePlugin } from "@quati/plugin/tui"
import { ensureRuntimePluginSupport } from "@opentui/solid/runtime-plugin-support/configure"

ensurePluginRuntime()
ensureRuntimePluginSupport({
  additional: {
    "@quati/plugin/tui": { Plugin, PluginContextProvider, usePlugin },
  },
  preserve: provides,
})
