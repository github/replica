import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { disconnectCopilotConnectionForMemberships } from "."

describe("disconnectCopilotConnectionForMemberships()", () => {
  it("disconnects once and advances the connection generation once", async () => {
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const connection = await prisma.copilotConnection.create({
      data: {
        key: "global",
        connectedByMembershipId: membership.id,
        credentialProvider: "environment",
        credentialDigest: "a".repeat(64),
        verifiedAt: new Date(),
      },
    })

    await expect(
      disconnectCopilotConnectionForMemberships(prisma, [membership.id]),
    ).resolves.toEqual({
      connectionId: connection.id,
      credentialProvider: "environment",
    })
    function generation() {
      return prisma.copilotConnectionState.findUniqueOrThrow({
        where: { key: "global" },
        select: { generation: true },
      })
    }
    await expect(generation()).resolves.toEqual({ generation: 1n })
    await expect(
      disconnectCopilotConnectionForMemberships(prisma, [membership.id]),
    ).resolves.toBeNull()
    await expect(generation()).resolves.toEqual({ generation: 1n })
    expect(await prisma.copilotConnection.count()).toBe(0)
  })
})
