import { Worktree } from "@quati/schema/worktree"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { Project } from "@quati/schema/project"
import { ProjectNotFoundError } from "../errors.js"

const root = "/api/worktree"

export class WorktreeError extends Schema.TaggedError<WorktreeError>()(
  "WorktreeError",
  {
    name: Schema.Literal("WorktreeError"),
    data: Schema.Struct({
      message: Schema.String,
      forceRequired: Schema.optional(Schema.Boolean),
    }),
  },
  { httpApiStatus: 400 },
) {}

export const WorktreeGroup = HttpApiGroup.make("server.worktree")
  .add(
    HttpApiEndpoint.get("worktree.list", root, {
      query: Schema.Struct({ projectID: Project.ID }),
      success: Worktree.List,
      error: ProjectNotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "worktree.list",
        summary: "List worktrees",
        description:
          "Return the project's saved worktree inventory without loading configuration or running discovery.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("worktree.create", root, {
      payload: Worktree.CreateInput,
      success: Worktree.Info,
      error: [WorktreeError, ProjectNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "worktree.create",
        summary: "Create worktree",
        description:
          "Load the project's canonical configuration, create a local worktree using its selected strategy, then run the project's setup script.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("worktree.remove", root, {
      payload: Worktree.RemoveInput,
      success: HttpApiSchema.NoContent,
      error: [WorktreeError, ProjectNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "worktree.remove",
        summary: "Remove worktree",
        description:
          "Load the project's canonical configuration and remove a saved worktree using its recorded strategy.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("worktree.refresh", `${root}/refresh`, {
      payload: Schema.Struct({ projectID: Project.ID }),
      success: HttpApiSchema.NoContent,
      error: [WorktreeError, ProjectNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "worktree.refresh",
        summary: "Refresh worktrees",
        description:
          "Load the project's canonical configuration, discover worktrees across known checkout roots using all available strategies, and reconcile saved state.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("worktree.cleanup.get", "/api/experimental/worktree/cleanup", {
      success: Worktree.CleanupSettings,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.worktree.cleanup.get",
        summary: "Get worktree cleanup settings",
        description:
          "Experimental: may change without compatibility guarantees. Return when Quati deletes unused worktrees by itself.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("worktree.cleanup.update", "/api/experimental/worktree/cleanup", {
      payload: Worktree.CleanupSettings,
      success: Worktree.CleanupSettings,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.worktree.cleanup.update",
        summary: "Update worktree cleanup settings",
        description:
          "Experimental: may change without compatibility guarantees. Choose when Quati deletes unused worktrees by itself. It only deletes git worktrees Quati created in the project's worktree folder, and keeps those with uncommitted changes, commits on no branch, or active or paused automations.",
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "worktree", description: "Project-based worktree management routes." }))
