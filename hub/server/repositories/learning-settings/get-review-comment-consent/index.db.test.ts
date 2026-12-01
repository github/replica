import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { getReviewCommentConsent } from "."

describe("getReviewCommentConsent()", () => {
  it("stops relying on deployment consent when the connector loses administrator authority", async () => {
    const user = await prisma.user.create({
      data: { profile: { create: { provider: "github", login: "mona" } } },
    })
    const identity = await prisma.externalIdentity.create({
      data: { userId: user.id, issuer: "https://github.com", provider: "github", subject: "1" },
    })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const assignment = await prisma.membershipAssignment.create({
      data: {
        membershipId: membership.id,
        externalIdentityId: identity.id,
        role: "ADMINISTRATOR",
        source: "HUB_ADMINISTRATOR",
      },
    })
    await prisma.copilotConnection.create({
      data: {
        connectedByMembershipId: membership.id,
        credentialDigest: "a".repeat(64),
        credentialProvider: "environment_token",
        verifiedAt: new Date(),
        reviewCommentConsentAt: new Date(),
      },
    })
    const repositoryId = randomUUID()
    await expect(getReviewCommentConsent(prisma, repositoryId, true)).resolves.toMatchObject({
      hubAdministrator: "human:mona",
    })
    await prisma.membershipAssignment.update({
      where: { id: assignment.id },
      data: { lifecycle: "REVOKED" },
    })
    await expect(getReviewCommentConsent(prisma, repositoryId, true)).resolves.toMatchObject({
      hubAdministrator: null,
    })
  })
})
