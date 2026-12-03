import { z } from "zod"

const githubId = z.number().int().positive()
const team = z.looseObject({ id: githubId })

export const webhookAction = z.looseObject({ action: z.string() })
export const installationEvent = z.looseObject({
  action: z.enum(["deleted", "suspend", "unsuspend"]),
})
export const installationRepositoriesEvent = z.looseObject({
  action: z.enum(["added", "removed"]),
  repositories_removed: z.array(z.looseObject({ id: githubId })).optional(),
})
export const repositoryEvent = z.looseObject({
  action: z.enum([
    "created",
    "deleted",
    "archived",
    "unarchived",
    "edited",
    "renamed",
    "transferred",
    "publicized",
    "privatized",
  ]),
  repository: z.looseObject({ id: githubId }),
})
export const installationTargetEvent = z.looseObject({
  action: z.literal("renamed"),
  account: z.looseObject({ id: githubId }),
})
export const memberEvent = z.looseObject({
  action: z.enum(["edited", "removed"]),
  member: z.looseObject({ id: githubId }),
  repository: z.looseObject({ id: githubId }),
})
export const organizationEvent = z.looseObject({
  action: z.literal("member_removed"),
  membership: z.looseObject({ user: z.looseObject({ id: githubId }) }),
})
export const membershipEvent = z.looseObject({
  action: z.literal("removed"),
  scope: z.string(),
  member: z.looseObject({ id: githubId }).nullable(),
  team,
})
export const teamRepositoryEvent = z.looseObject({
  action: z.literal("removed_from_repository"),
  repository: z.looseObject({ id: githubId.nullish() }).nullish(),
  team,
})
export const workflowRunEvent = z.looseObject({
  action: z.enum(["requested", "in_progress", "completed"]),
  repository: z.looseObject({ id: githubId }),
  workflow_run: z.looseObject({ id: githubId, path: z.string() }),
})
export const workflowJobEvent = z.looseObject({
  action: z.literal("completed"),
  repository: z.looseObject({ id: githubId }),
  workflow_job: z.looseObject({ run_id: githubId }),
})
export const teamRepositoryPermissionEvent = z.looseObject({
  action: z.literal("edited"),
  changes: z.looseObject({ repository: z.looseObject({}) }),
  repository: z.looseObject({ id: githubId }),
  team,
})
export const teamDeletedEvent = z.looseObject({
  action: z.literal("deleted"),
  team,
})
export const branchDeletionEvent = z.looseObject({
  ref_type: z.enum(["branch", "tag"]),
  ref: z.string().min(1).max(255),
  repository: z.looseObject({ id: githubId }),
})
export const pushEvent = z.looseObject({
  deleted: z.boolean(),
  before: z.unknown().optional(),
  ref: z.string().min(1).max(266),
  repository: z.looseObject({ id: githubId }),
})
