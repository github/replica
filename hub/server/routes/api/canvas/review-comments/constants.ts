import { z } from "zod"

import { reviewReactionContents } from "../../../../domains/review-comments/types.ts"

export const repositoryParameter = z.string().regex(/^[1-9]\d{0,15}$/)
export const recordParameter = z.coerce.number().int().positive().max(2_147_483_647)
const version = z.number().int().positive().max(2_147_483_647)
export const reaction = z.enum(reviewReactionContents)
const pageSize = z.coerce.number().int().min(1).max(200).default(200)
const cursorText = z.string().min(1).max(4096)
export const feedQuery = z.strictObject({
  improvement_notes: z.literal("exclude").default("exclude"),
  cursor: cursorText.optional(),
})
export const threadQuery = z.strictObject({ pageSize, cursor: cursorText.optional() })
export const summaryQuery = z
  .strictObject({
    resolution: z.enum(["all", "unresolved", "resolved"]).default("all"),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    pageSize,
    cursor: cursorText.optional(),
  })
  .refine(({ from, to }) => !from || !to || Date.parse(from) < Date.parse(to))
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
export const readBody = z.strictObject({
  review_thread_read: z.strictObject({ activity_version: version }),
})
export const responseLimit = 60 * 1024
