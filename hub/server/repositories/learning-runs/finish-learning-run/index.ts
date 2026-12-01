import { Prisma } from "../../../generated/prisma/client.ts"

export function finishLearningRun(
  database: Pick<Prisma.TransactionClient, "learningRun">,
  runId: string,
  input:
    | {
        state: "SUCCEEDED"
        reviewCommentsImported: boolean
        suggestions: number
        suggestionsRemaining: number
        finishedAt: Date
      }
    | {
        state: "FAILED"
        failureCode: string
        failureSummary: string
        finishedAt: Date
      },
) {
  return database.learningRun.updateMany({
    where: { id: runId, state: { in: ["QUEUED", "RUNNING"] } },
    data:
      input.state === "FAILED"
        ? input
        : {
            state: input.state,
            finishedAt: input.finishedAt,
            suggestions: input.suggestions,
            suggestionsRemaining: input.suggestionsRemaining,
            reviewCommentsDue: input.reviewCommentsImported,
            ...(input.reviewCommentsImported
              ? {}
              : { snapshotDigest: null, reviewActivitySnapshot: Prisma.DbNull }),
          },
  })
}
