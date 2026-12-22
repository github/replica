/** Erases review comment text once its 24-hour Undo has ended. */
export async function purgeDeletedReviewComments(): Promise<void> {
  const [{ prisma }, { purgeExpiredReviewComments }] = await Promise.all([
    import("../../integrations/prisma/index.ts"),
    import("../../repositories/review-comments/purge-expired-review-comments/index.ts"),
  ])
  await purgeExpiredReviewComments(prisma, new Date())
}
