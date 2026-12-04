import { randomBytes, randomUUID } from "node:crypto"

import { prisma } from "../../../server/integrations/prisma"

/** Creates a live Hub administrator session, returning its membership and session digest. */
export async function createAdministratorSession(sessionDigest = randomBytes(32).toString("hex")) {
  const providerId = randomUUID()
  const providerRevisionId = randomUUID()
  const userId = randomUUID()
  const externalIdentityId = randomUUID()
  const membershipId = randomUUID()
  await prisma.$transaction(async (transaction) => {
    await transaction.authenticationProvider.create({
      data: { enabled: false, id: providerId, key: `github-${providerId}` },
    })
    await transaction.authenticationProviderRevision.create({
      data: {
        configurationDigest: "c".repeat(64),
        id: providerRevisionId,
        providerId,
        revision: 1,
      },
    })
    await transaction.authenticationProvider.update({
      data: { enabled: true, selectedRevisionId: providerRevisionId },
      where: { id: providerId },
    })
    await transaction.user.create({ data: { id: userId } })
    await transaction.externalIdentity.create({
      data: {
        id: externalIdentityId,
        issuer: "https://github.com",
        provider: "github",
        subject: randomUUID(),
        userId,
      },
    })
    await transaction.membership.create({ data: { id: membershipId, userId } })
    await transaction.membershipAssignment.create({
      data: {
        externalIdentityId,
        id: randomUUID(),
        membershipId,
        role: "ADMINISTRATOR",
        source: "HUB_ADMINISTRATOR",
      },
    })
    const { revision } = await transaction.sessionRevocationState.findUniqueOrThrow({
      select: { revision: true },
      where: { key: "global" },
    })
    await transaction.hubSession.create({
      data: {
        digest: sessionDigest,
        expiresAt: new Date(Date.now() + 60 * 60_000),
        externalIdentityId,
        id: randomUUID(),
        membershipId,
        providerRevisionId,
        revocationRevision: revision,
      },
    })
  })
  return { membershipId, sessionDigest }
}
