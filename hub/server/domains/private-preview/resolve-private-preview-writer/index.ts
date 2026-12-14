import type { Prisma } from "../../../generated/prisma/client.ts"
import { findPrivatePreviewPublishing } from "../../../repositories/private-preview-settings/find-private-preview-publishing/index.ts"
import { createPrivatePreviewWriter } from "../create-private-preview-writer/index.ts"
import { isPublishingEnabled } from "../is-publishing-enabled/index.ts"
import type { readPrivatePreviewWriterSettings } from "../read-writer-settings/index.ts"

/** Reads the repository's current switch, so a change applies to the next Build it publishes. */
export async function resolvePrivatePreviewWriter(
  database: Pick<Prisma.TransactionClient, "repository">,
  settings: ReturnType<typeof readPrivatePreviewWriterSettings>,
  githubRepositoryId: string,
) {
  if (!settings) return undefined
  const repository = await findPrivatePreviewPublishing(database, githubRepositoryId)
  return repository && isPublishingEnabled(repository, settings.defaultRepositoryIds)
    ? createPrivatePreviewWriter(settings, githubRepositoryId)
    : undefined
}
