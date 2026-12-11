import type { Prisma } from "../../../generated/prisma/client.ts"

export function createEnsembleArtifact(
  database: Pick<Prisma.TransactionClient, "ensembleArtifact">,
  data: Prisma.EnsembleArtifactUncheckedCreateInput,
) {
  return database.ensembleArtifact.create({ data, select: { id: true } })
}
