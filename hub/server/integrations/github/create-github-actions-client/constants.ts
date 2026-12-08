import { z } from "zod"

export const maximumPrototypeFileBytes = 4_096
export const blobSchema = z.looseObject({
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  encoding: z.literal("base64"),
  size: z.number().int().nonnegative(),
  content: z.string(),
})
