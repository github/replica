import { z } from "zod"

import {
  clearAnalyticsJob,
  createAnalyticsJobProcessors,
  recoverAnalyticsJob,
} from "../domains/analytics/create-job-processors/index.ts"
import { getGitHubWorkflowRunJobDefinition } from "../domains/github-builds/get-github-workflow-run-job-definition/index.ts"
import { createConfiguredDecisionModelJobProcessors } from "../domains/decision-model/create-configured-decision-model-job-processors/index.ts"
import { recoverDecisionTrainingJobs } from "../domains/decision-model/jobs/recover-decision-training.ts"
import {
  reconcileRuntimeDeletionsJob,
  reconcileRuntimeDeletionsSchedule,
} from "../domains/decision-model/jobs/reconcile-runtime-deletions.ts"
import { createLearningJobProcessors } from "../domains/learning/create-learning-job-processors/index.ts"
import { scheduledMaintenancePriority } from "../domains/learning/jobs/priorities.ts"
import { proposeLearningUpdatesJob } from "../domains/learning/jobs/propose-learning-updates.ts"
import { recoverLearningRunsJob } from "../domains/learning/jobs/recover-learning-runs.ts"
import { scheduleLearningRunsJob } from "../domains/learning/jobs/schedule-learning-runs.ts"
import { getLocalBuildJobDefinition } from "../domains/local-builds/get-local-build-job-definition/index.ts"
import { readPrivatePreviewWriterSettings } from "../domains/private-preview/read-writer-settings/index.ts"
import { PublicShareExportError } from "../domains/public-sharing/errors.ts"
import { deletePublicShareExportsJob as deletePublicShareExportsDefinition } from "../domains/public-sharing/jobs/delete-public-share-exports.ts"
import { exportPublicShareJob } from "../domains/public-sharing/jobs/export-public-share.ts"
import { purgeDeletedReviewCommentsJob } from "../domains/review-comments/jobs/purge-deleted-review-comments.ts"
import { recoverPublicShareExportsJob as recoverPublicShareExportsDefinition } from "../domains/public-sharing/jobs/recover-public-share-exports.ts"
import { createJobProcessor } from "../integrations/bullmq/create-job-processor/index.ts"
import type {
  JobDefinition,
  JobProcessor,
  JobQueueName,
  JobScheduleRepeat,
} from "../integrations/bullmq/types.ts"
import { logger } from "../integrations/pino/index.ts"
import { deletePublicShareExportsJob } from "./delete-public-share-exports/index.ts"
import { discoverGitHubWorkflowRunsJob } from "./discover-github-workflow-runs/index.ts"
import { exportPublicShare } from "./export-public-share/index.ts"
import { purgeDeletedReviewComments } from "./purge-deleted-review-comments/index.ts"
import { importGitHubWorkflowRunJob } from "./import-github-workflow-run/index.ts"
import { recoverGitHubWebhookDeliveriesJob } from "./recover-github-webhook-deliveries/index.ts"
import { reconcileGitHubInstallation } from "./reconcile-github-installation/index.ts"
import { recoverPublicShareExportsJob } from "./recover-public-share-exports/index.ts"
import { retryGitHubBuildsAwaitingImport } from "./retry-github-builds-awaiting-import/index.ts"

const learning = createLearningJobProcessors(process.env, logger)
const analytics = createAnalyticsJobProcessors(process.env, logger)
const decision = createConfiguredDecisionModelJobProcessors(process.env, logger)
const decisionConfigured =
  Boolean(process.env.REPLICA_DECISION_RUNTIME_URL) &&
  process.env.REPLICA_DECISION_RUNTIME_AUTHENTICATION === "environment-token" &&
  Boolean(process.env.REPLICA_DECISION_RUNTIME_TOKEN)

const githubInstallationReconciliation: JobDefinition<Record<string, never>> = {
  name: "reconcile-github-installation",
  schema: z.object({}).strict(),
  options: {
    attempts: 3,
    backoff: { type: "exponential", delay: 60_000 },
    priority: scheduledMaintenancePriority,
  },
}

const githubBuildImportRetry: JobDefinition<Record<string, never>> = {
  name: "retry-github-builds-awaiting-import",
  schema: z.object({}).strict(),
  options: { attempts: 3, backoff: { type: "exponential", delay: 60_000 } },
}

const githubWorkflowRunDiscovery: JobDefinition<Record<string, never>> = {
  name: "discover-github-workflow-runs",
  schema: z.object({}).strict(),
  options: { attempts: 3, backoff: { type: "exponential", delay: 60_000 } },
}

