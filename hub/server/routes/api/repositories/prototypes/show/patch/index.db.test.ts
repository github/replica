import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import pg from "pg"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { getDatabaseUrl } from "../../../../../../../test/database/get-database-url"
import { waitForBlockedQuery } from "../../../../../../../test/database/wait-for-blocked-query"
import { waitForDatabaseLock } from "../../../../../../../test/database/wait-for-database-lock"
import { createApp } from "../../../../../../create-app"
import { endAllHubSessions } from "../../../../../../domains/session-revocation/end-all-hub-sessions"
import { prisma } from "../../../../../../integrations/prisma"
import { lockAuthenticationProviderForSessionRestore } from "../../../../../../repositories/authentication-providers/lock-authentication-provider-for-session-restore"
import { lockAuthenticationProvidersForPrototypeEdit } from "../../../../../../repositories/authentication-providers/lock-authentication-providers-for-prototype-edit"
import { lockEditablePrototype } from "../../../../../../repositories/prototypes/lock-editable-prototype"
import { createAuthenticationRouteDependencies } from "../../../../auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../../../../product/create-product-route-dependencies"

const origin = "http://127.0.0.1:5173"

interface HostedDraftProof {
  githubRepositoryId: number
  nameWithOwner: string
  branchName: string
  writers: { login: string; githubUserId: number }[]
}

async function openServer(
  options: { scopeGitHubMembers: boolean } = { scopeGitHubMembers: false },
) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const installationId = "456"
  const installationToken = "synthetic-draft-access"
  let proof: HostedDraftProof | null = null

  function allowHostedDraft(
    repository: { githubRepositoryId: bigint | null; nameWithOwner: string },
    prototype: { branchName: string },
    ...writers: HostedDraftProof["writers"]
  ) {
    if (!repository.githubRepositoryId) throw new Error("The draft needs a GitHub repository ID.")
    proof = {
      githubRepositoryId: Number(repository.githubRepositoryId),
      nameWithOwner: repository.nameWithOwner,
      branchName: prototype.branchName,
      writers,
    }
  }

  function requestGitHub(input: Parameters<typeof fetch>[0], init?: RequestInit) {
    const url = new URL(input instanceof Request ? input.url : input)
    if (proof && url.origin === "https://api.github.com") {
      const { githubRepositoryId, nameWithOwner, branchName, writers } = proof
      if (
        init?.method === "POST" &&
        url.pathname === `/app/installations/${installationId}/access_tokens`
      ) {
        if (typeof init.body !== "string") throw new Error("Missing GitHub repository IDs.")
        const payload: unknown = JSON.parse(init.body)
        expect(payload).toEqual({ repository_ids: [githubRepositoryId] })
        return Promise.resolve(Response.json({ token: installationToken }))
      }
      if (
        init?.method === "GET" &&
        new Headers(init.headers).get("authorization") === `Bearer ${installationToken}`
      ) {
        if (url.pathname === `/repositories/${githubRepositoryId}`) {
          return Promise.resolve(
            Response.json({ id: githubRepositoryId, full_name: nameWithOwner }),
          )
        }
        if (url.pathname === `/repos/${nameWithOwner}/branches/${encodeURIComponent(branchName)}`) {
          return Promise.resolve(Response.json({ name: branchName }))
        }
        const writer = writers.find(
          ({ login }) =>
            url.pathname === `/repos/${nameWithOwner}/collaborators/${login}/permission`,
        )
        if (writer) {
          return Promise.resolve(
            Response.json({ permission: "write", user: { id: writer.githubUserId } }),
          )
        }
      }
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
        ...options,
        githubRepositoryCredentials: { appId: "123", installationId, privateKey },
        requestGitHub,
      }),
    }),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  )
  const { port } = server.address() as AddressInfo
  return { allowHostedDraft, authentication, url: `http://127.0.0.1:${port}` }
}

