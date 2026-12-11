import type { EnsembleArtifactStatus, Prisma } from "../../../generated/prisma/client.ts"

/** Changes a review status only from one of the expected statuses. Returns false otherwise. */
export async function setEnsembleArtifactStatus(
  database: Pick<Prisma.TransactionClient, "ensembleArtifact">,
  input: { id: string; from: EnsembleArtifactStatus[]; to: EnsembleArtifactStatus },
) {
  const result = await database.ensembleArtifact.updateMany({
    where: { id: input.id, status: { in: input.from } },
    data: { status: input.to },
  })
  return result.count === 1
}
