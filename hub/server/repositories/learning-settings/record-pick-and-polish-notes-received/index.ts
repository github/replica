import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function recordPickAndPolishNotesReceived(
  database: PrismaClient,
  repositoryId: string,
  receiptIds: string[],
) {
  if (receiptIds.length === 0) return
  await database.$transaction(async (transaction) => {
    const receipt = await transaction.pickAndPolishNoteReceipt.createMany({
      data: receiptIds.map((receiptId) => ({ repositoryId, receiptId })),
      skipDuplicates: true,
    })
    if (receipt.count === 0) return
    await transaction.repositoryLearningSetting.update({
      where: { repositoryId },
      data: { notesReceivedAt: new Date() },
    })
  })
}