async function createMember(
  options: { administrator?: boolean; profileProvider?: string; sessionExpiresInMs?: number } = {},
) {
  const provider = await prisma.authenticationProvider.findUniqueOrThrow({
    where: { key: "github" },
  })
  const login = randomUUID()
  const githubUserId = randomInt(1, 2 ** 47)
  const user = await prisma.user.create({
    data: {
      profile: { create: { provider: options.profileProvider ?? "github", login } },
    },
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
  const assignment = await prisma.membershipAssignment.create({
    data: {
      membershipId: membership.id,
      externalIdentityId: identity.id,
      ...(options.administrator
        ? { source: "BOOTSTRAP" as const, role: "ADMINISTRATOR" as const }
        : {
            providerRevisionId: provider.selectedRevisionId,
            providerAssignmentSubject: identity.subject,
            source: "AUTHENTICATION_PROVIDER" as const,
            role: "MEMBER" as const,
          }),
    },
  })
  const token = randomUUID()
  const session = await prisma.hubSession.create({
    data: {
      membershipId: membership.id,
      externalIdentityId: identity.id,
      providerRevisionId: provider.selectedRevisionId,
      digest: createHash("sha256").update(token).digest("hex"),
      revocationRevision: 0,
      expiresAt:
        options.sessionExpiresInMs === undefined
          ? new Date("2099-01-01T00:00:00Z")
          : new Date(Date.now() + options.sessionExpiresInMs),
    },
  })
  return { user, membership, assignment, session, token, login, githubUserId }
}

async function createPrototype(
  serverUrl: string,
  branchName: string,
  options: {
    authorId?: string
    draft?: boolean
    githubRepositoryId?: number
    grantExistingMembers?: boolean
    name?: string
  } = {},
) {
  const repository = await prisma.repository.create({
    data: {
      githubRepositoryId: options.githubRepositoryId ?? 1001,
      nameWithOwner: "team/design",
      defaultBranch: "main",
    },
  })
  if (options.grantExistingMembers !== false) {
    const memberships = await prisma.membership.findMany({ select: { id: true } })
    if (memberships.length) {
      await prisma.repositoryAccessGrant.createMany({
        data: memberships.map(({ id }) => ({
          membershipId: id,
          repositoryId: repository.id,
          observedAt: new Date(),
        })),
      })
    }
  }
  const prototype = await prisma.prototype.create({
    data: {
      repositoryId: repository.id,
      branchName,
      ...(options.draft
        ? {}
        : {
            authorId: options.authorId,
            name: options.name ?? branchName,
            registeredAt: new Date("2026-10-01T00:00:00Z"),
          }),
    },
  })
  const url = `${serverUrl}/api/repositories/${repository.id}/prototypes/${prototype.id}`
  return { repository, prototype, url }
}

function readPrototype(id: string) {
  return prisma.prototype.findUniqueOrThrow({ where: { id } })
}

function patch(url: string, token: string, body: unknown) {
  return fetch(url, {
    method: "PATCH",
    headers: { origin, cookie: `hub_session=${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("prototype PATCH API", () => {
  it("uses the session identity and current repository grant before editing metadata", async () => {
    const server = await openServer({ scopeGitHubMembers: true })
    const member = await createMember({ profileProvider: "entra" })
    const administrator = await createMember({ administrator: true })
    const { prototype, url } = await createPrototype(server.url, "prototype/scoped", {
      githubRepositoryId: 1001,
      grantExistingMembers: false,
      name: "Original",
    })
    const retained = await prisma.repository.create({
      data: { githubRepositoryId: 1002, nameWithOwner: "team/retained", defaultBranch: "main" },
    })
    await prisma.repositoryAccessGrant.create({
      data: {
        membershipId: member.membership.id,
        repositoryId: retained.id,
        observedAt: new Date(),
      },
    })

    expect((await patch(url, member.token, { name: "Denied" })).status).toBe(404)
    expect(await readPrototype(prototype.id)).toEqual(prototype)

    const adminEdit = await patch(url, administrator.token, { name: "Admin edit" })
    expect(adminEdit.status).toBe(200)
    expect(await adminEdit.json()).toMatchObject({ prototype: { name: "Admin edit" } })

    await prisma.repositoryAccessGrant.create({
      data: {
        membershipId: member.membership.id,
        repositoryId: prototype.repositoryId,
        observedAt: new Date(),
      },
    })
    const granted = await patch(url, member.token, { name: "Member edit", description: "Allowed" })
    expect(granted.status).toBe(200)
    expect(await granted.json()).toMatchObject({
      prototype: { name: "Member edit", description: "Allowed", canEdit: true },
    })
    const saved = await readPrototype(prototype.id)

    const restore = server.authentication.currentSession.restore.bind(
      server.authentication.currentSession,
    )
    vi.spyOn(server.authentication.currentSession, "restore").mockImplementationOnce(
      async (digest) => {
        const current = await restore(digest)
        await prisma.repositoryAccessGrant.deleteMany({
          where: { membershipId: member.membership.id, repositoryId: prototype.repositoryId },
        })
        return current
      },
    )
    expect((await patch(url, member.token, { name: "Revoked" })).status).toBe(404)
    expect(await readPrototype(prototype.id)).toEqual(saved)

    await prisma.repositoryAccessGrant.create({
      data: {
        membershipId: member.membership.id,
        repositoryId: prototype.repositoryId,
        observedAt: new Date(),
      },
    })
    await prisma.hubSession.update({
      where: { id: member.session.id },
      data: { endedAt: new Date() },
    })
    expect((await patch(url, member.token, { name: "Expired" })).status).toBe(401)
    expect(await readPrototype(prototype.id)).toEqual(saved)
  })

  it("renames a registered prototype and preserves its author, identity and Builds", async () => {
    const server = await openServer()
    const first = await createMember()
    const second = await createMember()
    const { repository, prototype, url } = await createPrototype(
      server.url,
      "prototype/registered",
      { authorId: first.user.id, name: "Original" },
    )
    const build = await prisma.build.create({
      data: { prototypeId: prototype.id, number: 1, state: "successful" },
    })
    await prisma.prototype.update({
      where: { id: prototype.id },
      data: { currentBuildId: build.id },
    })
    const visible = await fetch(url, { headers: { cookie: `hub_session=${first.token}` } })
    expect(visible.status).toBe(200)
    expect(await visible.json()).toMatchObject({ prototype: { canEdit: true } })

    const renamed = await patch(url, first.token, { name: " \u2003Welcome\u00a0 " })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toMatchObject({
      prototype: {
        id: prototype.id,
        repositoryId: repository.id,
        name: "Welcome",
        description: null,
        canEdit: true,
      },
      selectedBuild: { number: 1, prototypeId: prototype.id },
    })
    const registration = await readPrototype(prototype.id)
    expect(registration).toMatchObject({
      authorId: first.user.id,
      registeredAt: prototype.registeredAt,
      name: "Welcome",
    })

    const updated = await patch(url, second.token, { name: "Renamed" })
    expect(updated.status).toBe(200)
    expect(await updated.json()).toMatchObject({
      prototype: { name: "Renamed", description: null, canEdit: true },
    })
    expect(await readPrototype(prototype.id)).toMatchObject({
      id: prototype.id,
      authorId: first.user.id,
      registeredAt: registration.registeredAt,
      createdAt: prototype.createdAt,
      branchName: prototype.branchName,
      currentBuildId: build.id,
    })
    expect(await prisma.build.findUniqueOrThrow({ where: { id: build.id } })).toEqual(build)
  })

  it("accepts Unicode name limits and rejects invalid edits without changing a prototype", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/limits")
    const draft = await prisma.prototype.create({
      data: { repositoryId: prototype.repositoryId, branchName: "prototype/draft-limits" },
    })
    const draftUrl = `${server.url}/api/repositories/${prototype.repositoryId}/prototypes/${draft.id}`

    expect((await patch(draftUrl, member.token, { name: "\u0085\u00a0 " })).status).toBe(400)
    expect(
      (await patch(draftUrl, member.token, { name: "Valid", unsupported: "Extra" })).status,
    ).toBe(400)
    expect(await readPrototype(draft.id)).toEqual(draft)

    const empty = await patch(url, member.token, {})
    expect(empty.status).toBe(400)
    const blankName = await patch(url, member.token, { name: "\u0085\u00a0\u2003 " })
    expect(blankName.status).toBe(400)
    const longName = await patch(url, member.token, { name: "😀".repeat(256) })
    expect(longName.status).toBe(400)
    const nulName = await patch(url, member.token, { name: "Invalid\u0000name" })
    expect(nulName.status).toBe(400)
    const unpairedSurrogate = await patch(url, member.token, { name: "Invalid\uD800name" })
    expect(unpairedSurrogate.status).toBe(400)
    expect(await readPrototype(prototype.id)).toEqual(prototype)

    const maximum = await patch(url, member.token, { name: ` ${"😀".repeat(255)} ` })
    expect(maximum.status).toBe(200)
    expect(await maximum.json()).toMatchObject({
      prototype: { name: "😀".repeat(255) },
    })
    const saved = await readPrototype(prototype.id)
    const blankRegistered = await patch(url, member.token, { name: " " })
    expect(blankRegistered.status).toBe(400)
    expect(await readPrototype(prototype.id)).toEqual(saved)
  })

  it("uses detail visibility and preserves unknown first authors on retired branches", async () => {
    const server = await openServer()
    const member = await createMember()
    const repository = await prisma.repository.create({
      data: { githubRepositoryId: 1001, nameWithOwner: "team/design", defaultBranch: "trunk" },
    })
    await prisma.repositoryAccessGrant.create({
      data: {
        membershipId: member.membership.id,
        repositoryId: repository.id,
        observedAt: new Date(),
      },
    })
    const registeredAt = new Date("2026-10-01T00:00:00Z")
    const registration = { repositoryId: repository.id, registeredAt }
    const retired = await prisma.prototype.create({
      data: {
        repositoryId: repository.id,
        branchName: "prototype/retired",
        name: "Retired",
        registeredAt,
        branchDeletedAt: new Date("2026-10-02T00:00:00Z"),
      },
    })
    const retiredUrl = `${server.url}/api/repositories/${repository.id}/prototypes/${retired.id}`
    const response = await patch(retiredUrl, member.token, { name: "Edited" })
    expect(response.status).toBe(200)
    expect(await readPrototype(retired.id)).toMatchObject({
      authorId: null,
      registeredAt,
      branchDeletedAt: retired.branchDeletedAt,
    })
    const hidden = await prisma.prototype.createManyAndReturn({
      data: [
        { ...registration, branchName: "trunk", name: "Default" },
        { ...registration, branchName: "replica/install-workflow", name: "Installation" },
      ],
    })
    for (const prototype of hidden) {
      const denied = await patch(
        `${server.url}/api/repositories/${repository.id}/prototypes/${prototype.id}`,
        member.token,
        { name: "Changed" },
      )
      expect(denied.status).toBe(404)
      expect(await readPrototype(prototype.id)).toEqual(prototype)
    }
    const other = await prisma.repository.create({
      data: { githubRepositoryId: 1002, nameWithOwner: "team/other", defaultBranch: "main" },
    })
    await prisma.repositoryAccessGrant.create({
      data: { membershipId: member.membership.id, repositoryId: other.id, observedAt: new Date() },
    })
    const wrongRepository = await patch(
      `${server.url}/api/repositories/${other.id}/prototypes/${retired.id}`,
      member.token,
      { name: "Wrong repository" },
    )
    expect(wrongRepository.status).toBe(404)
    await prisma.repository.update({
      where: { id: repository.id },
      data: { removedAt: new Date() },
    })
    const removedRepository = await patch(retiredUrl, member.token, {
      name: "Removed repository",
    })
    expect(removedRepository.status).toBe(404)
    expect((await readPrototype(retired.id)).name).toBe("Edited")
  })

  it("checks origin before JSON parsing for every Express alias", async () => {
    const server = await openServer()
    const restore = vi.spyOn(server.authentication.currentSession, "restore")
    const path = `/api/repositories/${randomUUID()}/prototypes/${randomUUID()}`
    for (const address of [path, `${path.toUpperCase()}/`]) {
      const response = await fetch(`${server.url}${address}`, {
        method: "PATCH",
        headers: { origin: "https://other.example.test", "content-type": "application/json" },
        body: "{",
      })
      expect(response.status).toBe(403)
    }
    expect(restore).not.toHaveBeenCalled()
    const malformed = await fetch(`${server.url}${path}`, {
      method: "PATCH",
      headers: { origin, "content-type": "application/json" },
      body: "{",
    })
    expect(malformed.status).toBe(400)
  })

  it("rolls back metadata and repository changes when the prototype becomes unavailable", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, repository, url } = await createPrototype(server.url, "prototype/rollback")
    const draft = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "prototype/draft-rollback" },
    })
    server.allowHostedDraft(repository, draft, member)
    const draftUrl = `${server.url}/api/repositories/${repository.id}/prototypes/${draft.id}`
    const database = new pg.Client({ connectionString: getDatabaseUrl() })
    await database.connect()
    const trigger = `hide_repository_${randomUUID().replaceAll("-", "")}`
    try {
      await database.query(`
        CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          UPDATE repositories
          SET removed_at = clock_timestamp(), updated_at = clock_timestamp()
          WHERE id = NEW.repository_id;
          RETURN NEW;
        END $$;
        CREATE TRIGGER "${trigger}" AFTER UPDATE ON prototypes
        FOR EACH ROW EXECUTE FUNCTION "${trigger}"();
      `)
      const response = await patch(url, member.token, { name: "Changed" })
      expect(response.status).toBe(500)
      expect(await readPrototype(prototype.id)).toEqual(prototype)
      expect(await prisma.repository.findUniqueOrThrow({ where: { id: repository.id } })).toEqual(
        repository,
      )
      expect((await patch(draftUrl, member.token, { name: "Registered" })).status).toBe(500)
      expect(await readPrototype(draft.id)).toEqual(draft)
      expect(await prisma.repository.findUniqueOrThrow({ where: { id: repository.id } })).toEqual(
        repository,
      )
    } finally {
      await database.query(
        `DROP TRIGGER IF EXISTS "${trigger}" ON prototypes; DROP FUNCTION IF EXISTS "${trigger}"()`,
      )
      await database.end()
    }
  })

  it("holds repository visibility until the edit commits", async () => {
    const { repository, prototype } = await createPrototype("", "prototype/visibility")
    const database = new pg.Client({ connectionString: getDatabaseUrl() })
    const inspector = new pg.Client({ connectionString: getDatabaseUrl() })
    await Promise.all([database.connect(), inspector.connect()])
    let notifyEditReady!: () => void
    const editReady = new Promise<void>((resolve) => {
      notifyEditReady = resolve
    })
    let releaseEdit!: () => void
    const editGate = new Promise<void>((resolve) => {
      releaseEdit = resolve
    })
    let editPid: number | undefined
    let edit: Promise<void> | null = null
    let defaultBranchChange: Promise<pg.QueryResult> | null = null
    try {
      edit = prisma.$transaction(async (transaction) => {
        expect(await lockEditablePrototype(transaction, repository.id, prototype.id)).toMatchObject(
          { id: prototype.id, registeredAt: prototype.registeredAt },
        )
        const [connection] = await transaction.$queryRaw<Array<{ pid: number }>>`
          SELECT pg_backend_pid() AS pid
        `
        if (!connection) throw new Error("The edit transaction has no PostgreSQL connection.")
        editPid = connection.pid
        await transaction.prototype.update({
          where: { id: prototype.id },
          data: { name: "Edited" },
        })
        notifyEditReady()
        await editGate
      })
      await Promise.race([
        editReady,
        edit.then(() => {
          throw new Error("The edit finished before holding the repository lock.")
        }),
      ])
      if (editPid === undefined) throw new Error("The edit transaction has no PostgreSQL PID.")
      defaultBranchChange = database.query(
        `UPDATE repositories
         SET default_branch = 'trunk', updated_at = clock_timestamp()
         WHERE id = $1`,
        [repository.id],
      )
      await waitForBlockedQuery(inspector, editPid, "UPDATE repositories")

      releaseEdit()
      await edit
      await defaultBranchChange
      expect(await readPrototype(prototype.id)).toMatchObject({ name: "Edited" })
      expect(
        await prisma.repository.findUniqueOrThrow({ where: { id: repository.id } }),
      ).toMatchObject({ defaultBranch: "trunk" })
    } finally {
      releaseEdit()
      if (edit) await Promise.allSettled([edit])
      if (defaultBranchChange) await Promise.allSettled([defaultBranchChange])
      await Promise.all([database.end(), inspector.end()])
    }
  })

  it("allows session restoration to share provider locks", async () => {
    await openServer()
    let notifyLocksHeld!: () => void
    const locksHeld = new Promise<void>((resolve) => {
      notifyLocksHeld = resolve
    })
    let releaseLocks!: () => void
    const lockGate = new Promise<void>((resolve) => {
      releaseLocks = resolve
    })
    let edit: Promise<void> | null = null
    try {
      edit = prisma.$transaction(async (transaction) => {
        await lockAuthenticationProvidersForPrototypeEdit(transaction)
        notifyLocksHeld()
        await lockGate
      })
      await Promise.race([
        locksHeld,
        edit.then(() => {
          throw new Error("The transaction finished before holding provider locks.")
        }),
      ])
      const restoredProvider = await prisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`SET LOCAL lock_timeout = '1s'`
        return lockAuthenticationProviderForSessionRestore(transaction, "github")
      })
      expect(restoredProvider).not.toBeNull()
    } finally {
      releaseLocks()
      if (edit) await Promise.allSettled([edit])
    }
  })

  it("rejects an edit when its session expires while waiting for the prototype lock", async () => {
    const server = await openServer()
    const { repository, prototype, url } = await createPrototype(
      server.url,
      "prototype/session-expiry",
    )
    const database = new pg.Client({ connectionString: getDatabaseUrl() })
    await database.connect()
    let transactionOpen = false
    let edit: Promise<Response> | null = null
    try {
      await database.query("BEGIN")
      transactionOpen = true
      await database.query("SELECT id FROM prototypes WHERE id = $1 FOR UPDATE", [prototype.id])
      const member = await createMember({ sessionExpiresInMs: 3_000 })
      await prisma.repositoryAccessGrant.create({
        data: {
          membershipId: member.membership.id,
          repositoryId: repository.id,
          observedAt: new Date(),
        },
      })
      edit = patch(url, member.token, { name: "Expired" })
      await waitForDatabaseLock(getDatabaseUrl())
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.max(0, member.session.expiresAt.getTime() - Date.now() + 100)),
      )
      await database.query("COMMIT")
      transactionOpen = false
      expect((await edit).status).toBe(401)
      expect(await readPrototype(prototype.id)).toEqual(prototype)
    } finally {
      if (transactionOpen) await database.query("ROLLBACK")
      if (edit) await Promise.allSettled([edit])
      await database.end()
    }
  }, 15_000)

  it("commits an edit before global session revocation waiting on its lock", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/session-revocation")
    const database = new pg.Client({ connectionString: getDatabaseUrl() })
    const revoker = new pg.Client({ connectionString: getDatabaseUrl() })
    await Promise.all([database.connect(), revoker.connect()])
    let transactionOpen = false
    let edit: Promise<Response> | null = null
    let revisionUpdate: Promise<pg.QueryResult> | null = null
    try {
      await database.query("BEGIN")
      transactionOpen = true
      await database.query("SELECT id FROM prototypes WHERE id = $1 FOR UPDATE", [prototype.id])
      edit = patch(url, member.token, { name: "Before revocation" })
      await waitForDatabaseLock(getDatabaseUrl())
      revisionUpdate = revoker.query(`
        UPDATE session_revocation_states
        SET revision = revision + 1, updated_at = clock_timestamp()
        WHERE key = 'global'
        RETURNING revision
      `)
      await vi.waitFor(async () => {
        // Refresh activity data while the blocking transaction stays open.
        await database.query("SELECT pg_stat_clear_snapshot()")
        const waiting = await database.query<{ blocked: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_stat_activity
             WHERE datname = current_database()
               AND wait_event_type = 'Lock'
               AND query LIKE '%UPDATE session_revocation_states%'
           ) AS blocked`,
        )
        expect(waiting.rows[0]?.blocked).toBe(true)
      })
      await database.query("COMMIT")
      transactionOpen = false
      expect((await edit).status).toBe(200)
      await revisionUpdate
      const saved = await readPrototype(prototype.id)
      expect(saved.name).toBe("Before revocation")
      expect((await patch(url, member.token, { name: "After revocation" })).status).toBe(401)
      expect(await readPrototype(prototype.id)).toEqual(saved)
    } finally {
      if (transactionOpen) await database.query("ROLLBACK")
      if (edit) await Promise.allSettled([edit])
      if (revisionUpdate) await Promise.allSettled([revisionUpdate])
      await Promise.all([database.end(), revoker.end()])
    }
  })

  it("rejects missing sessions and session or assignment revocation after initial authentication", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/private")
    expect((await patch(url, "", { name: "Changed" })).status).toBe(401)
    const restore = server.authentication.currentSession.restore.bind(
      server.authentication.currentSession,
    )
    const restoreSpy = vi.spyOn(server.authentication.currentSession, "restore")
    restoreSpy.mockImplementationOnce(async (digest) => {
      const current = await restore(digest)
      await prisma.hubSession.update({
        where: { id: member.session.id },
        data: { endedAt: new Date() },
      })
      return current
    })
    expect((await patch(url, member.token, { name: "Changed" })).status).toBe(401)
    expect(await readPrototype(prototype.id)).toEqual(prototype)

    const other = await createMember()
    await prisma.repositoryAccessGrant.create({
      data: {
        membershipId: other.membership.id,
        repositoryId: prototype.repositoryId,
        observedAt: new Date(),
      },
    })
    restoreSpy.mockImplementationOnce(async (digest) => {
      const current = await restore(digest)
      await prisma.membershipAssignment.update({
        where: { id: other.assignment.id },
        data: { lifecycle: "REVOKED" },
      })
      return current
    })
    expect((await patch(url, other.token, { name: "Changed" })).status).toBe(401)
    expect(await readPrototype(prototype.id)).toEqual(prototype)
  })

  it("does not register a retired hosted draft or change its history", async () => {
    const server = await openServer()
    const member = await createMember()
    const { repository, prototype, url } = await createPrototype(server.url, "prototype/draft", {
      draft: true,
    })
    server.allowHostedDraft(repository, prototype, member)
    const branchDeletedAt = new Date("2026-10-02T00:00:00Z")
    const build = await prisma.build.create({
      data: { prototypeId: prototype.id, number: 1, state: "successful" },
    })
    const retired = await prisma.prototype.update({
      where: { id: prototype.id },
      data: { currentBuildId: build.id, branchDeletedAt },
    })

    expect((await patch(url, member.token, { name: "Welcome" })).status).toBe(404)
    expect(await readPrototype(prototype.id)).toEqual(retired)
    expect(await prisma.build.findUniqueOrThrow({ where: { id: build.id } })).toEqual(build)
  })

  it("does not register a hidden replica draft", async () => {
    const server = await openServer()
    const member = await createMember()
    const { repository, prototype, url } = await createPrototype(server.url, "prototype/internal", {
      draft: true,
    })
    server.allowHostedDraft(repository, prototype, member)
    const hidden = await prisma.prototype.update({
      where: { id: prototype.id },
      data: { replica: true },
    })
    expect((await patch(url, member.token, { name: "Hidden" })).status).toBe(404)
    expect(await readPrototype(prototype.id)).toEqual(hidden)
  })

  it("preserves the first registration when two members edit a draft concurrently", async () => {
    const server = await openServer()
    const first = await createMember()
    const second = await createMember()
    const { repository, prototype, url } = await createPrototype(
      server.url,
      "prototype/concurrent",
      {
        draft: true,
      },
    )
    server.allowHostedDraft(repository, prototype, first, second)
    const blocker = new pg.Client({ connectionString: getDatabaseUrl() })
    const inspector = new pg.Client({ connectionString: getDatabaseUrl() })
    await Promise.all([blocker.connect(), inspector.connect()])
    const suffix = randomUUID().replaceAll("-", "")
    const gate = `registration_${suffix}`
    const firstLock = 1729034823
    const secondLock = 1729034824
    let firstEdit: Promise<Response> | null = null
    let secondEdit: Promise<Response> | null = null
    let firstLocked = false
    let secondLocked = false
    try {
      await blocker.query(`
        CREATE FUNCTION "${gate}"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.name = 'First' THEN
            PERFORM pg_advisory_xact_lock(${firstLock});
          ELSIF NEW.name = 'Second' THEN
            PERFORM pg_advisory_xact_lock(${secondLock});
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER "${gate}" AFTER UPDATE ON prototypes
        FOR EACH ROW EXECUTE FUNCTION "${gate}"();
      `)
      await blocker.query("SELECT pg_advisory_lock($1)", [firstLock])
      firstLocked = true
      await blocker.query("SELECT pg_advisory_lock($1)", [secondLock])
      secondLocked = true
      const { pid: blockerPid } = (
        await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
      ).rows[0]!
      firstEdit = patch(url, first.token, { name: "First" })
      const firstPid = await Promise.race([
        waitForBlockedQuery(inspector, blockerPid, ""),
        firstEdit.then((response) => {
          expect(response.status).toBe(200)
          throw new Error("The first edit finished before the concurrent edit began.")
        }),
      ])
      secondEdit = patch(url, second.token, { name: "Second" })
      await waitForBlockedQuery(inspector, firstPid, "")
      await blocker.query("SELECT pg_advisory_unlock($1)", [firstLock])
      firstLocked = false
      expect((await firstEdit).status).toBe(200)
      await waitForBlockedQuery(inspector, blockerPid, "")
      const initial = await readPrototype(prototype.id)
      expect(initial).toMatchObject({
        name: "First",
        authorId: first.user.id,
      })
      expect(initial.registeredAt).toBeInstanceOf(Date)
      await blocker.query("SELECT pg_advisory_unlock($1)", [secondLock])
      secondLocked = false
      expect((await secondEdit).status).toBe(200)
      expect(await readPrototype(prototype.id)).toMatchObject({
        name: "Second",
        authorId: first.user.id,
        registeredAt: initial.registeredAt,
      })
    } finally {
      if (firstLocked) await blocker.query("SELECT pg_advisory_unlock($1)", [firstLock])
      if (secondLocked) await blocker.query("SELECT pg_advisory_unlock($1)", [secondLock])
      if (firstEdit) await Promise.allSettled([firstEdit])
      if (secondEdit) await Promise.allSettled([secondEdit])
      await blocker.query(
        `DROP TRIGGER IF EXISTS "${gate}" ON prototypes; DROP FUNCTION IF EXISTS "${gate}"()`,
      )
      await Promise.all([blocker.end(), inspector.end()])
    }
  })

  it("denies an admin edit blocked behind successful session revocation", async () => {
    const server = await openServer()
    const admin = await createMember({ administrator: true })
    const { prototype, url } = await createPrototype(server.url, "prototype/admin-revocation")
    const { revision } = await prisma.sessionRevocationState.findUniqueOrThrow({
      select: { revision: true },
      where: { key: "global" },
    })
    const authorizationId = randomUUID()
    await prisma.sensitiveAuthorization.create({
      data: {
        actorMembershipId: admin.membership.id,
        expiresAt: new Date(Date.now() + 60_000),
        externalIdentityId: admin.assignment.externalIdentityId,
        hubSessionId: admin.session.id,
        id: authorizationId,
        operation: "END_ALL_HUB_SESSIONS",
        targetMembershipIds: [],
        verifiedAt: new Date(),
      },
    })
    const viewer = await server.authentication.currentSession.restore(
      createHash("sha256").update(admin.token).digest("hex"),
    )
    expect(viewer).toMatchObject({ membershipId: admin.membership.id })
    const blocker = new pg.Client({ connectionString: getDatabaseUrl() })
    const inspector = new pg.Client({ connectionString: getDatabaseUrl() })
    await Promise.all([blocker.connect(), inspector.connect()])
    let blockerOpen = false
    let revocation: ReturnType<typeof endAllHubSessions> | null = null
    let edit: Promise<Response> | null = null
    try {
      await blocker.query("BEGIN")
      blockerOpen = true
      await blocker.query("SELECT id FROM hub_sessions WHERE id = $1 FOR UPDATE", [
        admin.session.id,
      ])
      const { pid: blockerPid } = (
        await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
      ).rows[0]!
      revocation = endAllHubSessions(prisma, {
        authorizationId,
        hubSessionId: admin.session.id,
      })
      const revocationPid = await waitForBlockedQuery(inspector, blockerPid, "hub_sessions")

      vi.spyOn(server.authentication.currentSession, "restore").mockResolvedValueOnce(viewer)
      edit = patch(url, admin.token, { name: "Must not commit" })
      await waitForBlockedQuery(inspector, revocationPid, "authentication_providers")

      await blocker.query("COMMIT")
      blockerOpen = false
      await expect(revocation).resolves.toMatchObject({ revision: revision + 1 })
      expect((await edit).status).toBe(401)
      expect(await readPrototype(prototype.id)).toEqual(prototype)
    } finally {
      if (blockerOpen) await blocker.query("ROLLBACK")
      if (revocation) await Promise.allSettled([revocation])
      if (edit) await Promise.allSettled([edit])
      await Promise.all([blocker.end(), inspector.end()])
    }
  }, 20_000)
})

