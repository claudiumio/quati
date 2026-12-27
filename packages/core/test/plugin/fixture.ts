import { Agent } from "@quati/core/agent"
import { App } from "@quati/core/app"
import { Artifact } from "@quati/core/artifact"
import { BlobStore } from "@quati/core/blob-store"
import { AISDK } from "@quati/core/aisdk"
import { Automation } from "@quati/core/automation"
import { Command } from "@quati/core/command"
import { Config } from "@quati/core/config"
import { Credential } from "@quati/core/credential"
import { Database } from "@quati/core/database/database"
import { aiHttpClient } from "@quati/core/effect/app-node-platform"
import { Environment } from "@quati/core/environment/index"
import { FileAccess } from "@quati/core/file-access"
import { Flag } from "@quati/core/flag"
import { LayerNodePlatform } from "@quati/util/effect/app-node-platform"
import { AppProcess } from "@quati/util/process"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Bus } from "@quati/core/bus"
import { FileSystem } from "@quati/core/filesystem"
import { FSUtil } from "@quati/util/fs-util"
import { Global } from "@quati/util/global"
import { Form } from "@quati/core/form"
import { Generate } from "@quati/core/generate"
import { InstructionDiscovery } from "@quati/core/instruction-discovery"
import { Identity } from "@quati/core/identity"
import { Integration } from "@quati/core/integration"
import { Job } from "@quati/core/job"
import { KV } from "@quati/core/kv"
import { Location } from "@quati/core/location"
import { Machines } from "@quati/core/machine/machines"
import { Mcp } from "@quati/core/mcp/index"
import { Model } from "@quati/core/model"
import { ModelsDev } from "@quati/core/models-dev"
import { Npm } from "@quati/util/npm"
import { Plugin } from "@quati/core/plugin"
import { PluginHooks } from "@quati/core/plugin/hooks"
import { ClaudeWebSearch } from "@quati/core/plugin/provider/claude-agent/claude/websearch"
import { ProviderRefresh } from "@quati/core/plugin/provider/refresh"
import { Provider } from "@quati/core/provider"
import { PushList } from "@quati/core/push/list"
import { PushSender } from "@quati/core/push/sender"
import { Session } from "@quati/core/session"
import { SessionInbox } from "@quati/core/session/inbox"
import { SessionRunnerModel } from "@quati/core/session/runner/model"
import { SharedCache } from "@quati/core/shared-cache"
import { InstructionEntry } from "@quati/core/session/instruction-entry"
import { PersistentPty } from "@quati/core/persistent-pty"
import { LocationServiceMap } from "@quati/core/location-service-map"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Permission } from "@quati/core/permission"
import { Reference } from "@quati/core/reference"
import { Rpc } from "@quati/core/rpc"
import { Skill } from "@quati/core/skill"
import { SkillDiscovery } from "@quati/core/skill/discovery"
import { Watcher } from "@quati/core/filesystem/watcher"
import { Tool } from "@quati/core/tool"
import { Vcs } from "@quati/core/vcs"
import { VideoGeneration } from "@quati/core/video-generation"
import { WebSearch } from "@quati/core/websearch"
import { Worktree } from "@quati/core/worktree"
import { WorktreeStrategies } from "@quati/core/worktree/strategies"
import { Effect, Layer } from "effect"
import { tempLocationLayer } from "../fixture/location"
import { emptyMcpLayer } from "../fixture/mcp"
import { offlineModels } from "../fixture/models"

const npmLayer = Layer.succeed(
  Npm.Service,
  Npm.Service.of({
    add: (name) => Effect.succeed({ directory: "", name }),
    resolve: (name) => Effect.succeed({ directory: "", name }),
    check: () => Effect.succeed(false),
    update: (name) => Effect.succeed({ directory: "", name }),
    follows: () => Effect.succeed(false),
    reject: () => Effect.succeed(false),
    which: () => Effect.undefined,
  }),
)

const generateLayer = Layer.succeed(
  Generate.Service,
  Generate.Service.of({
    text: () => Effect.succeed(""),
    speech: () => Effect.die("unused"),
    image: () => Effect.die("unused"),
    decisions: () => Effect.die("unused"),
    transcription: () => Effect.die("unused"),
    video: {
      start: () => Effect.die("unused"),
      status: () => Effect.die("unused"),
      result: () => Effect.die("unused"),
      cancel: () => Effect.die("unused"),
    },
  }),
)

const configLayer = Config.testLayer()

const permissionLayer = Layer.succeed(
  Permission.Service,
  Permission.Service.of({
    close: Effect.void,
    ask: (input) => Effect.succeed({ id: input.id ?? Permission.ID.create(), effect: "ask" }),
    assert: () => Effect.void,
    assertNotDenied: () => Effect.void,
    allows: () => Effect.succeed(false),
    reply: () => Effect.void,
    get: () => Effect.succeed(undefined),
    forSession: () => Effect.succeed([]),
    list: () => Effect.succeed([]),
    nested: () => Effect.void,
  }),
)

export const makePluginTestLayer = (
  permission = permissionLayer,
  generate = generateLayer,
  replacements: LayerNode.Replacements = [],
) =>
  AppNodeBuilder.build(
    LayerNode.group([
      App.node,
      AppProcess.node,
      FileSystem.node,
      FSUtil.node,
      Location.node,
      Npm.node,
      Credential.node,
      Config.node,
      Flag.node,
      Database.node,
      Environment.node,
      FileAccess.node,
      Global.node,
      Bus.node,
      Form.node,
      Generate.node,
      LayerNodePlatform.httpClient,
      aiHttpClient,
      Plugin.node,
      ProviderRefresh.node,
      Agent.node,
      Artifact.node,
      AISDK.node,
      Automation.node,
      BlobStore.node,
      ClaudeWebSearch.node,
      Provider.node,
      Model.node,
      ModelsDev.node,
      Command.node,
      InstructionDiscovery.node,
      Identity.node,
      Integration.node,
      Job.node,
      KV.node,
      Machines.node,
      Mcp.node,
      SessionInbox.node,
      Session.node,
      SessionRunnerModel.node,
      SharedCache.node,
      InstructionEntry.node,
      PersistentPty.node,
      LocationServiceMap.node,
      Permission.node,
      PluginHooks.node,
      PushList.node,
      PushSender.node,
      Reference.node,
      Rpc.node,
      Skill.node,
      SkillDiscovery.node,
      Tool.node,
      Vcs.node,
      VideoGeneration.node,
      Watcher.node,
      WebSearch.node,
      Worktree.node,
      WorktreeStrategies.node,
    ]),
    [
      Location.node.replace(tempLocationLayer),
      Npm.node.replace(npmLayer),
      Config.node.replace(configLayer),
      Mcp.node.replace(emptyMcpLayer),
      Generate.node.replace(generate),
      Permission.node.replace(permission),
      offlineModels,
      ...replacements,
    ],
  ).pipe(Layer.provideMerge(configLayer))

export const PluginTestLayer = makePluginTestLayer()
