import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { updateShareLinkExpirations } from "."

describe("updateShareLinkExpirations()", () => {
  it("does not let a stale update extend a previously shortened expiration", async () => {
    const user = await prisma.user.create({ data: {} })
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        localPath: `/prototype-root/${randomUUID()}`,
        nameWithOwner: "local/prototype",
      },
    })
    const prototype = await prisma.prototype.create({
      data: {
        branchName: "prototype/welcome",
        repositoryId: repository.id,
      },
    })
    const build = await prisma.build.create({
      data: {
        number: 1,
        prototypeId: prototype.id,
      },
    })
    const day = 24 * 60 * 60 * 1000
    const createdAt = new Date("2026-01-01T00:00:00.000Z")
    const originalExpiration = new Date(createdAt.getTime() + 30 * day)
    const link = await prisma.shareLink.create({
      data: {
        buildId: build.id,
        createdAt,
        createdById: user.id,
        createdByLogin: "octocat",
        expiresAt: originalExpiration,
        label: "Review",
        prototypeId: prototype.id,
        publicId: randomUUID(),
      },
    })
    const shortenedExpiration = new Date(link.createdAt.getTime() + day)
    const staleExpiration = new Date(link.createdAt.getTime() + 7 * day)

    await updateShareLinkExpirations(prisma, [
      { id: link.id, expiresAt: shortenedExpiration, backend: "legacy" },
    ])
    await updateShareLinkExpirations(prisma, [
      { id: link.id, expiresAt: staleExpiration, backend: "legacy" },
    ])

    await expect(
      prisma.shareLink.findUniqueOrThrow({
        where: { id: link.id },
        select: { expiresAt: true },
      }),
    ).resolves.toEqual({ expiresAt: shortenedExpiration })
  })
})
