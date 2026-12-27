import { NodeFileSystem } from "@effect/platform-node"
import { compile, emitEffectImported, emitEffectShape, emitPromise, write } from "@quati/httpapi-codegen"
import {
  ClientApi,
  clientNamespace,
  deprecatedClientPaths,
  effectOmitEndpoints,
  groupNames,
  promiseOmitEndpoints,
} from "@quati/protocol/client"
import { Agent } from "@quati/schema/agent"
import { Artifact } from "@quati/schema/artifact"
import { Automation } from "@quati/schema/automation"
import { BlobStore } from "@quati/schema/blob-store"
import { Command } from "@quati/schema/command"
import { Config } from "@quati/schema/config"
import { Credential } from "@quati/schema/credential"
import { Event } from "@quati/schema/event"
import { EventLog } from "@quati/schema/event-log"
import { FileDiff } from "@quati/schema/file-diff"
import { FileSystem } from "@quati/schema/filesystem"
import { Form } from "@quati/schema/form"
import { Generate } from "@quati/schema/generate"
import { Instruction } from "@quati/schema/instruction"
import { InstructionEntry } from "@quati/schema/instruction-entry"
import { Integration } from "@quati/schema/integration"
import { Job } from "@quati/schema/job"
import { Location } from "@quati/schema/location"
import { Mcp } from "@quati/schema/mcp"
import { Model } from "@quati/schema/model"
import { Money } from "@quati/schema/money"
import { Permission } from "@quati/schema/permission"
import { PermissionSaved } from "@quati/schema/permission-saved"
import { Plugin } from "@quati/schema/plugin"
import { Project } from "@quati/schema/project"
import { Worktree } from "@quati/schema/worktree"
import { AgentAttachment, FileAttachment, Prompt, PromptMention } from "@quati/schema/prompt"
import { PromptInput } from "@quati/schema/prompt-input"
import { Provider } from "@quati/schema/provider"
import { Pty } from "@quati/schema/pty"
import { Push } from "@quati/schema/push"
import { PtyTicket } from "@quati/schema/pty-ticket"
import { Question } from "@quati/schema/question"
import { Reference } from "@quati/schema/reference"
import { AbsolutePath, RelativePath } from "@quati/schema/schema"
import { Session } from "@quati/schema/session"
import { SessionAsset } from "@quati/schema/session-asset"
import { SessionContextUsage } from "@quati/schema/session-context-usage"
import { SessionMessage } from "@quati/schema/session-message"
import { SessionInbox } from "@quati/schema/session-inbox"
import { Shell } from "@quati/schema/shell"
import { Skill } from "@quati/schema/skill"
import { Snapshot } from "@quati/schema/snapshot"
import { UsageLimits } from "@quati/schema/usage-limits"
import { Vcs } from "@quati/schema/vcs"
import { WebSearch } from "@quati/schema/websearch"
import { Workspace } from "@quati/schema/workspace"
import { Effect, Schema } from "effect"
import { fileURLToPath } from "url"

const promiseContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: promiseOmitEndpoints,
  namespace: clientNamespace,
  aliases: deprecatedClientPaths,
})
const effectContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: effectOmitEndpoints,
  namespace: clientNamespace,
  aliases: deprecatedClientPaths,
})
const effectTypeReferences = [
  ...namespaceTypes("Agent", "@quati/schema/agent", Agent),
  ...namespaceTypes("Artifact", "@quati/schema/artifact", Artifact),
  ...namespaceTypes("BlobStore", "@quati/schema/blob-store", BlobStore),
  ...namespaceTypes("Automation", "@quati/schema/automation", Automation),
  ...namespaceTypes("Command", "@quati/schema/command", Command),
  ...namespaceTypes("Config", "@quati/schema/config", Config),
  ...namespaceTypes("Credential", "@quati/schema/credential", Credential),
  ...namespaceTypes("Event", "@quati/schema/event", Event),
  ...namespaceTypes("EventLog", "@quati/schema/event-log", EventLog),
  ...namespaceTypes("FileDiff", "@quati/schema/file-diff", FileDiff),
  ...namespaceTypes("FileSystem", "@quati/schema/filesystem", FileSystem),
  ...namespaceTypes("Form", "@quati/schema/form", Form),
  ...namespaceTypes("Generate", "@quati/schema/generate", Generate),
  ...namespaceTypes("Instruction", "@quati/schema/instruction", Instruction),
  ...namespaceTypes("InstructionEntry", "@quati/schema/instruction-entry", InstructionEntry),
  ...namespaceTypes("Integration", "@quati/schema/integration", Integration),
  ...namespaceTypes("Job", "@quati/schema/job", Job),
  typeReference("Location.PublicRef", "@quati/schema/location", Location.PublicRef),
  typeReference("Location.PublicInfo", "@quati/schema/location", Location.PublicInfo),
  ...namespaceTypes("Mcp", "@quati/schema/mcp", Mcp),
  ...namespaceTypes("Model", "@quati/schema/model", Model),
  ...namespaceTypes("Money", "@quati/schema/money", Money),
  ...namespaceTypes("Permission", "@quati/schema/permission", Permission),
  ...namespaceTypes("PermissionSaved", "@quati/schema/permission-saved", PermissionSaved),
  ...namespaceTypes("Plugin", "@quati/schema/plugin", Plugin),
  ...namespaceTypes("Project", "@quati/schema/project", Project),
  ...namespaceTypes("Worktree", "@quati/schema/worktree", Worktree),
  ...namespaceTypes("PromptInput", "@quati/schema/prompt-input", PromptInput),
  ...namespaceTypes("Provider", "@quati/schema/provider", Provider),
  ...namespaceTypes("Pty", "@quati/schema/pty", Pty),
  ...namespaceTypes("Push", "@quati/schema/push", Push),
  ...namespaceTypes("PtyTicket", "@quati/schema/pty-ticket", PtyTicket),
  ...namespaceTypes("Question", "@quati/schema/question", Question),
  ...namespaceTypes("Reference", "@quati/schema/reference", Reference),
  ...namespaceTypes("Session", "@quati/schema/session", Session),
  ...namespaceTypes("SessionAsset", "@quati/schema/session-asset", SessionAsset),
  ...namespaceTypes("SessionContextUsage", "@quati/schema/session-context-usage", SessionContextUsage),
  ...namespaceTypes("SessionMessage", "@quati/schema/session-message", SessionMessage),
  ...namespaceTypes("SessionInbox", "@quati/schema/session-inbox", SessionInbox),
  ...namespaceTypes("Shell", "@quati/schema/shell", Shell),
  ...namespaceTypes("Skill", "@quati/schema/skill", Skill),
  ...namespaceTypes("Snapshot", "@quati/schema/snapshot", Snapshot),
  ...namespaceTypes("UsageLimits", "@quati/schema/usage-limits", UsageLimits),
  ...namespaceTypes("Vcs", "@quati/schema/vcs", Vcs),
  ...namespaceTypes("WebSearch", "@quati/schema/websearch", WebSearch),
  ...namespaceTypes("Workspace", "@quati/schema/workspace", Workspace),
  typeReference("Prompt", "@quati/schema/prompt", Prompt),
  typeReference("PromptMention", "@quati/schema/prompt", PromptMention),
  typeReference("FileAttachment", "@quati/schema/prompt", FileAttachment),
  typeReference("AgentAttachment", "@quati/schema/prompt", AgentAttachment),
  typeReference("AbsolutePath", "@quati/schema/schema", AbsolutePath),
  typeReference("RelativePath", "@quati/schema/schema", RelativePath),
]

await Effect.runPromise(
  Effect.all(
    [
      write(
        emitPromise(promiseContract, {
          mutableOutputs: true,
        }),
        fileURLToPath(new URL("../src/promise/generated", import.meta.url)),
      ),
      write(
        emitEffectImported(effectContract, {
          module: "../../contract",
          api: "ClientApi",
          shapeModule: "../api/api.js",
        }),
        fileURLToPath(new URL("../src/effect/generated", import.meta.url)),
      ),
      write(
        emitEffectShape(effectContract, {
          typeReferences: effectTypeReferences,
          outputTypes: {
            "event.subscribe": {
              name: "QuatiEvent",
              import: 'import type { QuatiEvent } from "@quati/protocol/groups/event"',
            },
          },
        }),
        fileURLToPath(new URL("../src/effect/api", import.meta.url)),
      ),
    ],
    { concurrency: 3, discard: true },
  ).pipe(Effect.provide(NodeFileSystem.layer)),
)

function namespaceTypes(namespace: string, module: string, values: object) {
  return Object.entries(values).flatMap(([name, schema]) =>
    Schema.isSchema(schema) ? [typeReference(`${namespace}.${name}`, module, schema)] : [],
  )
}

function typeReference(name: string, module: string, schema: Schema.Top) {
  return {
    schema,
    name,
    import: `import type { ${name.split(".")[0]} } from ${JSON.stringify(module)}`,
  }
}
