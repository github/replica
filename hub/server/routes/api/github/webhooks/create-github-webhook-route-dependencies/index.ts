import type { GitHubWorkflowRunJob } from "../../../../../domains/github-builds/get-github-workflow-run-job-definition/index.ts"
import { revokeGitHubRepositoryAccess } from "../../../../../domains/admission/revoke-github-repository-access/index.ts"
import { completeGitHubWebhookDelivery } from "../../../../../domains/github-webhooks/complete-github-webhook-delivery/index.ts"
import { recordGitHubBranchDeletion } from "../../../../../domains/prototypes/record-github-branch-deletion/index.ts"
import { prisma } from "../../../../../integrations/prisma/index.ts"
import { claimGitHubWebhookDelivery } from "../../../../../repositories/github-webhook-deliveries/claim-github-webhook-delivery/index.ts"
import { findConnectedGitHubRepository } from "../../../../../repositories/repository-access/find-connected-github-repository/index.ts"
import type { GitHubWebhookRouteDependencies } from "../types.ts"
import {
  branchDeletionEvent,
  installationEvent,
  installationRepositoriesEvent,
  installationTargetEvent,
  memberEvent,
  membershipEvent,
  organizationEvent,
  pushEvent,
  repositoryEvent,
  teamDeletedEvent,
  teamRepositoryEvent,
  teamRepositoryPermissionEvent,
  webhookAction,
  workflowJobEvent,
  workflowRunEvent,
} from "./constants.ts"

/**
 * Repositories are marked disconnected rather than deleted so their Builds and
 * reviews are kept if access returns.
 */
