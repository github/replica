import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function recordPickAndPolishNotesReceived(
  database: PrismaClient,
  repositoryId: string,
  receiptId: string,
) {
  const receivedAt = new Date()
  await database.$transaction(async (transaction) => {
    await transaction.pickAndPolishNoteReceipt.deleteMany({
      where: {
        repositoryId,
        receivedAt: { lt: new Date(receivedAt.getTime() - 90 * 24 * 60 * 60 * 1_000) },
      },
    })
    const receipt = await transaction.pickAndPolishNoteReceipt.createMany({
      data: [{ repositoryId, receiptId, receivedAt }],
      skipDuplicates: true,
    })
    if (receipt.count === 0) return
    await transaction.repositoryLearningSetting.update({
      where: { repositoryId },
      data: { notesReceivedAt: receivedAt },
    })
  })
}
