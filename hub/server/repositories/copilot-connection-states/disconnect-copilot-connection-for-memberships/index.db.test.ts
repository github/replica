import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { disconnectCopilotConnectionForMemberships } from "."

describe("disconnectCopilotConnectionForMemberships()", () => {
  it("disconnects once without requiring a previously initialized generation row", async () => {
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
    await expect(
      disconnectCopilotConnectionForMemberships(prisma, [membership.id]),
    ).resolves.toBeNull()
    expect(await prisma.copilotConnection.count()).toBe(0)
  })
})
