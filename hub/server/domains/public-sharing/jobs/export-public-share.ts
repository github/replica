import { z } from "zod"

import type { JobDefinition } from "../../../integrations/bullmq/types.ts"

/** Copies, updates or revokes one export link's storage. Recovery re-enqueues unfinished work. */
export const exportPublicShareJob: JobDefinition<{ shareLinkId: string }> = {
  name: "public-share.export",
  schema: z.object({ shareLinkId: z.uuid() }).strict(),
  options: { attempts: 5, backoff: { type: "exponential", delay: 15_000 } },
}
