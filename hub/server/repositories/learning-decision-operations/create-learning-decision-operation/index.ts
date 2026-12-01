import type { Prisma } from "../../../generated/prisma/client.ts"

export function createLearningDecisionOperation(
  database: Pick<Prisma.TransactionClient, "learningDecisionOperation">,
  input: {
    id: string
    repositoryId: string
    repositoryScope: string
    soloStoreKey: string | null
    actorMembershipId: string
    learningId: string
    decision: "accept" | "reject" | "retire" | "edit" | "reinstate"
  },
) {
  return database.learningDecisionOperation.create({ data: input })
}
