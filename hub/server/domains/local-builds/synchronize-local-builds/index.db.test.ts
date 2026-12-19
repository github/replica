import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { promisify } from "node:util"
import pino from "pino"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { prisma } from "../../../integrations/prisma"
import type { LocalRepositoryDiscovery } from "../../../integrations/git/discover-local-repositories/types"
import type { LocalReplicaBuildRunner } from "../../../integrations/local-replica-build/run-local-replica-build/types"
import { findBuildArtifact } from "../../../repositories/build-artifacts/find-build-artifact"
import { findBuildPreviewTarget } from "../../../repositories/build-artifacts/find-build-preview-target"
import { completeLocalBuildFailure } from "../../../repositories/local-builds/complete-local-build-failure"
import { completeLocalBuildSuccess } from "../../../repositories/local-builds/complete-local-build-success"
import { retirePrototypeBranch } from "../../../repositories/prototypes/retire-prototype-branch"
import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types"
import { synchronizeLocalBuilds } from "."

const execFileAsync = promisify(execFile)
const logger = pino({ level: "silent" })

function createRoot() {
  const root = resolve(`server/domains/local-builds/synchronize-local-builds/.test-${randomUUID()}`)
  onTestFinished(() => rm(root, { force: true, recursive: true }))
  return root
}

async function createLocalDeveloper() {
  return prisma.user.create({
    data: {
      externalIdentities: {
        create: {
          provider: "local",
          issuer: "local",
          subject: "local-developer",
        },
      },
    },
  })
}

function createMemoryStorage() {
  const files = new Map<string, Uint8Array>()
  const storage: ArtifactStorage = {
    isReady() {
      return Promise.resolve(true)
    },
    read(key) {
      const bytes = files.get(key)
      return Promise.resolve(bytes ? { status: "ok", bytes } : { status: "not-found" })
    },
    write(key, bytes) {
      if (files.has(key)) return Promise.resolve({ status: "already-exists" })
      files.set(key, bytes)
      return Promise.resolve({ status: "ok" })
    },
    delete(key) {
      return Promise.resolve(files.delete(key) ? { status: "ok" } : { status: "not-found" })
    },
  }
  return { files, storage }
}

async function createPackage(root: string, name: string, source = "built output") {
  const directory = `${root}/${name}`
  await mkdir(`${directory}/dist`, { recursive: true })
  await mkdir(`${directory}/screenshots`)
  await writeFile(`${directory}/dist/index.html`, source)
  await writeFile(`${directory}/screenshots/desktop.png`, Uint8Array.of(1, 2, 3))
  await writeFile(`${directory}/screenshots/narrow.png`, Uint8Array.of(4, 5))
  await writeFile(`${directory}/templates.json`, "{}")
  return directory
}

function discovery(
  repositories: Array<{
    path: string
    name: string
    branch?: string
    defaultBranch?: string
    commitSha: string
  }>,
): LocalRepositoryDiscovery {
  return {
    failures: [],
    repositories: repositories.map((repository) => ({
      path: repository.path,
      name: repository.name,
      defaultBranch: repository.defaultBranch ?? "main",
      branches: [
        {
          name: repository.branch ?? "main",
          commitSha: repository.commitSha,
          authorName: "Prototype Author",
          authorEmail: "author@example.com",
          authoredAt: new Date("2026-11-15T10:00:00Z"),
        },
      ],
    })),
  }
}

async function synchronize(
  root: string,
  discovered: LocalRepositoryDiscovery,
  runBuild: LocalReplicaBuildRunner,
  storage: ArtifactStorage,
) {
  return synchronizeLocalBuilds({
    database: prisma,
    storage,
    prototypeRoot: root,
    actionRoot: `${root}/action`,
    temporaryRoot: `${root}/temporary`,
    logger,
    discover: vi.fn().mockResolvedValue(discovered),
    runBuild,
  })
}

