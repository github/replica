import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { recordPickAndPolishNotesReceived } from "."

it("advances the notes marker only for a new receipt", async () => {
  const repository = await prisma.repository.create({
    data: {
      nameWithOwner: `team/${randomUUID()}`,
      defaultBranch: "main",
      learningSetting: { create: { noteGrantId: "pick-polish-grant" } },
    },
  })

  try {
    await recordPickAndPolishNotesReceived(prisma, repository.id, "a".repeat(64))
    const first = await prisma.repositoryLearningSetting.findUniqueOrThrow({
      where: { repositoryId: repository.id },
    })
    expect(first.notesReceivedAt).not.toBeNull()

    const olderMarker = new Date("2000-01-01T00:00:00.000Z")
    await prisma.repositoryLearningSetting.update({
      where: { repositoryId: repository.id },
      data: { notesReceivedAt: olderMarker },
    })
    await recordPickAndPolishNotesReceived(prisma, repository.id, "a".repeat(64))
    expect(
      (
        await prisma.repositoryLearningSetting.findUniqueOrThrow({
          where: { repositoryId: repository.id },
        })
      ).notesReceivedAt,
    ).toEqual(olderMarker)

    await recordPickAndPolishNotesReceived(prisma, repository.id, "b".repeat(64))
    expect(
      (
        await prisma.repositoryLearningSetting.findUniqueOrThrow({
          where: { repositoryId: repository.id },
        })
      ).notesReceivedAt?.getTime(),
    ).toBeGreaterThan(olderMarker.getTime())
    expect(
      await prisma.pickAndPolishNoteReceipt.count({
        where: { repositoryId: repository.id },
      }),
    ).toBe(2)
  } finally {
    await prisma.repository.delete({ where: { id: repository.id } })
  }
})
