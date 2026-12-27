// TODO: Keep additional network capabilities inside Schema and Protocol as the client grows; /effect must never import
// Core or Server. Preserve these datatype exports so internal model reorganizations do not require caller migrations.
import type { Effect } from "effect"
import type { Quati } from "./client.js"

export * from "./generated/index"
export { Quati } from "./client.js"
export type {
  AgentApi,
  AppApi,
  CommandApi,
  ConfigApi,
  EventApi,
  IntegrationApi,
  ModelApi,
  PluginApi,
  ProviderApi,
  ReferenceApi,
  RpcApi,
  RpcClient,
  WebSearchApi,
  SessionApi,
  SkillApi,
} from "./api.js"
export { Agent } from "@quati/schema/agent"
export { Command } from "@quati/schema/command"
export { Config } from "@quati/schema/config"
export { Credential } from "@quati/schema/credential"
export { Event } from "@quati/schema/event"
export { EventLog } from "@quati/schema/event-log"
export { FileSystem } from "@quati/schema/filesystem"
export { Form } from "@quati/schema/form"
export { Integration } from "@quati/schema/integration"
export { Location } from "@quati/schema/location"
export { Model } from "@quati/schema/model"
export { Permission } from "@quati/schema/permission"
export { PermissionSaved } from "@quati/schema/permission-saved"
export { Project } from "@quati/schema/project"
export { Worktree } from "@quati/schema/worktree"
export { Vcs } from "@quati/schema/vcs"
export { Provider } from "@quati/schema/provider"
export { Pty } from "@quati/schema/pty"
export { Question } from "@quati/schema/question"
export { Reference } from "@quati/schema/reference"
export { WebSearch } from "@quati/schema/websearch"
export { AbsolutePath, RelativePath } from "@quati/schema/schema"
export { Session } from "@quati/schema/session"
export { SessionInbox } from "@quati/schema/session-inbox"
export { SessionMessage } from "@quati/schema/session-message"
export { Skill } from "@quati/schema/skill"
export { Prompt } from "@quati/schema/prompt"
export { PromptInput } from "@quati/schema/prompt-input"
export type { QuatiEvent } from "@quati/protocol/groups/event"
export type QuatiClient = Effect.Success<ReturnType<typeof Quati.make>>
