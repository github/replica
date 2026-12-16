import type { Prisma } from "../../../generated/prisma/client.ts"

/** The repository's explicit publishing switch, or null when an administrator never set one. */
export async function getPrivatePreviewPublishing(
  database: Pick<Prisma.TransactionClient, "repositoryPrivatePreviewSetting">,
  repositoryId: string,
) {
  const setting = await database.repositoryPrivatePreviewSetting.findUnique({
    where: { repositoryId },
    select: { publishingEnabled: true },
  })
  return setting?.publishingEnabled ?? null
}
