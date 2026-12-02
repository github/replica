import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { LearningScoreTrigger } from "../../../generated/prisma/enums.ts"

/** The state of one used learning's earlier scoring attempt for a trigger, or null. */
export function findLearningEvaluationRun(
  database: Pick<PrismaClient, "learningEvaluationRun">,
  input: { repositoryId: string; usedLearningId: string; trigger: LearningScoreTrigger },
) {
  return database.learningEvaluationRun.findUnique({
    where: { repositoryId_usedLearningId_trigger: input },
    select: { state: true },
  })
}