// Runs every minute, so a failed run waits for the next one instead of retrying.
const githubWebhookRecovery: JobDefinition<Record<string, never>> = {
  name: "recover-github-webhook-deliveries",
  schema: z.object({}).strict(),
  options: { attempts: 1 },
}

const jobProcessors: Record<JobQueueName, JobProcessor[]> = {
  "on-demand": [
    analytics.deliver,
    ...(decisionConfigured ? [decision.run] : []),
    learning.run,
    learning.redact,
    learning.deleteScreenshots,
    createJobProcessor(getLocalBuildJobDefinition(), async () => {
      const { runLocalBuilds } = await import("../scripts/run-local-builds/index.ts")
      return await runLocalBuilds()
    }),
    createJobProcessor(
      exportPublicShareJob,
      exportPublicShare,
      (error) => !(error instanceof PublicShareExportError && error.permanent),
    ),
  ],
  scheduled: [
    analytics.recover,
    analytics.clear,
    learning.scheduledRun,
    decision.recover,
    decision.reconcileDeletions,
    learning.recover,
    learning.schedule,
    learning.score,
    learning.proposeUpdates,
    learning.proposeUpdate,
    createJobProcessor(githubInstallationReconciliation, reconcileGitHubInstallation),
    createJobProcessor(githubBuildImportRetry, retryGitHubBuildsAwaitingImport),
    createJobProcessor(githubWorkflowRunDiscovery, discoverGitHubWorkflowRunsJob),
    createJobProcessor(githubWebhookRecovery, recoverGitHubWebhookDeliveriesJob),
    createJobProcessor(recoverPublicShareExportsDefinition, recoverPublicShareExportsJob),
    createJobProcessor(deletePublicShareExportsDefinition, deletePublicShareExportsJob),
    createJobProcessor(purgeDeletedReviewCommentsJob, purgeDeletedReviewComments),
  ],
}

export function getJobProcessors(name: JobQueueName): JobProcessor[] {
  if (name === "scheduled") return jobProcessors.scheduled
  const preview = readPrivatePreviewWriterSettings(process.env)
  return [
    ...jobProcessors["on-demand"],
    createJobProcessor(getGitHubWorkflowRunJobDefinition(), (job) =>
      importGitHubWorkflowRunJob(job, preview),
    ),
  ]
}

export const jobSchedules: {
  id: string
  definition: JobDefinition<unknown>
  payload: unknown
  repeat: JobScheduleRepeat
}[] = [
  {
    id: "decision-training-recovery",
    definition: recoverDecisionTrainingJobs,
    payload: {},
    repeat: { every: 60_000 },
  },
  {
    id: "analytics-delivery-recovery",
    definition: recoverAnalyticsJob,
    payload: {},
    repeat: { every: 60_000 },
  },
  {
    id: "analytics-event-retention",
    definition: clearAnalyticsJob,
    payload: {},
    repeat: { every: 60 * 60_000 },
  },
  {
    ...reconcileRuntimeDeletionsSchedule,
    definition: reconcileRuntimeDeletionsJob,
  },
  {
    id: "learning-run-recovery",
    definition: recoverLearningRunsJob,
    payload: {},
    repeat: { every: 60_000 },
  },
  {
    id: "learning-run-daily",
    definition: scheduleLearningRunsJob,
    payload: {},
    repeat: { pattern: "0 2 * * *", tz: "UTC" },
  },
  {
    id: "learning-update-daily",
    definition: proposeLearningUpdatesJob,
    payload: {},
    repeat: { pattern: "0 3 * * *", tz: "UTC" },
  },
  {
    id: "github-installation-reconciliation",
    definition: githubInstallationReconciliation,
    payload: {},
    repeat: { every: 15 * 60 * 1_000 },
  },
  {
    id: "github-build-import-retry",
    definition: githubBuildImportRetry,
    payload: {},
    repeat: { every: 5 * 60 * 1_000 },
  },
  {
    id: "github-workflow-run-discovery",
    definition: githubWorkflowRunDiscovery,
    payload: {},
    repeat: { every: 5 * 60 * 1_000 },
  },
  {
    id: "github-webhook-recovery",
    definition: githubWebhookRecovery,
    payload: {},
    repeat: { every: 60_000 },
  },
  {
    id: "public-share-export-recovery",
    definition: recoverPublicShareExportsDefinition,
    payload: {},
    repeat: { every: 60_000 },
  },
  {
    id: "public-share-export-deletion",
    definition: deletePublicShareExportsDefinition,
    payload: {},
    repeat: { every: 15 * 60_000 },
  },
  {
    id: "review-comment-purge",
    definition: purgeDeletedReviewCommentsJob,
    payload: {},
    repeat: { every: 15 * 60_000 },
  },
]
