export * as SkillScan from "./skill-scan.js"

import { FSUtil } from "@quati/util/fs-util"
import path from "path"
import { Effect, Option, Schema } from "effect"
import { SkillDiscovery } from "../../skill/discovery.js"

const MAX_DEPTH = 6

export const ignore = [...FSUtil.ignoreGlobs, "**/.*", "**/.*/**"]

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ name: Schema.String })))

/** The skill files under `root`, each with the plugin whose folder it's in and whether its folder has attachments. */
export const scan = Effect.fn("SkillScan.scan")(function* (root: string) {
  const fs = yield* FSUtil.Service
  const pluginName = Effect.fnUntraced(function* (directory: string) {
    const manifest = yield* fs
      .readFileStringSafe(path.join(directory, ".claude-plugin", "plugin.json"))
      .pipe(Effect.orElseSucceed(() => undefined))
    const name = Option.getOrUndefined(decodeManifest(manifest))?.name
    return name && SkillDiscovery.isSafeSegment(name) ? name : undefined
  })
  const files: { readonly path: string; readonly plugin?: string; readonly resources: boolean }[] = []
  // A source can be a plugin's own `skills` folder. Look no higher, so a plugin's repository doesn't claim every skill
  // configured inside it.
  const queue = [{ directory: root, depth: 0, plugin: yield* pluginName(path.dirname(root)) }]
  for (const item of queue) {
    const entries = yield* fs.readDirectoryEntries(item.directory).pipe(Effect.orElseSucceed(() => []))
    const plugin = entries.some((entry) => entry.name === ".claude-plugin")
      ? ((yield* pluginName(item.directory)) ?? item.plugin)
      : item.plugin
    const children = yield* Effect.forEach(
      entries.filter((entry) => !entry.name.startsWith(".") && !FSUtil.ignoredDirectories.includes(entry.name)),
      (entry) => {
        const target = path.join(item.directory, entry.name)
        if (entry.type !== "SymbolicLink") return Effect.succeed({ name: entry.name, path: target, type: entry.type })
        return fs.stat(target).pipe(
          Effect.map((info) => info.type),
          Effect.orElseSucceed(() => "Unknown" as const),
          Effect.map((type) => ({ name: entry.name, path: target, type })),
        )
      },
    )
    const skill = children.find((child) => child.type === "File" && child.name === "SKILL.md")
    if (skill) {
      files.push({
        path: skill.path,
        plugin,
        resources: children.some((child) => child.name !== "SKILL.md"),
      })
      continue
    }
    if (item.depth === 0)
      files.push(
        ...children
          .filter((child) => child.type === "File" && child.name.endsWith(".md"))
          .map((child) => ({ path: child.path, plugin, resources: false })),
      )
    if (item.depth < MAX_DEPTH)
      queue.push(
        ...children
          .filter((child) => child.type === "Directory")
          .map((child) => ({ directory: child.path, depth: item.depth + 1, plugin })),
      )
  }
  return files.toSorted((a, b) => (a.path < b.path ? -1 : 1))
})
