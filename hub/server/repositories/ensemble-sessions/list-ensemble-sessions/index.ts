import type { Prisma } from "../../../generated/prisma/client.ts"

export function listEnsembleSessions(
  database: Pick<Prisma.TransactionClient, "ensembleSession">,
  repositoryId: string,
) {
  return database.ensembleSession.findMany({
    where: { repositoryId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
    select: {
      id: true,
      title: true,
      state: true,
      createdAt: true,
      updatedAt: true,
      createdBy: { select: { id: true, profile: { select: { login: true, name: true } } } },
    },
  })
}
