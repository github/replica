import type { Prisma } from "../../../generated/prisma/client.ts"

export function savePrivatePreviewPublishing(
  database: Pick<Prisma.TransactionClient, "repositoryPrivatePreviewSetting">,
  input: { repositoryId: string; publishingEnabled: boolean; changedByMembershipId: string },
) {
  const change = {
    publishingEnabled: input.publishingEnabled,
    changedByMembershipId: input.changedByMembershipId,
  }
  return database.repositoryPrivatePreviewSetting.upsert({
    where: { repositoryId: input.repositoryId },
    create: { repositoryId: input.repositoryId, ...change },
    update: change,
  })
}
