import type { Prisma } from "../../../generated/prisma/client.ts"

/** Connected GitHub repositories with their explicit switch and latest published Build time. */
export async function listPrivatePreviewPublishing(
  database: Pick<Prisma.TransactionClient, "repository" | "build" | "prototype">,
) {
  const repositories = await database.repository.findMany({
    orderBy: { nameWithOwner: "asc" },
    where: { githubRepositoryId: { not: null }, localPath: null, removedAt: null },
    select: {
      id: true,
      githubRepositoryId: true,
      nameWithOwner: true,
      privatePreviewSetting: { select: { publishingEnabled: true } },
    },
  })
  if (!repositories.length) return []
  const published = await database.build.groupBy({
    by: ["prototypeId"],
    where: {
      privatePreviewState: "ready",
      prototype: { repositoryId: { in: repositories.map(({ id }) => id) } },
    },
    _max: { createdAt: true },
  })
  const prototypes = await database.prototype.findMany({
    where: { id: { in: published.map(({ prototypeId }) => prototypeId) } },
    select: { id: true, repositoryId: true },
  })
  const repositoryFor = new Map(prototypes.map(({ id, repositoryId }) => [id, repositoryId]))
  const publishedAt = new Map<string, Date>()
  for (const { prototypeId, _max } of published) {
    const repositoryId = repositoryFor.get(prototypeId)
    const createdAt = _max.createdAt
    if (!repositoryId || !createdAt) continue
    const latest = publishedAt.get(repositoryId)
    if (!latest || createdAt > latest) publishedAt.set(repositoryId, createdAt)
  }
  return repositories.map((repository) => ({
    id: repository.id,
    githubRepositoryId: String(repository.githubRepositoryId),
    nameWithOwner: repository.nameWithOwner,
    publishingEnabled: repository.privatePreviewSetting?.publishingEnabled ?? null,
    lastPublishedAt: publishedAt.get(repository.id) ?? null,
  }))
}
