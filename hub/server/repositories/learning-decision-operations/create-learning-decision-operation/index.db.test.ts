import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { createLearningDecisionOperation } from "."

describe("createLearningDecisionOperation()", () => {
  it("allows edit and reinstate while rejecting unknown decisions", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/learning", defaultBranch: "main" },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const operation = {
      actorMembershipId: membership.id,
      learningId: "mem_1",
      repositoryId: repository.id,
      repositoryScope: "github.com/repositories/123",
      soloStoreKey: null,
    }

    await expect(
      createLearningDecisionOperation(prisma, {
        ...operation,
        id: randomUUID(),
        decision: "edit",
      }),
    ).resolves.toMatchObject({ decision: "edit" })
    await expect(
      createLearningDecisionOperation(prisma, {
        ...operation,
        id: randomUUID(),
        decision: "reinstate",
      }),
    ).resolves.toMatchObject({ decision: "reinstate" })
    await expect(
      prisma.learningDecisionOperation.create({
        data: { ...operation, id: randomUUID(), decision: "unknown" },
      }),
    ).rejects.toThrow()
  })
})
