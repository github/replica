import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { recordPickAndPolishNotesReceived } from "."

it("ignores reordered or regrouped evidence but advances the marker for a new reply", async () => {
  const repository = await prisma.repository.create({
    data: {
      nameWithOwner: `team/${randomUUID()}`,
      defaultBranch: "main",
      learningSetting: { create: { noteGrantId: "pick-polish-grant" } },
    },
  })

  try {
    await recordPickAndPolishNotesReceived(prisma, repository.id, ["note-a", "reply-a", "note-b"])
    const first = await prisma.repositoryLearningSetting.findUniqueOrThrow({
      where: { repositoryId: repository.id },
    })
    expect(first.notesReceivedAt).not.toBeNull()

    const olderMarker = new Date("2000-01-01T00:00:00.000Z")
    await prisma.repositoryLearningSetting.update({
      where: { repositoryId: repository.id },
      data: { notesReceivedAt: olderMarker },
    })
    await recordPickAndPolishNotesReceived(prisma, repository.id, ["note-b", "note-a", "reply-a"])
    await recordPickAndPolishNotesReceived(prisma, repository.id, ["reply-a"])
    expect(
      (
        await prisma.repositoryLearningSetting.findUniqueOrThrow({
          where: { repositoryId: repository.id },
        })
      ).notesReceivedAt,
    ).toEqual(olderMarker)

    await recordPickAndPolishNotesReceived(prisma, repository.id, ["note-b", "reply-b"])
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
    ).toBe(4)
  } finally {
    await prisma.repository.delete({ where: { id: repository.id } })
  }
})

it("can mark the same evidence after a failed marker update", async () => {
  const repository = await prisma.repository.create({
    data: { nameWithOwner: `team/${randomUUID()}`, defaultBranch: "main" },
  })
  function record() {
    return recordPickAndPolishNotesReceived(prisma, repository.id, ["note"])
  }

  await expect(record()).rejects.toThrow()
  await prisma.repositoryLearningSetting.create({ data: { repositoryId: repository.id } })
  await record()

  const settings = await prisma.repositoryLearningSetting.findUniqueOrThrow({
    where: { repositoryId: repository.id },
  })
  expect(settings.notesReceivedAt).not.toBeNull()
})
