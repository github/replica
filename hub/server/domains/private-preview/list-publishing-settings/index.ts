import type { Prisma } from "../../../generated/prisma/client.ts"
import { listPrivatePreviewPublishing } from "../../../repositories/private-preview-settings/list-private-preview-publishing/index.ts"
import { isPublishingEnabled } from "../is-publishing-enabled/index.ts"

export async function listPublishingSettings(
  database: Pick<Prisma.TransactionClient, "repository" | "build" | "prototype">,
  defaultRepositoryIds: readonly string[],
) {
  const repositories = await listPrivatePreviewPublishing(database)
  return repositories.map(({ publishingEnabled, ...repository }) => ({
    ...repository,
    enabled: isPublishingEnabled(
      { githubRepositoryId: repository.githubRepositoryId, publishingEnabled },
      defaultRepositoryIds,
    ),
  }))
}
