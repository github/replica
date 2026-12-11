import type { Prisma } from "../../../generated/prisma/client.ts"

/** Creates a session together with the artifacts and events of its first round. */
export function createEnsembleSession(
  database: Pick<Prisma.TransactionClient, "ensembleSession">,
  data: {
    id: string
    repositoryId: string
    createdById: string
    title: string
    brief: string
    briefDigest: string
    acceptanceCriteria: string[]
    state: "REVIEWING" | "FAILED"
    artifacts: Omit<Prisma.EnsembleArtifactCreateManyInput, "sessionId">[]
    events: Omit<Prisma.EnsembleEventCreateManyInput, "sessionId">[]
  },
) {
  const { artifacts, events, ...session } = data
  return database.ensembleSession.create({
    data: {
      ...session,
      artifacts: { createMany: { data: artifacts } },
      events: { createMany: { data: events } },
    },
    select: { id: true },
  })
}
