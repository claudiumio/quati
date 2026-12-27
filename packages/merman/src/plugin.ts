import { Plugin } from "@quati/plugin/tui"
import { createMermaidCodeBlockRenderer } from "./markdown.js"
import { resolveQuatiDiagramPalette } from "./palette.js"

export default Plugin.define({
  id: "quati.merman",
  setup(context) {
    context.markdown.registerCodeBlockRenderer(
      "mermaid",
      createMermaidCodeBlockRenderer(context.renderer, () => ({
        colors: resolveQuatiDiagramPalette(context.theme, context.themeMode),
      })),
    )
  },
})