describe("synchronizeLocalBuilds()", () => {
  it("ignores a scan that overlaps retirement, but imports a recreated branch at its old commit", async () => {
    await createLocalDeveloper()
    const root = createRoot()
    const repositoryPath = `${root}/prototype`
    const branchName = "feature/prototype"
    const commitSha = "a".repeat(40)
    const discovered = discovery([
      { path: repositoryPath, name: "prototype", branch: branchName, commitSha },
    ])
    const packageDirectory = await createPackage(root, "package")
    const runBuild = vi.fn<LocalReplicaBuildRunner>().mockResolvedValue({
      packageDirectory,
      cleanup: vi.fn().mockResolvedValue(undefined),
    })
    const { storage } = createMemoryStorage()
    await expect(synchronize(root, discovered, runBuild, storage)).resolves.toMatchObject({
      successful: 1,
    })
    const repository = await prisma.repository.findUniqueOrThrow({
      where: { localPath: repositoryPath },
      include: { prototypes: true },
    })
    const oldPrototype = repository.prototypes[0]!
    const oldBuildId = oldPrototype.currentBuildId!
    let signalCaptured!: () => void
    let resumeScan!: (value: LocalRepositoryDiscovery) => void
    const captured = new Promise<void>((resolve) => {
      signalCaptured = resolve
    })
    const resume = new Promise<LocalRepositoryDiscovery>((resolve) => {
      resumeScan = resolve
    })
    const observedBeforeDeletion = discovery([
      { path: repositoryPath, name: "prototype", branch: branchName, commitSha: "b".repeat(40) },
    ])
    const staleScan = synchronizeLocalBuilds({
      database: prisma,
      storage,
      prototypeRoot: root,
      actionRoot: `${root}/action`,
      temporaryRoot: `${root}/temporary`,
      logger,
      discover: () => {
        signalCaptured()
        return resume
      },
      runBuild,
    })
    await captured
    try {
      await expect(
        prisma.$transaction((transaction) =>
          retirePrototypeBranch(transaction, {
            repositoryId: repository.id,
            prototypeId: oldPrototype.id,
            branchName,
          }),
        ),
      ).resolves.toBe(true)
    } finally {
      resumeScan(observedBeforeDeletion)
    }
    await expect(staleScan).resolves.toMatchObject({ queued: 0, failed: 0 })
    expect(
      await prisma.prototype.count({
        where: { repositoryId: repository.id, branchName, branchDeletedAt: null },
      }),
    ).toBe(0)
    expect(runBuild).toHaveBeenCalledTimes(1)

    await expect(synchronize(root, discovered, runBuild, storage)).resolves.toMatchObject({
      successful: 1,
      failed: 0,
    })
    const replacement = await prisma.prototype.findFirstOrThrow({
      where: { repositoryId: repository.id, branchName, branchDeletedAt: null },
    })
    expect(replacement.id).not.toBe(oldPrototype.id)
    expect(replacement.currentBuildId).not.toBe(oldBuildId)
    expect(await prisma.build.findUniqueOrThrow({ where: { id: oldBuildId } })).toMatchObject({
      prototypeId: oldPrototype.id,
      state: "successful",
    })
    expect(
      await prisma.branchHeadObservation.findMany({
        where: { repositoryId: repository.id, branchName, commitSha },
        select: { buildId: true },
      }),
    ).toEqual([{ buildId: replacement.currentBuildId }])
  })

  it("persists one successful Build for the exact committed source and its immutable artifacts", async () => {
    await createLocalDeveloper()
    const root = createRoot()
    const repositoryPath = `${root}/prototype`
    await mkdir(repositoryPath, { recursive: true })
    await execFileAsync("git", ["-C", repositoryPath, "init", "--initial-branch=main"])
    await execFileAsync("git", ["-C", repositoryPath, "config", "user.name", "Prototype Author"])
    await execFileAsync("git", ["-C", repositoryPath, "config", "user.email", "author@example.com"])
    await writeFile(`${repositoryPath}/source.txt`, "committed source")
    await execFileAsync("git", ["-C", repositoryPath, "add", "source.txt"])
    await execFileAsync("git", ["-C", repositoryPath, "commit", "--message=committed"])
    const commitSha = (
      await execFileAsync("git", ["-C", repositoryPath, "rev-parse", "HEAD"])
    ).stdout.trim()
    await writeFile(`${repositoryPath}/source.txt`, "uncommitted source")
    const packageDirectory = await createPackage(root, "package", "")
    const runBuild = vi.fn<LocalReplicaBuildRunner>(async (input) => {
      expect(input).toMatchObject({ repositoryPath, commitSha })
      const committedSource = (
        await execFileAsync("git", [
          "-C",
          input.repositoryPath,
          "show",
          `${input.commitSha}:source.txt`,
        ])
      ).stdout
      expect(await readFile(`${input.repositoryPath}/source.txt`, "utf8")).toBe(
        "uncommitted source",
      )
      await writeFile(`${packageDirectory}/dist/index.html`, committedSource)
      return { packageDirectory, cleanup: vi.fn().mockResolvedValue(undefined) }
    })
    const { storage } = createMemoryStorage()

    await expect(
      synchronize(
        root,
        discovery([
          {
            path: repositoryPath,
            name: "prototype",
            branch: "feature/prototype",
            commitSha,
          },
        ]),
        runBuild,
        storage,
      ),
    ).resolves.toMatchObject({ queued: 1, successful: 1, failed: 0 })

    const repository = await prisma.repository.findUniqueOrThrow({
      where: { localPath: repositoryPath },
      include: {
        branchHeadObservations: true,
        prototypes: {
          include: {
            builds: { include: { artifacts: true } },
            currentBuild: true,
          },
        },
      },
    })
    const prototype = repository.prototypes[0]!
    const build = prototype.builds[0]!
    expect(repository).toMatchObject({
      nameWithOwner: "local/prototype",
      defaultBranch: "main",
      localPath: repositoryPath,
    })
    expect(prototype).toMatchObject({
      branchName: "feature/prototype",
      currentBuildId: build.id,
    })
    expect(build).toMatchObject({
      number: 1,
      state: "successful",
      commitSha,
      authorProvider: "local",
      authorName: "Prototype Author",
      workflowCreatedAt: null,
    })
    expect(repository.branchHeadObservations).toEqual([
      expect.objectContaining({
        branchName: "feature/prototype",
        commitSha,
        buildId: build.id,
      }),
    ])
    expect(build.artifacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "dist",
          path: "dist/index.html",
          byteLength: 16,
        }),
        expect.objectContaining({
          kind: "screenshot",
          path: "screenshots/desktop.png",
          byteLength: 3,
        }),
        expect.objectContaining({
          kind: "screenshot",
          path: "screenshots/narrow.png",
          byteLength: 2,
        }),
        expect.objectContaining({ kind: "manifest", path: "templates.json" }),
      ]),
    )

    const previewArtifacts = [
      {
        target: "preview" as const,
        path: "dist/index.html",
        bytes: new TextEncoder().encode("committed source"),
      },
      {
        target: "desktop" as const,
        path: "screenshots/desktop.png",
        bytes: Uint8Array.of(1, 2, 3),
      },
      {
        target: "narrow" as const,
        path: "screenshots/narrow.png",
        bytes: Uint8Array.of(4, 5),
      },
    ]
    for (const expected of previewArtifacts) {
      const target = await findBuildPreviewTarget(prisma, {
        repositoryId: repository.id,
        prototypeId: prototype.id,
        buildNumber: build.number,
        target: expected.target,
      })
      expect(target).toEqual({
        buildId: build.id,
        startPage: "/",
        artifactPath: expected.path,
        repository: { id: repository.id, local: true },
      })
      if (!target) throw new Error(`Missing ${expected.target} preview target.`)

      const artifact = await findBuildArtifact(prisma, target.buildId, target.artifactPath)
      if (!artifact) throw new Error(`Missing ${expected.path} artifact.`)
      expect(artifact.byteLength).toBe(expected.bytes.byteLength)
      expect(artifact.storageKey.length).toBeGreaterThan(0)
      const stored = await storage.read(artifact.storageKey)
      expect(stored.status).toBe("ok")
      if (stored.status === "ok") {
        expect(Buffer.from(stored.bytes)).toEqual(Buffer.from(expected.bytes))
      }
    }
  })

  it("does not rebuild or duplicate records when a branch head is unchanged", async () => {
    await createLocalDeveloper()
    const root = createRoot()
    const repositoryPath = `${root}/prototype`
    const commitSha = "a".repeat(40)
    const discovered = discovery([{ path: repositoryPath, name: "prototype", commitSha }])
    const packageDirectory = await createPackage(root, "package")
    const runBuild = vi.fn<LocalReplicaBuildRunner>().mockResolvedValue({
      packageDirectory,
      cleanup: vi.fn().mockResolvedValue(undefined),
    })
    const { storage } = createMemoryStorage()

    await synchronize(root, discovered, runBuild, storage)
    const firstRecords = {
      repositories: await prisma.repository.findMany({
        orderBy: { id: "asc" },
        select: { id: true },
      }),
      prototypes: await prisma.prototype.findMany({
        orderBy: { id: "asc" },
        select: { id: true },
      }),
      builds: await prisma.build.findMany({ orderBy: { id: "asc" }, select: { id: true } }),
      observations: await prisma.branchHeadObservation.findMany({
        orderBy: { id: "asc" },
        select: { id: true },
      }),
      artifacts: await prisma.buildArtifact.findMany({
        orderBy: { path: "asc" },
        select: { id: true, storageKey: true },
      }),
    }
    const second = await synchronize(root, discovered, runBuild, storage)

    expect(second).toMatchObject({ queued: 0, unchanged: 1, successful: 0, failed: 0 })
    expect(runBuild).toHaveBeenCalledTimes(1)
    await expect(
      Promise.all([
        prisma.repository.findMany({ orderBy: { id: "asc" }, select: { id: true } }),
        prisma.prototype.findMany({ orderBy: { id: "asc" }, select: { id: true } }),
        prisma.build.findMany({ orderBy: { id: "asc" }, select: { id: true } }),
        prisma.branchHeadObservation.findMany({
          orderBy: { id: "asc" },
          select: { id: true },
        }),
        prisma.buildArtifact.findMany({
          orderBy: { path: "asc" },
          select: { id: true, storageKey: true },
        }),
      ]),
    ).resolves.toEqual([
      firstRecords.repositories,
      firstRecords.prototypes,
      firstRecords.builds,
      firstRecords.observations,
      firstRecords.artifacts,
    ])
  })

  it("persists a failed Build and continues to a successful repository", async () => {
    await createLocalDeveloper()
    const root = createRoot()
    const failedPath = `${root}/broken`
    const successfulPath = `${root}/working`
    const successfulPackage = await createPackage(root, "successful-package")
    const runBuild = vi.fn<LocalReplicaBuildRunner>(({ repositoryPath }) => {
      if (repositoryPath === failedPath) {
        return Promise.reject(new Error("prototype build failed"))
      }
      return Promise.resolve({
        packageDirectory: successfulPackage,
        cleanup: vi.fn().mockResolvedValue(undefined),
      })
    })
    const { storage } = createMemoryStorage()

    const summary = await synchronize(
      root,
      discovery([
        { path: failedPath, name: "broken", commitSha: "b".repeat(40) },
        { path: successfulPath, name: "working", commitSha: "c".repeat(40) },
      ]),
      runBuild,
      storage,
    )

    expect(summary).toMatchObject({ queued: 2, failed: 1, successful: 1 })
    expect(runBuild).toHaveBeenCalledTimes(2)
    const failed = await prisma.repository.findUniqueOrThrow({
      where: { localPath: failedPath },
      include: { prototypes: { include: { builds: { include: { artifacts: true } } } } },
    })
    const successful = await prisma.repository.findUniqueOrThrow({
      where: { localPath: successfulPath },
      include: {
        prototypes: {
          include: { currentBuild: true, builds: { include: { artifacts: true } } },
        },
      },
    })
    expect(failed.prototypes[0]).toMatchObject({
      currentBuildId: failed.prototypes[0]!.builds[0]!.id,
    })
    expect(failed.prototypes[0]!.builds).toHaveLength(1)
    expect(failed.prototypes[0]!.builds[0]).toMatchObject({
      state: "failed",
      failureSummary: "prototype build failed",
      artifacts: [],
    })
    expect(failed.prototypes[0]!.builds[0]!.startedAt).toBeInstanceOf(Date)
    expect(failed.prototypes[0]!.builds[0]!.finishedAt).toBeInstanceOf(Date)
    expect(successful.prototypes[0]!.currentBuild).toMatchObject({ state: "successful" })
    expect(successful.prototypes[0]!.builds[0]!.artifacts).toHaveLength(4)
  })

  it("persists the build failure and safely logs a checkout cleanup failure", async () => {
    await createLocalDeveloper()
    const root = createRoot()
    const repositoryPath = `${root}/prototype`
    const privatePath = "/private/synthetic-checkout/secret"
    const buildError = new Error("original prototype build failure")
    const cleanupError = new RangeError(`Cannot remove ${privatePath}`)
    const runBuild = vi.fn(
      (input: { repositoryPath: string; onCleanupError?: (error: unknown) => void }) => {
        input.onCleanupError?.(cleanupError)
        return Promise.reject(buildError)
      },
    )
    const { storage } = createMemoryStorage()
    const logLines: string[] = []
    const cleanupLogger = pino({ level: "trace" }, { write: (line) => logLines.push(line) })

    await expect(
      synchronizeLocalBuilds({
        database: prisma,
        storage,
        prototypeRoot: root,
        actionRoot: `${root}/action`,
        temporaryRoot: `${root}/temporary`,
        logger: cleanupLogger,
        discover: vi
          .fn()
          .mockResolvedValue(
            discovery([{ path: repositoryPath, name: "prototype", commitSha: "a".repeat(40) }]),
          ),
        runBuild,
      }),
    ).resolves.toMatchObject({ queued: 1, failed: 1, successful: 0 })

    const failed = await prisma.build.findFirstOrThrow({
      where: { prototype: { repository: { localPath: repositoryPath } } },
    })
    expect(failed).toMatchObject({
      state: "failed",
      failureSummary: buildError.message,
      localLeaseId: null,
      localLeaseExpiresAt: null,
    })
    expect(runBuild).toHaveBeenCalledTimes(1)
    expect.soft(runBuild.mock.calls[0]![0].onCleanupError).toEqual(expect.any(Function))
    const logs = logLines.map(
      (line) => JSON.parse(line) as { buildId?: string; errorType?: string },
    )
    expect
      .soft(logs.filter((entry) => entry.buildId === failed.id && entry.errorType === "RangeError"))
      .toHaveLength(1)
    expect(logLines.join("")).not.toContain(privatePath)
    expect(logLines.join("")).not.toContain(cleanupError.message)
  })

  it("persists the upload failure and continues other branches when artifact cleanup fails", async () => {
    await createLocalDeveloper()
    const root = createRoot()
    const repositoryPath = `${root}/prototype`
    const packageDirectory = await createPackage(root, "package")
    const cleanup = vi.fn().mockResolvedValue(undefined)
    const runBuild = vi.fn<LocalReplicaBuildRunner>().mockResolvedValue({
      packageDirectory,
      cleanup,
    })
    const discovered = discovery([
      {
        path: repositoryPath,
        name: "prototype",
        branch: "broken",
        commitSha: "e".repeat(40),
      },
    ])
    discovered.repositories[0]!.branches.push({
      ...discovered.repositories[0]!.branches[0]!,
      name: "working",
      commitSha: "f".repeat(40),
    })
    const { files, storage } = createMemoryStorage()
    const write = storage.write.bind(storage)
    const writes = vi
      .spyOn(storage, "write")
      .mockImplementationOnce(write)
      .mockImplementationOnce(write)
      .mockImplementationOnce(write)
      .mockRejectedValueOnce(new Error("original upload failure"))
    const remove = storage.delete.bind(storage)
    const deletions = vi
      .spyOn(storage, "delete")
      .mockResolvedValueOnce({ status: "unavailable" })
      .mockImplementationOnce((key) => Promise.reject(new RangeError(`private key: ${key}`)))
      .mockImplementationOnce(remove)
    const logLines: string[] = []
    const cleanupLogger = pino({ level: "trace" }, { write: (line) => logLines.push(line) })

    await expect(
      synchronizeLocalBuilds({
        database: prisma,
        storage,
        prototypeRoot: root,
        actionRoot: `${root}/action`,
        temporaryRoot: `${root}/temporary`,
        logger: cleanupLogger,
        discover: vi.fn().mockResolvedValue(discovered),
        runBuild,
      }),
    ).resolves.toMatchObject({ queued: 2, failed: 1, successful: 1 })

    const failed = await prisma.build.findFirstOrThrow({
      where: { prototype: { repository: { localPath: repositoryPath }, branchName: "broken" } },
      include: { artifacts: true },
    })
    expect(failed).toMatchObject({
      state: "failed",
      failureSummary: "original upload failure",
      localLeaseId: null,
      localLeaseExpiresAt: null,
      artifacts: [],
    })
    expect(failed.finishedAt).toBeInstanceOf(Date)
    const writtenKeys = writes.mock.calls.slice(0, 3).map(([key]) => key)
    expect(deletions.mock.calls.map(([key]) => key)).toEqual(writtenKeys)
    expect(files.has(writtenKeys[2]!)).toBe(false)
    const logs = logLines.map(
      (line) => JSON.parse(line) as { buildId?: string; errorType?: string; status?: string },
    )
    expect(
      logs.filter((entry) => entry.buildId === failed.id && entry.status === "unavailable"),
    ).toHaveLength(1)
    expect(
      logs.filter((entry) => entry.buildId === failed.id && entry.errorType === "RangeError"),
    ).toHaveLength(1)
    for (const key of writes.mock.calls.map(([key]) => key)) {
      expect(logLines.join("")).not.toContain(key)
    }
    expect(logLines.join("")).not.toContain("private key:")
    const successful = await prisma.build.findFirstOrThrow({
      where: {
        prototype: { repository: { localPath: repositoryPath }, branchName: "working" },
      },
      include: { artifacts: true },
    })
    expect(successful.state).toBe("successful")
    expect(successful.artifacts).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "dist/index.html" })]),
    )
    expect(runBuild).toHaveBeenCalledTimes(2)
    expect(cleanup).toHaveBeenCalledTimes(2)
  })

  it("allows only one overlapping scan to execute and finalize a Build", async () => {
    await createLocalDeveloper()
    const root = createRoot()
    const repositoryPath = `${root}/prototype`
    const commitSha = "d".repeat(40)
    const discovered = discovery([{ path: repositoryPath, name: "prototype", commitSha }])
    const packageDirectory = await createPackage(root, "overlap-package")
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    let started!: () => void
    const executionStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const runBuild = vi.fn<LocalReplicaBuildRunner>(async () => {
      started()
      await blocked
      return { packageDirectory, cleanup: vi.fn().mockResolvedValue(undefined) }
    })
    const { storage } = createMemoryStorage()

    const first = synchronize(root, discovered, runBuild, storage)
    await executionStarted
    const second = await synchronize(root, discovered, runBuild, storage)
    release()

    await expect(first).resolves.toMatchObject({ queued: 1, successful: 1, failed: 0 })
    expect(second).toMatchObject({ queued: 0, unchanged: 1, successful: 0, failed: 0 })
    expect(runBuild).toHaveBeenCalledOnce()

    const builds = await prisma.build.findMany({
      include: { artifacts: true },
    })
    expect(builds).toHaveLength(1)
    expect(builds[0]).toMatchObject({
      state: "successful",
      localLeaseId: null,
      localLeaseExpiresAt: null,
    })
    expect(builds[0]!.artifacts).toHaveLength(4)
  })

  it("does not let an expired execution finalize or fail a newer lease", async () => {
    const user = await createLocalDeveloper()
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        localPath: `/prototype-root/${randomUUID()}`,
        nameWithOwner: "local/prototype",
      },
    })
    const prototype = await prisma.prototype.create({
      data: {
        authorId: user.id,
        branchName: "prototype/example",
        repositoryId: repository.id,
      },
    })
    const activeLease = randomUUID()
    const build = await prisma.build.create({
      data: {
        localLeaseExpiresAt: new Date(Date.now() + 60_000),
        localLeaseId: activeLease,
        number: 1,
        prototypeId: prototype.id,
        startedAt: new Date(),
        state: "running",
      },
    })
    const expiredLease = randomUUID()

    await expect(
      completeLocalBuildSuccess(prisma, build.id, expiredLease, [
        {
          byteLength: 1,
          kind: "dist",
          path: "dist/index.html",
          storageKey: "expired-lease-artifact",
        },
      ]),
    ).resolves.toBe(false)
    await expect(
      completeLocalBuildFailure(prisma, build.id, expiredLease, "late failure"),
    ).resolves.toBe(false)

    await expect(
      prisma.build.findUniqueOrThrow({
        where: { id: build.id },
        include: { artifacts: true },
      }),
    ).resolves.toMatchObject({
      state: "running",
      localLeaseId: activeLease,
      artifacts: [],
    })
  })
})
