import { randomInt, randomUUID } from "node:crypto"

import pg from "pg"
import { describe, expect, it, onTestFinished } from "vitest"

import { createAdministratorSession } from "../../../../test/database/create-administrator-session"
import { getDatabaseUrl } from "../../../../test/database/get-database-url"
import { prisma } from "../../../integrations/prisma"
import { changePublishingSetting } from "."

async function createRepository(data: { localPath?: string; removedAt?: Date } = {}) {
  const repository = await prisma.repository.create({
    data: {
      githubRepositoryId: data.localPath ? null : randomInt(1, 2 ** 31),
      nameWithOwner: `octo/${randomUUID()}`,
      defaultBranch: "main",
      ...data,
    },
  })
  return { ...repository, githubRepositoryId: String(repository.githubRepositoryId) }
}

function change(
  repositoryId: string,
  administrator: { membershipId: string; sessionDigest: string },
  enabled: boolean,
  defaultRepositoryIds: string[] = [],
) {
  return changePublishingSetting(prisma, defaultRepositoryIds, {
    repositoryId,
    enabled,
    actorMembershipId: administrator.membershipId,
    sessionDigest: administrator.sessionDigest,
  })
}

function readSetting(repositoryId: string) {
  return prisma.repositoryPrivatePreviewSetting.findUnique({
    where: { repositoryId },
    select: { publishingEnabled: true, changedByMembershipId: true },
  })
}

function readAudits() {
  return prisma.securityAudit.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      action: true,
      context: true,
      outcome: true,
      repositoryId: true,
      targetId: true,
      targetType: true,
    },
  })
}

async function openClient() {
  const client = new pg.Client({ connectionString: getDatabaseUrl() })
  await client.connect()
  onTestFinished(() => client.end())
  return client
}

async function waitForLockWaiters(inspector: pg.Client, count: number) {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const result = await inspector.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting
       FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    )
    if (result.rows[0]!.waiting >= count) return
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${count} blocked publishing changes.`)
}

describe("changePublishingSetting()", () => {
  it("saves an administrator's switch and audits it once", async () => {
    const repository = await createRepository()
    const administrator = await createAdministratorSession()

    await expect(change(repository.id, administrator, true)).resolves.toBe("saved")
    await expect(change(repository.id, administrator, true)).resolves.toBe("saved")

    await expect(readSetting(repository.id)).resolves.toEqual({
      publishingEnabled: true,
      changedByMembershipId: administrator.membershipId,
    })
    await expect(readAudits()).resolves.toEqual([
      {
        action: "repository.private_preview_publishing.enabled",
        context: { actorMembershipId: administrator.membershipId },
        outcome: "SUCCESS",
        repositoryId: null,
        targetId: repository.id,
        targetType: "repository",
      },
    ])
  })

  it("audits only the change away from a deployment-listed repository's default", async () => {
    const repository = await createRepository()
    const administrator = await createAdministratorSession()
    const listed = [repository.githubRepositoryId]

    await expect(change(repository.id, administrator, true, listed)).resolves.toBe("saved")
    await expect(readAudits()).resolves.toEqual([])
    await expect(change(repository.id, administrator, false, listed)).resolves.toBe("saved")

    await expect(readSetting(repository.id)).resolves.toMatchObject({ publishingEnabled: false })
    await expect(readAudits()).resolves.toEqual([
      expect.objectContaining({ action: "repository.private_preview_publishing.disabled" }),
    ])
  })

  it("refuses repositories that are not connected to GitHub", async () => {
    const administrator = await createAdministratorSession()
    const removed = await createRepository({ removedAt: new Date() })
    const local = await createRepository({ localPath: `/work/${randomUUID()}` })

    for (const repositoryId of [removed.id, local.id, randomUUID()]) {
      await expect(change(repositoryId, administrator, true)).resolves.toBe("not_found")
    }

    await expect(prisma.repositoryPrivatePreviewSetting.count()).resolves.toBe(0)
    await expect(prisma.securityAudit.count()).resolves.toBe(0)
  })

  it("refuses a revoked administrator and an actor who does not own the session", async () => {
    const repository = await createRepository()
    const administrator = await createAdministratorSession()
    const other = await createAdministratorSession()
    await prisma.membershipAssignment.updateMany({
      where: { membershipId: administrator.membershipId },
      data: { lifecycle: "REVOKED" },
    })

    await expect(change(repository.id, administrator, true)).resolves.toBe("forbidden")
    await expect(
      change(repository.id, { ...other, membershipId: administrator.membershipId }, true),
    ).resolves.toBe("forbidden")

    await expect(prisma.repositoryPrivatePreviewSetting.count()).resolves.toBe(0)
    await expect(prisma.securityAudit.count()).resolves.toBe(0)
  })

  it("keeps the audit trail in step with overlapping changes to one repository", async () => {
    const repository = await createRepository()
    const first = await createAdministratorSession()
    const second = await createAdministratorSession()
    const [blocker, inspector] = await Promise.all([openClient(), openClient()])
    await blocker.query("BEGIN")
    await blocker.query("SELECT 1 FROM repositories WHERE id = $1 FOR UPDATE", [repository.id])

    const enabling = change(repository.id, first, true)
    await waitForLockWaiters(inspector, 1)
    const disabling = change(repository.id, second, false)
    await waitForLockWaiters(inspector, 2)
    await blocker.query("COMMIT")

    await expect(Promise.all([enabling, disabling])).resolves.toEqual(["saved", "saved"])
    await expect(readSetting(repository.id)).resolves.toEqual({
      publishingEnabled: false,
      changedByMembershipId: second.membershipId,
    })
    await expect(readAudits()).resolves.toEqual([
      expect.objectContaining({
        action: "repository.private_preview_publishing.enabled",
        context: { actorMembershipId: first.membershipId },
      }),
      expect.objectContaining({
        action: "repository.private_preview_publishing.disabled",
        context: { actorMembershipId: second.membershipId },
      }),
    ])
  })
})
