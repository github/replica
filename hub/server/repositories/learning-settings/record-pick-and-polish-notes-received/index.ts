import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function recordPickAndPolishNotesReceived(
  database: PrismaClient,
  repositoryId: string,
) {
  await database.repositoryLearningSetting.updateMany({
    where: { repositoryId },
    data: { notesReceivedAt: new Date() },
  })
}
