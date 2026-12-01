import { enqueueRecoverableJob } from "../../../integrations/bullmq/enqueue-recoverable-job/index.ts"
import type { JobQueue } from "../../../integrations/bullmq/types.ts"
import {
  getGitHubWorkflowRunJobDefinition,
  type GitHubWorkflowRunJob,
} from "../get-github-workflow-run-job-definition/index.ts"

/**
 * Each delivery gets its own job, so an event arriving while an earlier import of the
 * same run is active still triggers a later pass. A manual redelivery reuses the delivery
 * ID, so a finished or exhausted job for it is retried. Imports are idempotent per run.
 */
export async function enqueueGitHubWorkflowRunImport(
  queue: JobQueue,
  job: GitHubWorkflowRunJob,
  deliveryId: string,
) {
  await enqueueRecoverableJob(
    queue,
    getGitHubWorkflowRunJobDefinition(),
    job,
    `github-workflow-run-${deliveryId}`,
  )
}
