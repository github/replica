import { z } from "zod"

const jsonObject = z.record(z.string(), z.unknown())

export const noteBody = z.strictObject({
  local_id: z.string(),
  revision: z.number().int().positive().max(2_147_483_647),
  previous_revision: z.number().int().min(0).max(2_147_483_647),
  build_number: z.number().int().positive().max(2_147_483_647).optional(),
  body: z.string().nullable().optional(),
  anchor: jsonObject,
  status: z.string(),
  deleted: z.boolean(),
  // A deletion clears the conversation, so it need not resend it.
  thread: jsonObject.optional(),
})
