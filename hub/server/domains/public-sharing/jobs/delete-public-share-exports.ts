import { z } from "zod"

import type { JobDefinition } from "../../../integrations/bullmq/types.ts"

// Runs every 15 minutes, so a failed run waits for the next one instead of retrying.
export const deletePublicShareExportsJob: JobDefinition<Record<string, never>> = {
  name: "public-share.delete-exports",
  schema: z.object({}).strict(),
  options: { attempts: 1 },
}
