import type { Logger } from "pino"

import { createJobQueue } from "../../../integrations/bullmq/create-job-queue/index.ts"
import { enqueueRecoverableJob } from "../../../integrations/bullmq/enqueue-recoverable-job/index.ts"
import { exportPublicShareJob } from "../jobs/export-public-share.ts"

/**
 * Enqueues one link's export work with a stable job ID. A finished or exhausted job is replaced,
 * and a queued or running one is kept, because each run reads the link's latest saved state.
 */
export async function enqueuePublicShareExport(
  connection: { databaseUrl: string; logger: Logger },
  shareLinkIds: readonly string[],
) {
  const queue = createJobQueue({ name: "on-demand", ...connection })
  try {
    for (const shareLinkId of shareLinkIds) {
      await enqueueRecoverableJob(
        queue,
        exportPublicShareJob,
        { shareLinkId },
        `public-share-export-${shareLinkId}`,
      )
    }
  } finally {
    await queue.close()
  }
}
