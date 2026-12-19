import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, onTestFinished } from "vitest"

import { createApp } from "../../../../../create-app"
import { prepareGitHubBuildWithRetry } from "../../../../../domains/github-builds/prepare-github-build-with-retry"
import { recordGitHubBranchDeletion } from "../../../../../domains/prototypes/record-github-branch-deletion"
import { prisma } from "../../../../../integrations/prisma"
import { createAuthenticationRouteDependencies } from "../../../auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../../../product/create-product-route-dependencies"

const origin = "http://127.0.0.1:5173"
const installationId = "456"
const githubRepositoryId = 1001
const nameWithOwner = "team/design"

interface GitHubState {
  permissions: Map<string, { githubUserId: number; permission: string }>
  deleteResponse: () => Response | Promise<Response>
  contentsTokenStatus: number
  deletedPaths: string[]
}

function deferred<Value>() {
  let resolve!: (value: Value | PromiseLike<Value>) => void
  const promise = new Promise<Value>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function openServer() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const github: GitHubState = {
    permissions: new Map(),
    deleteResponse: () => new Response(null, { status: 204 }),
    contentsTokenStatus: 201,
    deletedPaths: [],
  }

  function requestGitHub(input: Parameters<typeof fetch>[0], init?: RequestInit) {
    const url = new URL(input instanceof Request ? input.url : input)
    if (
      init?.method === "POST" &&
      url.pathname === `/app/installations/${installationId}/access_tokens`
    ) {
      const payload = JSON.parse(typeof init.body === "string" ? init.body : "{}") as {
        permissions?: unknown
      }
      if (payload.permissions) {
        expect(payload).toEqual({
          repository_ids: [githubRepositoryId],
          permissions: { contents: "write" },
        })
        if (github.contentsTokenStatus !== 201) {
          return Promise.resolve(
            Response.json(
              { message: "The permissions requested are not granted to this installation." },
              { status: github.contentsTokenStatus },
            ),
          )
        }
        return Promise.resolve(Response.json({ token: "synthetic-contents-write" }))
      }
      return Promise.resolve(Response.json({ token: "synthetic-permission-read" }))
    }
    if (url.pathname === `/repositories/${githubRepositoryId}`) {
      return Promise.resolve(Response.json({ id: githubRepositoryId, full_name: nameWithOwner }))
    }
    const collaborator = url.pathname.match(
      new RegExp(`^/repos/${nameWithOwner}/collaborators/([^/]+)/permission$`),
    )
    const grant = collaborator ? github.permissions.get(collaborator[1]!) : undefined
    if (grant) {
      permissionLookups += 1
      permissionLookupWaiters.get(permissionLookups)?.()
      return Promise.resolve(
        Response.json({ permission: grant.permission, user: { id: grant.githubUserId } }),
      )
    }
    if (init?.method === "DELETE") {
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer synthetic-contents-write")
      github.deletedPaths.push(url.pathname)
      return Promise.resolve(github.deleteResponse())
    }
    return Promise.resolve(new Response(null, { status: 404 }))
  }

  const authentication = await createAuthenticationRouteDependencies({
    GITHUB_CLIENT_ID: "test-client",
    GITHUB_CLIENT_SECRET: "test-secret",
    GITHUB_PROVIDER_REVISION: "1",
    GITHUB_APP_ID: "123",
    GITHUB_APP_INSTALLATION_ID: installationId,
    GITHUB_APP_PRIVATE_KEY_BASE64: Buffer.from(
      privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    ).toString("base64"),
    GITHUB_WEBHOOK_SECRET: "test-webhook-secret-at-least-20-characters",
    HUB_APPLICATION_ORIGIN: origin,
    HUB_AUTHENTICATION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    HUB_BOOTSTRAP_SECRET: "test-bootstrap-secret-at-least-32-characters",
  })
  const server = createServer(
    createApp({
      authentication,
      product: createProductRouteDependencies({
        githubRepositoryCredentials: { appId: "123", installationId, privateKey },
        requestGitHub,
      }),
    }),
  )
  let permissionLookups = 0
  const permissionLookupWaiters = new Map<number, () => void>()
  function waitForPermissionLookups(count: number) {
    if (permissionLookups >= count) return Promise.resolve()
    return new Promise<void>((resolve) => {
      permissionLookupWaiters.set(count, resolve)
    })
  }
  let prototypeRequests = 0
  const prototypeRequestWaiters = new Map<number, () => void>()
  server.on("request", (request) => {
    if (!request.url?.includes("/prototype-management/")) return
    prototypeRequests += 1
    prototypeRequestWaiters.get(prototypeRequests)?.()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  )
  const { port } = server.address() as AddressInfo
  function waitForPrototypeRequests(count: number) {
    if (prototypeRequests >= count) return Promise.resolve()
    return new Promise<void>((resolve) => {
      prototypeRequestWaiters.set(count, resolve)
    })
  }
  return {
    github,
    url: `http://127.0.0.1:${port}`,
    waitForPermissionLookups,
    waitForPrototypeRequests,
  }
}

async function createMember(github: GitHubState, permission: string, administrator = false) {
  const provider = await prisma.authenticationProvider.findUniqueOrThrow({
    where: { key: "github" },
  })
  const login = `member-${randomInt(1, 2 ** 30)}`
  const githubUserId = randomInt(1, 2 ** 47)
  github.permissions.set(login, { githubUserId, permission })
  const user = await prisma.user.create({
    data: { profile: { create: { provider: "github", login } } },
  })
  const identity = await prisma.externalIdentity.create({
    data: {
      userId: user.id,
      provider: "github",
      issuer: "https://github.com",
      subject: String(githubUserId),
    },
  })
  const membership = await prisma.membership.create({ data: { userId: user.id } })
  await prisma.membershipAssignment.create({
    data: administrator
      ? {
          membershipId: membership.id,
          externalIdentityId: identity.id,
          source: "BOOTSTRAP",
          role: "ADMINISTRATOR",
        }
      : {
          membershipId: membership.id,
          externalIdentityId: identity.id,
          providerRevisionId: provider.selectedRevisionId,
          providerAssignmentSubject: identity.subject,
          source: "AUTHENTICATION_PROVIDER",
          role: "MEMBER",
        },
  })
  const token = randomUUID()
  await prisma.hubSession.create({
    data: {
      membershipId: membership.id,
      externalIdentityId: identity.id,
      providerRevisionId: provider.selectedRevisionId,
      digest: createHash("sha256").update(token).digest("hex"),
      revocationRevision: 0,
      expiresAt: new Date("2099-01-01T00:00:00Z"),
    },
  })
  return { identity, membership, token }
}

async function createPrototypes(serverUrl: string, ...branchNames: string[]) {
  const repository = await prisma.repository.create({
    data: { githubRepositoryId, nameWithOwner, defaultBranch: "main" },
  })
  const memberships = await prisma.membership.findMany({ select: { id: true } })
  await prisma.repositoryAccessGrant.createMany({
    data: memberships.map(({ id }) => ({
      membershipId: id,
      repositoryId: repository.id,
      observedAt: new Date(),
    })),
  })
  const prototypes = []
  for (const branchName of branchNames) {
    prototypes.push(
      await prisma.prototype.create({
        data: {
          repositoryId: repository.id,
          branchName,
          name: branchName,
          registeredAt: new Date("2026-10-01T00:00:00Z"),
        },
      }),
    )
  }
  function url(prototypeId: string) {
    return `${serverUrl}/api/repositories/${repository.id}/prototype-management/${prototypeId}`
  }
  return { repository, prototypes, url }
}

async function observeLockWait(queryFragment: string, operation: Promise<unknown>) {
  let completed = false
  function markCompleted() {
    completed = true
  }
  void operation.then(markCompleted, markCompleted)
  const deadline = performance.now() + 10_000
  while (performance.now() < deadline) {
    if (completed) {
      await operation
      return "completed"
    }
    const [activity] = await prisma.$queryRaw<Array<{ waiting: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE pid <> pg_backend_pid()
          AND datname = current_database()
          AND state = 'active'
          AND wait_event_type = 'Lock'
          AND query LIKE ${`%${queryFragment}%`}
      ) AS waiting
    `
    if (activity?.waiting) return "waiting"
  }
  throw new Error(`Timed out waiting for a PostgreSQL lock on ${queryFragment}.`)
}

async function deleteWhileGitHubWaits<Result>(
  github: GitHubState,
  endpoint: string,
  token: string,
  whileWaiting: () => Promise<Result>,
) {
  const entered = deferred<void>()
  const response = deferred<Response>()
  github.deleteResponse = () => {
    entered.resolve()
    return response.promise
  }
  const deletion = remove(endpoint, token)
  let result: Result
  try {
    await Promise.race([
      entered.promise,
      deletion.then(({ status }) => {
        throw new Error(`Deletion returned ${status} before reaching GitHub.`)
      }),
    ])
    result = await whileWaiting()
  } finally {
    response.resolve(new Response(null, { status: 204 }))
    await Promise.allSettled([deletion])
  }
  return { response: await deletion, result }
}

async function createCurrentBuild(prototypeId: string) {
  const workflowCreatedAt = new Date("2026-10-10T00:00:00Z")
  const build = await prisma.build.create({
    data: {
      prototypeId,
      number: 1,
      state: "successful",
      commitSha: "a".repeat(40),
      githubWorkflowRunId: 2000n,
      workflowCreatedAt,
    },
  })
  await prisma.prototype.update({
    where: { id: prototypeId },
    data: {
      currentBuildId: build.id,
      currentBuildRunCreatedAt: workflowCreatedAt,
      currentBuildRunId: build.githubWorkflowRunId,
      branchHeadSha: build.commitSha,
    },
  })
  return build
}

async function canDelete(url: string, token: string) {
  const response = await fetch(url.replace("/prototype-management/", "/prototypes/"), {
    headers: { cookie: `hub_session=${token}` },
  })
  expect(response.status).toBe(200)
  const body = (await response.json()) as { prototype: { canDelete?: boolean } }
  return body.prototype.canDelete ?? false
}

function remove(url: string, token: string) {
  return fetch(url, { method: "DELETE", headers: { origin, cookie: `hub_session=${token}` } })
}

describe("prototype DELETE API", () => {
  it("does not treat Hub administrator status as GitHub write access", async () => {
    const server = await openServer()
    const administrator = await createMember(server.github, "read", true)
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/outdated")
    const endpoint = url(prototype!.id)
    expect(await canDelete(endpoint, administrator.token)).toBe(false)
    expect((await remove(endpoint, administrator.token)).status).toBe(404)
    expect(server.github.deletedPaths).toEqual([])
    expect(await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } })).toEqual(
      prototype,
    )
  })

  it("does not let a repository administrator delete default or Hub-generated branches", async () => {
    const server = await openServer()
    const administrator = await createMember(server.github, "admin")
    const { prototypes, url } = await createPrototypes(
      server.url,
      "main",
      "replica/install-workflow",
      "replica/branch-exclusions/example",
    )
    for (const prototype of prototypes) {
      expect((await remove(url(prototype.id), administrator.token)).status).toBe(404)
    }
    expect(server.github.deletedPaths).toEqual([])
    expect(await prisma.prototype.count({ where: { branchDeletedAt: { not: null } } })).toBe(0)
  })

  it("throttles repeated deletion requests before they can reach GitHub", async () => {
    const server = await openServer()
    const reader = await createMember(server.github, "read")
    const writer = await createMember(server.github, "write")
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/outdated")
    const endpoint = url(prototype!.id)

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await remove(endpoint, reader.token)).status).toBe(404)
    }

    const throttled = await remove(endpoint, writer.token)
    expect(throttled.status).toBe(429)
    expect(throttled.headers.get("Retry-After")).toBe("60")
    expect(server.github.deletedPaths).toEqual([])
  })

  it("deletes only the chosen branch and retires that prototype for a repository writer", async () => {
    const server = await openServer()
    const reader = await createMember(server.github, "read")
    const writer = await createMember(server.github, "write")
    const {
      prototypes: [outdated, followUp],
      url,
    } = await createPrototypes(server.url, "prototype/outdated", "prototype/outdated-follow-up")

    expect(await canDelete(url(outdated!.id), reader.token)).toBe(false)
    expect(await canDelete(url(outdated!.id), writer.token)).toBe(true)

    const denied = await remove(url(outdated!.id), reader.token)
    expect(denied.status).toBe(404)
    expect(server.github.deletedPaths).toEqual([])

    const response = await remove(url(outdated!.id), writer.token)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      notice: "Deleted prototype/outdated and its prototype/outdated branch.",
    })
    expect(server.github.deletedPaths).toEqual([
      `/repos/${nameWithOwner}/git/refs/heads/prototype/outdated`,
    ])
    const retired = await prisma.prototype.findUniqueOrThrow({ where: { id: outdated!.id } })
    expect(retired.branchDeletedAt).toBeInstanceOf(Date)
    expect(retired.branchPresenceRevision).toBe(1)
    expect(await prisma.prototype.findUniqueOrThrow({ where: { id: followUp!.id } })).toEqual(
      followUp,
    )
    expect(
      await prisma.securityAudit.findMany({
        where: { action: "prototype.deleted" },
        select: { targetId: true, context: true },
      }),
    ).toEqual([{ targetId: outdated!.id, context: { actorMembershipId: writer.membership.id } }])

    expect((await remove(url(outdated!.id), writer.token)).status).toBe(404)
    expect(await canDelete(url(outdated!.id), writer.token)).toBe(false)
  })

  it("serializes overlapping deletes so a stale request cannot delete the branch again", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "write")
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/outdated")
    const deleteStarted = deferred<void>()
    const releaseDelete = deferred<Response>()
    server.github.deleteResponse = () => {
      deleteStarted.resolve()
      return releaseDelete.promise
    }
    onTestFinished(() => releaseDelete.resolve(new Response(null, { status: 204 })))

    const first = remove(url(prototype!.id), writer.token)
    await deleteStarted.promise
    const second = remove(url(prototype!.id), writer.token)
    await server.waitForPrototypeRequests(2)
    await server.waitForPermissionLookups(2)
    await new Promise<void>((resolve) => setImmediate(resolve))

    releaseDelete.resolve(new Response(null, { status: 204 }))

    const firstResponse = await first
    const secondResponse = await second
    expect(firstResponse.status).toBe(200)
    expect(server.github.deletedPaths).toEqual([
      `/repos/${nameWithOwner}/git/refs/heads/prototype/outdated`,
    ])
    expect(secondResponse.status).toBe(404)
    const retired = await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } })
    expect(retired.branchDeletedAt).toBeInstanceOf(Date)
    expect(retired.branchPresenceRevision).toBe(1)
  })

  it("blocks a newer same-branch Build during deletion without blocking another branch", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "write")
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/outdated")
    const currentBuild = await createCurrentBuild(prototype!.id)

    let otherPreparation: ReturnType<typeof prepareGitHubBuildWithRetry> | undefined
    let preparation: ReturnType<typeof prepareGitHubBuildWithRetry> | undefined
    try {
      const { response, result: whileDeleting } = await deleteWhileGitHubWaits(
        server.github,
        url(prototype!.id),
        writer.token,
        async () => {
          const run = {
            runId: 2001n,
            runAttempt: 1,
            workflowUrl: "https://github.com/team/design/actions/runs/2001",
            createdAt: new Date("2026-10-11T00:00:00Z"),
          }
          otherPreparation = prepareGitHubBuildWithRetry(prisma, {
            githubRepositoryId,
            branchName: "prototype/unrelated",
            commitSha: "c".repeat(40),
            run: { ...run, runId: 2002n },
            author: null,
          })
          expect(await observeLockWait("pg_advisory_xact_lock", otherPreparation)).toBe("completed")
          expect(await otherPreparation).toMatchObject({ status: "ready" })

          preparation = prepareGitHubBuildWithRetry(prisma, {
            githubRepositoryId,
            branchName: prototype!.branchName,
            commitSha: "b".repeat(40),
            run,
            author: null,
          })
          await observeLockWait("pg_advisory_xact_lock", preparation)
          return prisma.prototype.findUniqueOrThrow({
            where: { id: prototype!.id },
            select: { branchPresenceRevision: true },
          })
        },
      )

      expect(response.status).toBe(200)
      expect
        .soft(whileDeleting.branchPresenceRevision, "revision before GitHub responds")
        .toBe(prototype!.branchPresenceRevision)
      const retired = await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } })
      expect.soft(retired).toMatchObject({
        branchDeletedAt: expect.any(Date) as Date,
        currentBuildId: currentBuild.id,
      })
      expect.soft(await preparation).toEqual({ status: "deleted-branch" })
      expect
        .soft(
          await prisma.build.findMany({
            where: { prototypeId: prototype!.id },
            select: { id: true },
          }),
        )
        .toEqual([{ id: currentBuild.id }])
      expect(
        await prisma.securityAudit.count({
          where: { action: "prototype.deleted", targetId: prototype!.id },
        }),
      ).toBe(1)
    } finally {
      await Promise.allSettled([otherPreparation, preparation])
    }
  })

  it("reports a conflict without auditing deletion or revoking exports for a newer active revision", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "write")
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/outdated")
    const build = await createCurrentBuild(prototype!.id)
    const link = await prisma.shareLink.create({
      data: {
        prototypeId: prototype!.id,
        buildId: build.id,
        createdById: writer.membership.userId,
        createdByExternalIdentityId: writer.identity.id,
        createdByLogin: "reviewer",
        publicId: randomUUID(),
        label: "Review",
        backend: "export",
        exportState: "active",
        expiresAt: new Date(Date.now() + 60_000),
      },
    })

    const returnedHead = "b".repeat(40)
    const { response } = await deleteWhileGitHubWaits(
      server.github,
      url(prototype!.id),
      writer.token,
      () =>
        // Write directly to exercise the final revision guard without taking the branch lock.
        prisma.prototype.update({
          where: { id: prototype!.id },
          data: { branchPresenceRevision: { increment: 1 }, branchHeadSha: returnedHead },
        }),
    )

    expect.soft(response.status).toBe(409)
    expect.soft(await response.json()).not.toHaveProperty("notice")
    expect(
      await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } }),
    ).toMatchObject({
      branchDeletedAt: null,
      branchPresenceRevision: prototype!.branchPresenceRevision + 1,
      branchHeadSha: returnedHead,
    })
    expect
      .soft(await prisma.securityAudit.count({ where: { action: "prototype.deleted" } }))
      .toBe(0)
    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: link.id },
        select: { revokedAt: true, exportState: true, policyRevision: true },
      }),
    ).toEqual({ revokedAt: null, exportState: "active", policyRevision: link.policyRevision })
  })

  it("finishes deletion when the GitHub webhook already retired the prototype", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "write")
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/outdated")

    const { response, result: retired } = await deleteWhileGitHubWaits(
      server.github,
      url(prototype!.id),
      writer.token,
      async () => {
        await recordGitHubBranchDeletion(prisma, {
          githubRepositoryId,
          branchName: prototype!.branchName,
          delivery: { id: randomUUID(), event: "delete", payloadDigest: "a".repeat(64) },
        })
        return prisma.prototype.findUniqueOrThrow({
          where: { id: prototype!.id },
          select: { branchDeletedAt: true, branchPresenceRevision: true },
        })
      },
    )

    expect(retired.branchDeletedAt).toBeInstanceOf(Date)
    expect(response.status).toBe(200)
    expect(
      await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } }),
    ).toMatchObject(retired)
    expect(
      await prisma.securityAudit.count({
        where: { action: "prototype.deleted", targetId: prototype!.id },
      }),
    ).toBe(1)
  })

  it("revokes the deleted prototype's export links and reports their revocation as pending", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "write")
    const {
      prototypes: [shared, other],
      url,
    } = await createPrototypes(server.url, "prototype/outdated", "prototype/other")
    const user = await prisma.user.create({ data: {} })
    const identity = await prisma.externalIdentity.create({
      data: { userId: user.id, provider: "github", issuer: "https://github.com", subject: "77" },
    })
    async function exportLink(prototypeId: string) {
      const build = await prisma.build.create({
        data: { prototypeId, number: 1, state: "successful" },
      })
      return prisma.shareLink.create({
        data: {
          prototypeId,
          buildId: build.id,
          createdById: user.id,
          createdByExternalIdentityId: identity.id,
          createdByLogin: "reviewer",
          publicId: randomUUID(),
          label: "Review",
          backend: "export",
          exportState: "active",
          expiresAt: new Date(Date.now() + 60_000),
        },
      })
    }
    const deletedLink = await exportLink(shared!.id)
    const otherLink = await exportLink(other!.id)

    const response = await remove(url(shared!.id), writer.token)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      notice: "Deleted prototype/outdated and its prototype/outdated branch.",
      revocationPending: true,
    })
    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: deletedLink.id },
        select: { revokedAt: true, exportState: true, policyRevision: true },
      }),
    ).toEqual({
      revokedAt: expect.any(Date) as Date,
      exportState: "revoking",
      policyRevision: deletedLink.policyRevision + 1,
    })
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: otherLink.id } })).toEqual(
      otherLink,
    )
  })

  it("retries an older serializable Build import after branch retirement", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "write")
    const {
      repository,
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/outdated")
    const currentBuild = await createCurrentBuild(prototype!.id)

    const auditLockAcquired = deferred<void>()
    const releaseAuditLock = deferred<void>()
    const auditLock = prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`LOCK TABLE "security_audits" IN SHARE MODE`
        auditLockAcquired.resolve()
        await releaseAuditLock.promise
      },
      { timeout: 25_000 },
    )
    let deletion: Promise<Response> | undefined
    let staleImport: ReturnType<typeof prepareGitHubBuildWithRetry> | undefined
    try {
      await Promise.race([auditLockAcquired.promise, auditLock])
      deletion = remove(url(prototype!.id), writer.token)
      expect(await observeLockWait("security_audits", deletion)).toBe("waiting")

      staleImport = prepareGitHubBuildWithRetry(prisma, {
        githubRepositoryId,
        branchName: prototype!.branchName,
        commitSha: "b".repeat(40),
        run: {
          runId: 1999n,
          runAttempt: 1,
          workflowUrl: "https://github.com/team/design/actions/runs/1999",
          createdAt: new Date("2026-10-09T00:00:00Z"),
        },
        author: null,
      })
      expect(await observeLockWait("pg_advisory_xact_lock", staleImport)).toBe("waiting")

      releaseAuditLock.resolve()
      const [response, prepared] = await Promise.all([deletion, staleImport, auditLock])
      expect(response.status).toBe(200)
      expect(prepared).toEqual({ status: "deleted-branch" })

      const retired = await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } })
      expect(retired.branchDeletedAt).toBeInstanceOf(Date)
      expect(retired.branchPresenceRevision).toBe(1)
      expect(retired.currentBuildId).toBe(currentBuild.id)
      expect(
        await prisma.prototype.findMany({
          where: { repositoryId: repository.id, branchName: prototype!.branchName },
        }),
      ).toEqual([retired])
      expect(await prisma.build.findMany({ where: { prototypeId: prototype!.id } })).toEqual([
        currentBuild,
      ])
    } finally {
      releaseAuditLock.resolve()
      await Promise.allSettled([auditLock, deletion, staleImport])
    }
  })

  it("keeps the prototype listed when GitHub refuses to delete its branch", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "maintain")
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/protected")

    server.github.contentsTokenStatus = 422
    const missingPermission = await remove(url(prototype!.id), writer.token)
    expect(missingPermission.status).toBe(403)
    expect(await missingPermission.json()).toEqual({
      error:
        "Hub's GitHub App cannot delete branches in this repository. Ask an organization owner to approve Contents read and write access for the App, then try again.",
    })

    server.github.contentsTokenStatus = 201
    server.github.deleteResponse = () =>
      Response.json({ message: "Cannot delete this protected branch." }, { status: 422 })
    const protectedBranch = await remove(url(prototype!.id), writer.token)
    expect(protectedBranch.status).toBe(409)
    expect(await protectedBranch.json()).toEqual({
      error:
        "GitHub did not delete the prototype/protected branch: Cannot delete this protected branch.",
    })

    expect(await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } })).toEqual(
      prototype,
    )
    expect(await prisma.securityAudit.count({ where: { action: "prototype.deleted" } })).toBe(0)
  })

  it("retires the prototype when its branch was already deleted on GitHub", async () => {
    const server = await openServer()
    const writer = await createMember(server.github, "admin")
    const {
      prototypes: [prototype],
      url,
    } = await createPrototypes(server.url, "prototype/gone")
    server.github.deleteResponse = () =>
      Response.json({ message: "Reference does not exist" }, { status: 422 })

    expect((await remove(url(prototype!.id), writer.token)).status).toBe(200)
    expect(
      (await prisma.prototype.findUniqueOrThrow({ where: { id: prototype!.id } })).branchDeletedAt,
    ).toBeInstanceOf(Date)
  })
})
