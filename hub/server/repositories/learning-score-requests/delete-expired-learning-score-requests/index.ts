import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Expires a request only if its last report is old and its commit still has no
 * successful Build in that repository. Built requests may be waiting for budget.
 */
export async function deleteExpiredLearningScoreRequests(
  database: Pick<PrismaClient, "learningScoreRequest">,
  cutoff: Date,
) {
  let cursor: string | undefined
  while (true) {
    const requests = await database.learningScoreRequest.findMany({
      where: {
        createdAt: { lt: cutoff },
        updatedAt: { lt: cutoff },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: 100,
      select: { id: true, revision: true, commitSha: true },
    })
    if (requests.length === 0) return
    cursor = requests.at(-1)!.id
    // Both a new report and a newly successful Build can arrive after the page read.
    // Recheck both in the delete itself, not against an earlier snapshot of the Builds.
    await database.learningScoreRequest.deleteMany({
      where: {
        updatedAt: { lt: cutoff },
        OR: requests.map(({ id, revision, commitSha }) => ({
          id,
          revision,
          repository: {
            prototypes: { none: { builds: { some: { state: "successful", commitSha } } } },
          },
        })),
      },
    })
    if (requests.length < 100) return
  }
}
