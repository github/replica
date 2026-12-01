import { z } from "zod"

import type { JobDefinition } from "../../../integrations/bullmq/types.ts"

// Runs every minute, so a failed run waits for the next one instead of retrying.
export const recoverPublicShareExportsJob: JobDefinition<Record<string, never>> = {
  name: "public-share.recover-exports",
  schema: z.object({}).strict(),
  options: { attempts: 1 },
}
