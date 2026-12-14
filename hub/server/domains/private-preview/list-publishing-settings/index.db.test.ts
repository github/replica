import { randomInt, randomUUID } from "node:crypto"

import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { listPublishingSettings } from "."

function createRepository(
  nameWithOwner: string,
  data: { localPath?: string; removedAt?: Date; publishingEnabled?: boolean } = {},
) {
  const { publishingEnabled, ...repository } = data
  return prisma.repository.create({
    data: {
      githubRepositoryId: repository.localPath ? null : randomInt(1, 2 ** 31),
      nameWithOwner,
      defaultBranch: "main",
      ...repository,
      ...(publishingEnabled === undefined
        ? {}
        : { privatePreviewSetting: { create: { publishingEnabled } } }),
    },
  })
}

describe("listPublishingSettings()", () => {
  it("starts new repositories off and lets an administrator's switch override the deployment list", async () => {
    const added = await createRepository("octo/added")
    const listed = await createRepository("octo/listed")
    const listedOff = await createRepository("octo/listed-off", { publishingEnabled: false })
    const switchedOn = await createRepository("octo/switched-on", { publishingEnabled: true })

    const settings = await listPublishingSettings(prisma, [
      String(listed.githubRepositoryId),
      String(listedOff.githubRepositoryId),
    ])

    expect(settings.map(({ id, enabled }) => ({ id, enabled }))).toEqual([
      { id: added.id, enabled: false },
      { id: listed.id, enabled: true },
      { id: listedOff.id, enabled: false },
      { id: switchedOn.id, enabled: true },
    ])
  })

  it("lists only connected GitHub repositories with their newest published Build", async () => {
    const published = await createRepository("octo/b-published")
    const unpublished = await createRepository("octo/a-unpublished")
    await createRepository("octo/local", { localPath: `/work/${randomUUID()}` })
    await createRepository("octo/removed", { removedAt: new Date() })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: published.id, branchName: "proto/welcome" },
    })
    const builds = [
      { createdAt: "2026-12-01T00:00:00Z", privatePreviewState: "ready" },
      { createdAt: "2026-12-02T00:00:00Z", privatePreviewState: "ready" },
      { createdAt: "2026-12-03T00:00:00Z", privatePreviewState: "pending" },
      { createdAt: "2026-12-04T00:00:00Z", privatePreviewState: null },
    ] as const
    await prisma.build.createMany({
      data: builds.map(({ createdAt, privatePreviewState }, index) => ({
        prototypeId: prototype.id,
        number: index + 1,
        state: "successful",
        commitSha: String(index).repeat(40),
        createdAt: new Date(createdAt),
        privatePreviewState,
      })),
    })

    await expect(listPublishingSettings(prisma, [])).resolves.toEqual([
      {
        id: unpublished.id,
        githubRepositoryId: String(unpublished.githubRepositoryId),
        nameWithOwner: "octo/a-unpublished",
        enabled: false,
        lastPublishedAt: null,
      },
      {
        id: published.id,
        githubRepositoryId: String(published.githubRepositoryId),
        nameWithOwner: "octo/b-published",
        enabled: false,
        lastPublishedAt: new Date("2026-12-02T00:00:00Z"),
      },
    ])
  })
})
