import type { Prisma } from "../../../generated/prisma/client.ts"

export function createEnsembleDecision(
  database: Pick<Prisma.TransactionClient, "ensembleDecision">,
  data: Prisma.EnsembleDecisionUncheckedCreateInput,
) {
  return database.ensembleDecision.create({ data, select: { id: true, createdAt: true } })
}