describe("prototype descriptions", () => {
  it("registers a draft through its description and keeps its first author and Builds", async () => {
    const server = await openServer()
    const first = await createMember()
    const second = await createMember()
    const { repository, prototype, url } = await createPrototype(
      server.url,
      "prototype/description",
      {
        draft: true,
      },
    )
    server.allowHostedDraft(repository, prototype, first)
    const build = await prisma.build.create({
      data: { prototypeId: prototype.id, number: 1, state: "successful" },
    })
    await prisma.prototype.update({
      where: { id: prototype.id },
      data: { name: "\u0085Existing name\ufeff", currentBuildId: build.id },
    })

    const response = await patch(url, first.token, {
      description: "\u0085\u00a0\u2003Summary\nwith details\ufeff",
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      prototype: {
        id: prototype.id,
        name: "Existing name",
        description: "Summary\nwith details",
      },
      selectedBuild: { prototypeId: prototype.id, number: 1 },
    })
    const registered = await readPrototype(prototype.id)
    expect(registered).toMatchObject({
      authorId: first.user.id,
      name: "Existing name",
      description: "Summary\nwith details",
      currentBuildId: build.id,
    })
    expect(registered.registeredAt).toBeInstanceOf(Date)

    expect((await patch(url, second.token, { description: "Revised" })).status).toBe(200)
    expect(await readPrototype(prototype.id)).toMatchObject({
      authorId: first.user.id,
      registeredAt: registered.registeredAt,
      name: "Existing name",
      description: "Revised",
      currentBuildId: build.id,
      createdAt: prototype.createdAt,
    })
    expect(await prisma.build.findUniqueOrThrow({ where: { id: build.id } })).toEqual(build)
  })

  it("uses the branch name when a description registers an unnamed draft", async () => {
    const server = await openServer()
    const member = await createMember()
    const { repository, prototype, url } = await createPrototype(server.url, "prototype/unnamed", {
      draft: true,
    })
    server.allowHostedDraft(repository, prototype, member)

    expect((await patch(url, member.token, { description: "First description" })).status).toBe(200)
    const registered = await readPrototype(prototype.id)
    expect(registered).toMatchObject({
      name: prototype.branchName,
      description: "First description",
      authorId: member.user.id,
    })
    expect(registered.registeredAt).toBeInstanceOf(Date)
  })

  it("accepts 500 Unicode characters after trimming the description", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/description-limit")
    const description = "😀".repeat(500)

    const response = await patch(url, member.token, {
      name: "Updated together",
      description: `\u0085${description}\ufeff`,
    })
    expect(response.status).toBe(200)
    expect(await readPrototype(prototype.id)).toMatchObject({
      name: "Updated together",
      description,
    })
  })

  it("rejects a long description without partly editing or registering a draft", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/long-description", {
      draft: true,
    })

    expect(
      (await patch(url, member.token, { name: "Must not save", description: "😀".repeat(501) }))
        .status,
    ).toBe(400)
    expect(await readPrototype(prototype.id)).toEqual(prototype)
  })

  it("clears a whitespace-only description to NULL", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/clear-description")
    await prisma.prototype.update({
      where: { id: prototype.id },
      data: { description: "Previous description" },
    })

    const response = await patch(url, member.token, {
      description:
        "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff",
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ prototype: { description: null } })
    expect(await readPrototype(prototype.id)).toMatchObject({ description: null })
  })

  it("clears an empty description to NULL", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/empty-description")
    await prisma.prototype.update({
      where: { id: prototype.id },
      data: { description: "Previous description" },
    })

    expect((await patch(url, member.token, { description: "" })).status).toBe(200)
    expect(await readPrototype(prototype.id)).toMatchObject({ description: null })
  })

  it("rejects whitespace-only draft names written directly to the database", async () => {
    const server = await openServer()
    const { prototype } = await createPrototype(server.url, "prototype/blank-draft-name", {
      draft: true,
    })
    const whitespace =
      "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"

    await expect(prisma.$executeRaw`
      UPDATE prototypes SET name = ${whitespace} WHERE id = ${prototype.id}::uuid
    `).rejects.toThrow()
    expect(await readPrototype(prototype.id)).toEqual(prototype)
  })

  it("rejects whitespace-only draft descriptions written directly to the database", async () => {
    const server = await openServer()
    const { prototype } = await createPrototype(server.url, "prototype/blank-draft-description", {
      draft: true,
    })
    const whitespace =
      "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"

    await expect(prisma.$executeRaw`
      UPDATE prototypes SET description = ${whitespace} WHERE id = ${prototype.id}::uuid
    `).rejects.toThrow()
    expect(await readPrototype(prototype.id)).toEqual(prototype)
  })
})

