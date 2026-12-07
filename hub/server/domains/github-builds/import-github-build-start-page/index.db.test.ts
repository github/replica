import { randomInt, randomUUID } from "node:crypto"

import { describe, expect, it, vi } from "vitest"

import type { GitHubPrototypeFile } from "../../../integrations/github/create-github-actions-client/types"
import { prisma } from "../../../integrations/prisma"
import { importGitHubBuildStartPage, startPageImportErrors } from "."

const commitSha = "a".repeat(40)

async function createFixture(prototypeData: {
  startPage?: string | null
  startPageSetAt?: Date | null
  startPageImportError?: string | null
}) {
  const repository = await prisma.repository.create({
    data: {
      githubRepositoryId: randomInt(1, 2 ** 31),
      nameWithOwner: `octo/${randomUUID()}`,
      defaultBranch: "main",
    },
  })
  const prototype = await prisma.prototype.create({
    data: { repositoryId: repository.id, branchName: "proto/welcome", ...prototypeData },
  })
  const build = await prisma.build.create({
    data: { prototypeId: prototype.id, number: 1, state: "successful", commitSha },
  })
  await prisma.prototype.update({
    where: { id: prototype.id },
    data: { currentBuildId: build.id },
  })
  const readPrototypeFile = vi.fn<(sha: string) => Promise<GitHubPrototypeFile>>()
  return {
    prototype,
    build,
    readPrototypeFile,
    importStartPage: (buildId = build.id) =>
      importGitHubBuildStartPage(
        { database: prisma, client: { readPrototypeFile } },
        { buildId, commitSha },
      ),
    readPrototype: () =>
      prisma.prototype.findUniqueOrThrow({
        where: { id: prototype.id },
        select: { startPage: true, startPageSetAt: true, startPageImportError: true },
      }),
  }
}

function found(content: string): GitHubPrototypeFile {
  return { status: "found", content: Buffer.from(content) }
}

describe("importGitHubBuildStartPage()", () => {
  it("leaves the start page unset and clears an earlier error when the file is absent", async () => {
    const fixture = await createFixture({ startPageImportError: "Earlier error" })
    fixture.readPrototypeFile.mockResolvedValue({ status: "absent" })

    await expect(fixture.importStartPage()).resolves.toBe("absent")
    expect(fixture.readPrototypeFile).toHaveBeenCalledWith(commitSha)
    expect(await fixture.readPrototype()).toEqual({
      startPage: null,
      startPageSetAt: null,
      startPageImportError: null,
    })
  })

  it.each([
    ["an absent file with no earlier error", { status: "absent" as const }, null],
    ["a repeated error", { status: "not-file" as const }, startPageImportErrors.notFile],
  ])("leaves the prototype row untouched for %s", async (_kind, file, startPageImportError) => {
    const fixture = await createFixture({ startPageImportError })
    const before = await prisma.prototype.update({
      where: { id: fixture.prototype.id },
      data: { updatedAt: new Date("2026-01-01T00:00:00Z") },
    })
    fixture.readPrototypeFile.mockResolvedValue(file)

    await fixture.importStartPage()

    expect(
      await prisma.prototype.findUniqueOrThrow({ where: { id: fixture.prototype.id } }),
    ).toEqual(before)
  })

  it("seeds the start page from a valid file and then keeps it", async () => {
    const fixture = await createFixture({ startPageImportError: "Earlier error" })
    fixture.readPrototypeFile.mockResolvedValue(found('{"startPage":"/settings?tab=team"}'))

    await expect(fixture.importStartPage()).resolves.toBe("imported")
    const imported = await fixture.readPrototype()
    expect(imported).toMatchObject({ startPage: "/settings?tab=team", startPageImportError: null })
    expect(imported.startPageSetAt).toBeInstanceOf(Date)

    fixture.readPrototypeFile.mockResolvedValue(found('{"startPage":"/changed"}'))
    await expect(fixture.importStartPage()).resolves.toBe("skipped")
    expect(await fixture.readPrototype()).toEqual(imported)
  })

  it.each([
    ["saved", "/saved"],
    ["cleared to the root", "/"],
    ["cleared to nothing", null],
  ])("keeps a start page %s in Hub without reading GitHub", async (_state, startPage) => {
    const startPageSetAt = new Date("2026-11-01T00:00:00Z")
    const fixture = await createFixture({ startPage, startPageSetAt })
    fixture.readPrototypeFile.mockResolvedValue(found('{"startPage":"/settings"}'))

    await expect(fixture.importStartPage()).resolves.toBe("skipped")
    expect(fixture.readPrototypeFile).not.toHaveBeenCalled()
    expect(await fixture.readPrototype()).toEqual({
      startPage,
      startPageSetAt,
      startPageImportError: null,
    })
  })

  it.each([
    ["invalid JSON", found('{"startPage":'), startPageImportErrors.invalid],
    ["an unsafe route", found('{"startPage":"//evil.example"}'), startPageImportErrors.invalid],
    ["a symbolic link", { status: "not-file" as const }, startPageImportErrors.notFile],
    ["an oversized file", { status: "too-large" as const }, startPageImportErrors.tooLarge],
  ])("records an error for %s without setting a start page", async (_kind, file, error) => {
    const fixture = await createFixture({})
    fixture.readPrototypeFile.mockResolvedValue(file)

    await expect(fixture.importStartPage()).resolves.toBe("invalid")
    expect(await fixture.readPrototype()).toEqual({
      startPage: null,
      startPageSetAt: null,
      startPageImportError: error,
    })
  })

  it("does not read or write for a Build that is no longer current", async () => {
    const fixture = await createFixture({})
    const newer = await prisma.build.create({
      data: { prototypeId: fixture.prototype.id, number: 2, commitSha: "b".repeat(40) },
    })
    await prisma.prototype.update({
      where: { id: fixture.prototype.id },
      data: { currentBuildId: newer.id },
    })
    fixture.readPrototypeFile.mockResolvedValue(found('{"startPage":"/stale"}'))

    await expect(fixture.importStartPage()).resolves.toBe("skipped")
    expect(fixture.readPrototypeFile).not.toHaveBeenCalled()
    expect(await fixture.readPrototype()).toMatchObject({ startPage: null, startPageSetAt: null })
  })

  it("does not write when the Build stops being current during the GitHub read", async () => {
    const fixture = await createFixture({})
    fixture.readPrototypeFile.mockImplementation(async () => {
      const newer = await prisma.build.create({
        data: { prototypeId: fixture.prototype.id, number: 2, commitSha: "b".repeat(40) },
      })
      await prisma.prototype.update({
        where: { id: fixture.prototype.id },
        data: { currentBuildId: newer.id },
      })
      return { status: "not-file" }
    })

    await expect(fixture.importStartPage()).resolves.toBe("skipped")
    expect(await fixture.readPrototype()).toEqual({
      startPage: null,
      startPageSetAt: null,
      startPageImportError: null,
    })
  })

  it("keeps a start page cleared in Hub while the GitHub read is in flight", async () => {
    const fixture = await createFixture({})
    const startPageSetAt = new Date("2026-12-01T00:00:00Z")
    fixture.readPrototypeFile.mockImplementation(async () => {
      await prisma.prototype.update({
        where: { id: fixture.prototype.id },
        data: { startPage: null, startPageSetAt },
      })
      return found('{"startPage":"/from-file"}')
    })

    await expect(fixture.importStartPage()).resolves.toBe("skipped")
    expect(await fixture.readPrototype()).toEqual({
      startPage: null,
      startPageSetAt,
      startPageImportError: null,
    })
  })
})
