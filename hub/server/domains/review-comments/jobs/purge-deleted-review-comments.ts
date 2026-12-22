import { z } from "zod"

// Runs every 15 minutes, so a failed run waits for the next one instead of retrying.
export const purgeDeletedReviewCommentsJob = {
  name: "review-comments.purge-deleted",
  schema: z.object({}).strict(),
  options: { attempts: 1 },
}
