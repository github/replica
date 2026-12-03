import type { PrismaClient } from "../../../generated/prisma/client.ts"

export function listDecisionWithdrawalSources(database: PrismaClient) {
  return database.repository.findMany({
    where: {
      decisionTrainingJobs: { some: {} },
    },
    select: {
      id: true,
      decisionTrainingJobs: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          consentGrantId: true,
          trainingExportId: true,
          evidenceDigest: true,
          tasksetDigest: true,
        },
      },
    },
  })
}
