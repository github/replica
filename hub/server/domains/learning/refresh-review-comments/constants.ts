import { z } from "zod"

export const GRANT_LIST_SCHEMA = z.array(
  z
    .object({
      grant: z
        .object({
          id: z.string().min(1),
          sources: z.array(z.string()),
          grantedBy: z.object({ kind: z.string() }).loose(),
        })
        .loose(),
      activePurposes: z.array(z.string()),
      expired: z.boolean(),
    })
    .loose(),
)

export const IMPORT_SCHEMA = z
  .object({ complete: z.boolean(), problems: z.array(z.string()).optional() })
  .loose()
