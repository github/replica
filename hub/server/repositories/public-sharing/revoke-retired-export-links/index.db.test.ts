import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { revokeRetiredExportLinks } from "."

describe("revokeRetiredExportLinks()", () => {
  it("revokes retired links across pages without skipping rows it just revoked", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/export-pages", defaultBranch: "main" },
    })
    const user = await prisma.user.create({ data: {} })
    const identity = await prisma.externalIdentity.create({
      data: {
        userId: user.id,
        provider: "github",
        issuer: "https://github.com",
        subject: "reviewer",
      },
    })
    const prototype = await prisma.prototype.create({
      data: {
        repositoryId: repository.id,
        branchName: "main",
        name: "Default",
        registeredAt: new Date(),
      },
    })
    const build = await prisma.build.create({
      data: { prototypeId: prototype.id, number: 1, state: "successful" },
    })
    const retainedPrototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout", name: "Checkout" },
    })
    const retainedBuild = await prisma.build.create({
      data: { prototypeId: retainedPrototype.id, number: 1, state: "successful" },
    })
    const revokedAt = new Date()
    await prisma.shareLink.createMany({
      data: Array.from({ length: 305 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
        prototypeId: index < 100 ? retainedPrototype.id : prototype.id,
        buildId: index < 100 ? retainedBuild.id : build.id,
        createdById: user.id,
        createdByExternalIdentityId: identity.id,
        publicId: randomUUID(),
        label: "Review",
        createdByLogin: "reviewer",
        backend: "export" as const,
        exportState: "active" as const,
        expiresAt: new Date(revokedAt.getTime() + 60_000),
      })),
    })
    const findMany = vi.spyOn(prisma.shareLink, "findMany")

    await expect(revokeRetiredExportLinks(prisma, revokedAt)).resolves.toBe(205)

    expect(await prisma.shareLink.count({ where: { revokedAt, exportState: "revoking" } })).toBe(
      205,
    )
    expect(
      await prisma.shareLink.count({
        where: { revokedAt: null, prototypeId: retainedPrototype.id },
      }),
    ).toBe(100)
    expect(findMany).toHaveBeenCalledTimes(4)
    for (const [query] of findMany.mock.calls) expect(query?.take).toBe(100)
  })
})