describe("prototype start pages", () => {
  it("registers a draft through a start page with encoded spaces and percent signs", async () => {
    const server = await openServer()
    const member = await createMember()
    const { repository, prototype, url } = await createPrototype(
      server.url,
      "prototype/start-page",
      {
        draft: true,
      },
    )
    server.allowHostedDraft(repository, prototype, member)
    const startPage = "/welcome%20back/100%25?tab=first#/details"

    const response = await patch(url, member.token, { startPage })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      prototype: { id: prototype.id, name: prototype.branchName, startPage },
    })
    const registered = await readPrototype(prototype.id)
    expect(registered).toMatchObject({
      name: prototype.branchName,
      authorId: member.user.id,
    })
    expect(registered.registeredAt).toBeInstanceOf(Date)
  })

  it("reads a missing start page as root and preserves a saved page when omitted", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/default-page")
    const headers = { cookie: `hub_session=${member.token}` }
    const initial = await fetch(url, { headers })
    expect(initial.status).toBe(200)
    expect(await initial.json()).toMatchObject({ prototype: { startPage: "/" } })

    expect((await patch(url, member.token, { startPage: "/saved" })).status).toBe(200)
    expect((await patch(url, member.token, { name: "Renamed" })).status).toBe(200)
    expect((await patch(url, member.token, { description: "New description" })).status).toBe(200)
    const detail = await fetch(url, { headers })
    expect(detail.status).toBe(200)
    expect(await detail.json()).toMatchObject({ prototype: { startPage: "/saved" } })
  })

  it("reads a blank start page as root after clearing a saved page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/clear-page")

    expect((await patch(url, member.token, { startPage: "/saved" })).status).toBe(200)
    expect((await patch(url, member.token, { startPage: "" })).status).toBe(200)
    const response = await fetch(url, { headers: { cookie: `hub_session=${member.token}` } })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ prototype: { startPage: "/" } })
  })

  it.each([
    ["blank", ""],
    ["null", null],
  ])(
    "takes over a .prototype start page only when a %s edit changes it",
    async (_kind, startPage) => {
      const server = await openServer()
      const member = await createMember()
      const { prototype, url } = await createPrototype(server.url, "prototype/owned-page")
      const imported = {
        startPage: "/settings",
        startPageImportError: "Could not import .prototype.",
      }
      await prisma.prototype.update({ where: { id: prototype.id }, data: imported })

      expect((await patch(url, member.token, { name: "Renamed" })).status).toBe(200)
      expect((await patch(url, member.token, { startPage: " /settings " })).status).toBe(200)
      expect(await readPrototype(prototype.id)).toMatchObject({ ...imported, startPageSetAt: null })

      expect((await patch(url, member.token, { startPage })).status).toBe(200)
      const cleared = await readPrototype(prototype.id)
      expect(cleared).toMatchObject({ startPage: null, startPageImportError: null })
      expect(cleared.startPageSetAt).toBeInstanceOf(Date)
    },
  )

  it("accepts a start page of exactly 2048 UTF-8 bytes", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/page-limit")
    const startPage = `/${"a".repeat(2047)}`

    const response = await patch(url, member.token, { startPage })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ prototype: { startPage } })
  })

  it("rejects a start page over the byte limit even when its character count fits", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/page-byte-limit")

    expect((await patch(url, member.token, { startPage: `/${"é".repeat(1024)}` })).status).toBe(400)
    expect(await readPrototype(prototype.id)).toEqual(prototype)
  })

  it("rejects an external URL without partly applying other edits", async () => {
    const server = await openServer()
    const member = await createMember()
    const { prototype, url } = await createPrototype(server.url, "prototype/external-page")

    expect(
      (await patch(url, member.token, { name: "Must not save", startPage: "https://evil.test/" }))
        .status,
    ).toBe(400)
    expect(await readPrototype(prototype.id)).toEqual(prototype)
  })

  it("rejects a protocol-relative start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/relative-host")

    expect((await patch(url, member.token, { startPage: "//evil.test/page" })).status).toBe(400)
  })

  it("rejects an encoded protocol-relative start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/encoded-host")

    expect((await patch(url, member.token, { startPage: "/%2fevil.test/page" })).status).toBe(400)
  })

  it("rejects parent traversal in a start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/traversal")

    expect((await patch(url, member.token, { startPage: "/safe/../secret" })).status).toBe(400)
  })

  it("rejects encoded parent traversal in a start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/encoded-traversal")

    expect((await patch(url, member.token, { startPage: "/safe/%2e%2e/secret" })).status).toBe(400)
  })

  it("rejects nested encoding that hides parent traversal", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/nested-traversal")

    expect((await patch(url, member.token, { startPage: "/safe/%252e%252e/secret" })).status).toBe(
      400,
    )
  })

  it("rejects a control character in a start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/control-page")

    expect((await patch(url, member.token, { startPage: "/safe\npage" })).status).toBe(400)
  })

  it("rejects an encoded control character in a start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/encoded-control")

    expect((await patch(url, member.token, { startPage: "/safe?query=%00" })).status).toBe(400)
  })

  it("rejects a backslash in a start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/backslash-page")

    expect((await patch(url, member.token, { startPage: "/safe\\page" })).status).toBe(400)
  })

  it("rejects an encoded backslash in a start page", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/encoded-backslash")

    expect((await patch(url, member.token, { startPage: "/safe%5cpage" })).status).toBe(400)
  })

  it("rejects the reserved preview authorization path", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/reserved-page")

    expect((await patch(url, member.token, { startPage: "/__replica/authorize" })).status).toBe(400)
  })

  it("rejects an encoded reserved preview path", async () => {
    const server = await openServer()
    const member = await createMember()
    const { url } = await createPrototype(server.url, "prototype/encoded-reserved")

    expect(
      (await patch(url, member.token, { startPage: "/%2ereplica-internal/page" })).status,
    ).toBe(400)
  })
})
