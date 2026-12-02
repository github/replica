import { ErrorCode, type JobsOptions } from "bullmq"

import type { JobDefinition, JobQueue } from "../types.ts"
import { enqueueJob } from "../enqueue-job/index.ts"

export async function enqueueRecoverableJob<T>(
  queue: JobQueue,
  definition: JobDefinition<T>,
  payload: T,
  jobId: string,
  options: Pick<JobsOptions, "priority"> = {},
) {
  let existing = await queue.getJob(jobId)
  if (existing) {
    const state = await existing.getState()
    if (state === "unknown") {
      existing = undefined
    } else if (state === "failed" || state === "completed") {
      try {
        // Retry checks the terminal state atomically; removing first can delete another producer's work.
        await existing.retry(state, { resetAttemptsMade: true, resetAttemptsStarted: true })
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !("code" in error) ||
          (error.code !== ErrorCode.JobNotExist && error.code !== ErrorCode.JobNotInState)
        ) {
          throw error
        }
        // Another producer retried it, or retention removed it. Never remove the replacement.
        existing = await queue.getJob(jobId)
      }
    }
    if (existing) {
      if (options.priority !== undefined) {
        const currentState = await existing.getState()
        if (["waiting", "prioritized", "delayed"].includes(currentState)) {
          await existing.changePriority({ priority: options.priority })
        }
      }
      return existing
    }
  }
  return enqueueJob(queue, definition, payload, { jobId, ...options })
}