export function createGitHubWebhookRouteDependencies(input: {
  webhookSecret: string
  installationId: string
  provider: { configurationDigest: string; revision: number }
  syncRepositories: () => Promise<unknown>
  /** Keeps queued or active work; a redelivery can retry finished work. Imports are idempotent. */
  enqueueWorkflowRunImport?: (job: GitHubWorkflowRunJob, key: string) => Promise<unknown>
}): GitHubWebhookRouteDependencies {
  let active: Promise<void> | undefined
  let queued: Promise<void> | undefined

  function startRefresh() {
    const refresh = Promise.resolve().then(async () => {
      await input.syncRepositories()
    })
    active = refresh
    function finish() {
      if (active === refresh && !queued) active = undefined
    }
    void refresh.then(finish, finish)
    return refresh
  }

  async function syncRepositories() {
    if (!active) {
      await startRefresh()
    } else {
      function startQueuedRefresh() {
        queued = undefined
        return startRefresh()
      }
      queued ??= active.then(startQueuedRefresh, startQueuedRefresh)
      await queued
    }
    return true
  }
  return {
    installationId: input.installationId,
    webhookSecret: input.webhookSecret,
    async handleEvent(name, payload, delivery) {
      const receipt = { ...delivery, event: name }
      if (name === "delete" || name === "push") {
        let branchName: string | undefined
        let githubRepositoryId: number
        let deletedHeadSha: string | undefined
        if (name === "delete") {
          const event = branchDeletionEvent.safeParse(payload)
          if (!event.success) return false
          githubRepositoryId = event.data.repository.id
          if (event.data.ref_type === "branch") branchName = event.data.ref
        } else {
          const event = pushEvent.safeParse(payload)
          if (!event.success) return false
          githubRepositoryId = event.data.repository.id
          if (event.data.deleted && event.data.ref.startsWith("refs/heads/")) {
            branchName = event.data.ref.slice("refs/heads/".length)
            if (!branchName) return false
            const { before } = event.data
            if (typeof before === "string" && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(before)) {
              deletedHeadSha = before
            }
          }
        }
        if (!branchName) {
          // Acknowledge unrelated pushes and tag deletions so recovery need not resend them.
          await claimGitHubWebhookDelivery(prisma, receipt)
          return true
        }
        await recordGitHubBranchDeletion(prisma, {
          githubRepositoryId,
          branchName,
          deletedHeadSha,
          delivery: receipt,
        })
        return true
      }
      const action = webhookAction.safeParse(payload)
      if (!action.success) {
        if (name === "membership" || name === "team") {
          throw new Error("Invalid GitHub team webhook event.")
        }
        return false
      }
      if (name === "workflow_run" || name === "workflow_job") {
        if (!input.enqueueWorkflowRunImport) return false
        let job: GitHubWorkflowRunJob
        if (name === "workflow_run") {
          const event = workflowRunEvent.safeParse(payload)
          if (!event.success) return false
          job = { githubRepositoryId: event.data.repository.id, runId: event.data.workflow_run.id }
        } else {
          // Job events let the dist import as soon as its job ends, before screenshots finish.
          const event = workflowJobEvent.safeParse(payload)
          if (!event.success) return false
          job = {
            githubRepositoryId: event.data.repository.id,
            runId: event.data.workflow_job.run_id,
          }
        }
        if (!(await findConnectedGitHubRepository(prisma, job.githubRepositoryId))) return false
        // The worker reads GitHub and selection; intake must acknowledge without provider calls.
        // Enqueue before recording receipt so a failed enqueue can be redelivered.
        // Do not skip claimed deliveries: a manual redelivery can retry finished work.
        await input.enqueueWorkflowRunImport(job, delivery.id)
        await claimGitHubWebhookDelivery(prisma, receipt)
        return true
      }
      if (name === "installation_target") {
        const event = installationTargetEvent.safeParse(payload)
        if (!event.success) return false
        // Repository names include the account login; reload them by immutable GitHub ID.
        await syncRepositories()
        await completeGitHubWebhookDelivery(prisma, receipt)
        return true
      }
      if (name === "repository") {
        const event = repositoryEvent.safeParse(payload)
        if (!event.success) {
          if (["deleted", "transferred", "publicized", "privatized"].includes(action.data.action)) {
            throw new Error("Invalid GitHub repository access change event.")
          }
          return false
        }
        const change = event.data.action
        if (["deleted", "transferred", "publicized", "privatized"].includes(change)) {
          await revokeGitHubRepositoryAccess(
            prisma,
            {
              delivery: receipt,
              disconnect: change === "deleted" || change === "transferred",
              githubRepositoryIds: [event.data.repository.id],
              syncAfterRevocation: change !== "deleted",
            },
            input.provider,
          )
        }
        if (change === "deleted") return true
        // A transfer can retain installation access, but cached user grants must be refreshed.
        await syncRepositories()
        await completeGitHubWebhookDelivery(prisma, receipt)
        return true
      }
      if (name === "installation") {
        const event = installationEvent.safeParse(payload)
        if (!event.success) return false
        if (event.data.action === "unsuspend") return syncRepositories()
        await revokeGitHubRepositoryAccess(
          prisma,
          { delivery: receipt, disconnect: true, githubRepositoryIds: "all" },
          input.provider,
        )
        return true
      }
      if (name === "installation_repositories") {
        const event = installationRepositoriesEvent.safeParse(payload)
        if (!event.success) {
          if (action.data.action === "removed") {
            throw new Error("Invalid GitHub installation repository removal event.")
          }
          return false
        }
        // The added payload omits default branches, so read the full list instead.
        if (event.data.action === "added") return syncRepositories()
        if (!event.data.repositories_removed) {
          throw new Error("Invalid GitHub installation repository removal event.")
        }
        await revokeGitHubRepositoryAccess(
          prisma,
          {
            delivery: receipt,
            disconnect: true,
            githubRepositoryIds: event.data.repositories_removed.map((repository) => repository.id),
          },
          input.provider,
        )
        return true
      }
      if (name === "member") {
        if (action.data.action !== "edited" && action.data.action !== "removed") return false
        const event = memberEvent.parse(payload)
        await revokeGitHubRepositoryAccess(
          prisma,
          {
            delivery: receipt,
            disconnect: false,
            githubRepositoryIds: [event.repository.id],
            githubUserId: event.member.id,
          },
          input.provider,
        )
        return true
      }
      if (name === "organization") {
        if (action.data.action !== "member_removed") return false
        const event = organizationEvent.parse(payload)
        await revokeGitHubRepositoryAccess(
          prisma,
          {
            delivery: receipt,
            disconnect: false,
            githubRepositoryIds: "all",
            githubUserId: event.membership.user.id,
          },
          input.provider,
        )
        return true
      }
      if (name === "membership" || name === "team") {
        if (name === "membership" && action.data.action === "removed") {
          const event = membershipEvent.parse(payload)
          if (event.scope !== "team") return false
          await revokeGitHubRepositoryAccess(
            prisma,
            {
              delivery: receipt,
              disconnect: false,
              githubRepositoryIds: "all",
              ...(event.member ? { githubUserId: event.member.id } : {}),
            },
            input.provider,
          )
          return true
        }
        if (name === "team" && action.data.action === "removed_from_repository") {
          const event = teamRepositoryEvent.parse(payload)
          const repositoryId = event.repository?.id
          await revokeGitHubRepositoryAccess(
            prisma,
            {
              delivery: receipt,
              disconnect: false,
              githubRepositoryIds:
                repositoryId === null || repositoryId === undefined ? "all" : [repositoryId],
            },
            input.provider,
          )
          return true
        }
        if (name === "team" && action.data.action === "edited") {
          const event = teamRepositoryPermissionEvent.safeParse(payload)
          if (!event.success) return false
          await revokeGitHubRepositoryAccess(
            prisma,
            {
              delivery: receipt,
              disconnect: false,
              githubRepositoryIds: [event.data.repository.id],
            },
            input.provider,
          )
          return true
        }
        if (name === "team" && action.data.action === "deleted") {
          teamDeletedEvent.parse(payload)
          await revokeGitHubRepositoryAccess(
            prisma,
            { delivery: receipt, disconnect: false, githubRepositoryIds: "all" },
            input.provider,
          )
          return true
        }
      }
      return false
    },
  }
}
