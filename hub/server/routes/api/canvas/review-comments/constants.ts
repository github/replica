import { z } from "zod"

import { reviewReactionContents } from "../../../../domains/review-comments/types.ts"
import { readIsoMicroseconds } from "../../../../utils/read-iso-microseconds/index.ts"

export const recordParameter = z.coerce.number().int().positive().max(2_147_483_647)
const version = z.number().int().positive().max(2_147_483_647)
export const reaction = z.enum(reviewReactionContents)
const pageSize = z.coerce.number().int().min(1).max(200).default(200)
const cursorText = z.string().min(1).max(4096)
export const feedQuery = z.strictObject({
  improvement_notes: z.enum(["exclude", "include", "only"]).default("exclude"),
  cursor: cursorText.optional(),
})
export const threadQuery = z.strictObject({ pageSize, cursor: cursorText.optional() })
// The extension sends up to six fractional digits; more could not be compared exactly.
const instant = z.iso.datetime({ offset: true }).regex(/^[^.]+(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/)
export const summaryQuery = z
  .strictObject({
    resolution: z.enum(["all", "unresolved", "resolved"]).default("all"),
    from: instant.optional(),
    to: instant.optional(),
    pageSize,
    cursor: cursorText.optional(),
  })
  .refine(({ from, to }) => !from || !to || readIsoMicroseconds(from) < readIsoMicroseconds(to))
export const candidateQuery = z.strictObject({
  q: z
    .string()
    .regex(/^[A-Za-z0-9_-]{0,39}$/)
    .default(""),
})
export const createBody = z.strictObject({
  review_comment: z.strictObject({
    build_number: z.number().int().positive().max(2_147_483_647),
    body: z.unknown(),
    anchor: z.unknown(),
  }),
})
export const messageBody = z.strictObject({ review_comment: z.strictObject({ body: z.unknown() }) })
export const reactionAdd = z.strictObject({
  review_comment_reaction: z.strictObject({ content: reaction, activity_version: version }),
})
export const reactionRemove = z.strictObject({
  review_comment_reaction: z.strictObject({ activity_version: version }),
})
export const reactionRemoveQuery = z
  .strictObject({ activity_version: z.coerce.number().pipe(version) })
  .transform((value) => ({ review_comment_reaction: value }))
export const readBody = z.strictObject({
  review_thread_read: z.strictObject({ activity_version: version }),
})
export const responseLimit = 60 * 1024
