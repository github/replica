import { z } from "zod"

import type { JobDefinition } from "../../../integrations/bullmq/types.ts"

// Runs hourly, so revoked and expired exports lose their copied files within a few hours.
export const deletePublicShareExportsJob: JobDefinition<Record<string, never>> = {
  name: "public-share.delete-exports",
  schema: z.object({}).strict(),
  options: { attempts: 1 },
}
