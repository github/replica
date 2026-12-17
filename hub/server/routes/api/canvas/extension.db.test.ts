import { execFileSync } from "node:child_process"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdir, readFile, realpath, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { expect, it, vi } from "vitest"
import { z } from "zod"

import { createHubClient } from "../../../../../.github/extensions/replica-prototype/create-hub-client/index.mjs"
import { getDatabaseUrl } from "../../../../test/database/get-database-url"
import { waitForBlockedQuery } from "../../../../test/database/wait-for-blocked-query"
import { withFailingSecurityAudit } from "../../../../test/database/with-failing-security-audit"
import type {
  AgentEvaluationAuthority,
  AgentEvaluationResult,
} from "../../../domains/decision-model/types"
import { createApp } from "../../../create-app"
import { createLogger } from "../../../integrations/pino/create-logger"
import { prisma } from "../../../integrations/prisma"
import { rotateCanvasAccess } from "../../../repositories/canvas/grants"
import { createAuthenticationRouteDependencies } from "../auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../product/create-product-route-dependencies"

// Native Windows starts PowerShell to verify the credential store on each access.
const timeout = process.platform === "win32" ? 180_000 : 40_000

it("pairs, reopens, and renews a local Canvas connection", { timeout }, async () => {
  const root = fileURLToPath(
    new URL(`../../../../.local/canvas-test-${randomUUID()}/`, import.meta.url),
  )
  const repositoryPath = join(root, ".local", "prototypes", "example")
  const server = createServer()
  await mkdir(repositoryPath, { recursive: true })
  try {
    execFileSync("git", ["init", "--initial-branch=main", "--quiet"], { cwd: repositoryPath })
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Local developer",
        "-c",
        "user.email=local@example.test",
        "commit",
        "--allow-empty",
        "--no-gpg-sign",
        "-m",
        "Synthetic checkout",
        "--quiet",
      ],
      { cwd: repositoryPath },
    )
    execFileSync("git", ["switch", "--create", "prototype/example", "--quiet"], {
      cwd: repositoryPath,
    })
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "local/example", defaultBranch: "main", localPath: repositoryPath },
    })
    const prototype = await prisma.prototype.create({
      data: {
        repositoryId: repository.id,
        branchName: "prototype/example",
        name: "Example draft",
        startPageSetAt: new Date("2026-11-20T12:00:00Z"),
        startPageImportError: "Could not import .prototype.",
      },
    })
    const commitSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repositoryPath,
      encoding: "utf8",
    }).trim()
    const build = await prisma.build.create({
      data: {
        prototypeId: prototype.id,
        number: 1,
        commitSha,
        state: "successful",
        startedAt: new Date("2026-11-20T12:00:00Z"),
        finishedAt: new Date("2026-11-20T12:01:00Z"),
      },
    })

    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const authentication = await createAuthenticationRouteDependencies(
      {
        NODE_ENV: "development",
        DATABASE_URL: process.env.DATABASE_URL,
        HUB_LOCAL_SIGN_IN: "true",
        HUB_APPLICATION_ORIGIN: origin,
        HUB_AUTHENTICATION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        HUB_BOOTSTRAP_SECRET: "synthetic-bootstrap-secret-for-canvas-test",
      },
      () => {
        throw new Error("The Canvas test must not reach an outside provider.")
      },
    )
    let repositoryPermission: "read" | "admin" = "admin"
    const product = Object.assign(createProductRouteDependencies(), {
      getRepositoryPermission: vi.fn(() => Promise.resolve(repositoryPermission)),
    })
    const evaluate = vi
      .fn<(input: { authority: AgentEvaluationAuthority }) => Promise<AgentEvaluationResult>>()
      .mockImplementation(({ authority }) =>
        Promise.resolve({
          evaluationId: randomUUID(),
          status: "fresh",
          environment: "fixture",
          guidance: { available: false, notice: "Fixture only." },
          context: {
            repositoryId: authority.repositoryId,
            prototypeId: authority.prototypeId,
            buildId: authority.buildId,
            branch: authority.branch,
            commitSha: authority.commitSha,
          },
          model: {
            candidateId: randomUUID(),
            runtimeCandidateId: "runtime-candidate",
            promotionGeneration: 1,
          },
          screenshotSetDigest: `sha256:${"a".repeat(64)}`,
          findings: [],
        }),
      )
    server.on(
      "request",
      createApp({
        authentication,
        agentVisualCritic: { evaluate },
        product,
        logger: createLogger({ level: "silent" }),
      }),
    )
    function openExtension() {
      return createHubClient(
        { repositoryPath, target: { repository: "local/example" } },
        { origin, directory: join(root, "canvas-store") },
      )
    }
    const extension = openExtension()
    const pairing = await extension.pair()
    const returnTo = new URL(pairing.verificationUrl).pathname
    const approvalPath = `/api/canvas/approvals/${pairing.userCode}`
    expect(new URL(pairing.verificationUrl).origin).toBe(origin)
    expect((await fetch(origin + approvalPath)).status).toBe(401)

    const start = await fetch(`${origin}/api/auth/local/start`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: origin },
      body: new URLSearchParams({ return_to: returnTo }),
    })
    expect(start.status).toBe(303)
    const authCookies = start.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";", 1)[0])
      .join("; ")
    const callback = await fetch(new URL(start.headers.get("location")!, origin), {
      redirect: "manual",
      headers: { Cookie: authCookies },
    })
    expect(callback.headers.get("location")).toBe(returnTo)
    const session = callback.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("hub_session="))!
      .split(";", 1)[0]!
    function browser(path: string, method = "GET") {
      return fetch(origin + path, {
        method,
        headers: { Cookie: session, Origin: origin },
      })
    }
    expect((await browser("/api/canvas/pairings", "POST")).status).toBe(403)
    const approval = z
      .object({ code: z.string(), repository: z.string(), expiresAt: z.iso.datetime() })
      .strict()
      .parse(await (await browser(approvalPath)).json())
    expect(approval.code).toBe(pairing.userCode)
    expect(approval.repository).toBe("local/example")

    function canvas(path: string, body: unknown, method = "POST", rotation = true) {
      return fetch(origin + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(rotation ? { "X-Replica-Canvas-Refresh-Rotation": "1" } : {}),
        },
        body: JSON.stringify(body),
      })
    }
    // An untracked name starts like a tracked one, so the response cannot reveal tracked names.
    const untracked = await canvas("/api/canvas/pairings", {
      repository: "private/untracked",
      renewable: true,
    })
    expect(untracked.status).toBe(201)
    const untrackedPairing = z
      .object({ userCode: z.string(), deviceCode: z.string() })
      .parse(await untracked.json())
    const startAudits = await prisma.securityAudit.findMany({
      where: { action: "canvas_pairing.create" },
      orderBy: { createdAt: "asc" },
      select: { repositoryId: true },
    })
    expect(startAudits.map(({ repositoryId }) => repositoryId)).toEqual([repository.id, null])
    expect(
      (await browser(`/api/canvas/approvals/${untrackedPairing.userCode}`, "POST")).status,
    ).toBe(404)
    expect(
      await (
        await canvas("/api/canvas/pairings/token", { device_code: untrackedPairing.deviceCode })
      ).json(),
    ).toEqual({ status: "pending" })

    expect((await browser(approvalPath, "POST")).status).toBe(200)
    expect(await extension.poll()).toEqual({ status: "approved" })
    expect(await openExtension().status({ register: false })).toMatchObject({
      state: "connected",
      repository: "local/example",
      prototype: {
        name: "Example draft",
        viewerLogin: "local-developer",
        canRegister: false,
        startPage: null,
        startPageSet: true,
        startPageImportError: "Could not import .prototype.",
      },
    })
    await expect(
      extension.request("/api/canvas/decision-model/evaluations", {
        method: "POST",
        body: {
          branch: "prototype/example",
          commitSha,
          currentRoute: "/",
          screenshots: [
            {
              route: "/",
              viewport: "desktop",
              theme: "light",
              dataBase64: "cG5n",
            },
          ],
        },
      }),
    ).resolves.toMatchObject({
      context: { repositoryId: repository.id, prototypeId: prototype.id, buildId: build.id },
    })
    const firstAuthority = evaluate.mock.calls[0]?.[0].authority
    expect(typeof firstAuthority?.actorMembershipId).toBe("string")
    expect(firstAuthority).toMatchObject({
      repositoryId: repository.id,
      prototypeId: prototype.id,
      buildId: build.id,
      branch: "prototype/example",
      commitSha,
    })
    await expect(
      extension.request("/api/canvas/decision-model/evaluations", {
        method: "POST",
        body: {
          branch: "prototype/example",
          commitSha: "b".repeat(40),
          currentRoute: "/",
          screenshots: [
            {
              route: "/",
              viewport: "desktop",
              theme: "light",
              dataBase64: "cG5n",
            },
          ],
        },
      }),
    ).resolves.toMatchObject({ context: { buildId: null } })
    expect(evaluate.mock.calls.at(-1)?.[0].authority).toMatchObject({
      commitSha: "b".repeat(40),
      buildId: null,
    })
    repositoryPermission = "read"
    await expect(
      extension.request("/api/canvas/decision-model/evaluations", {
        method: "POST",
        body: {
          branch: "prototype/example",
          commitSha,
          currentRoute: "/",
          screenshots: [],
        },
      }),
    ).rejects.toMatchObject({ statusCode: 403 })
    repositoryPermission = "admin"
    await expect(
      extension.request("/api/canvas/decision-model/evaluations", {
        method: "POST",
        body: {
          branch: "main",
          commitSha,
          currentRoute: "/",
          screenshots: [
            {
              route: "/",
              viewport: "desktop",
              theme: "light",
              dataBase64: "cG5n",
            },
          ],
        },
      }),
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(
      (
        await fetch(`${origin}/api/canvas/decision-model/evaluations`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "x".repeat(1024 * 1024),
        })
      ).status,
    ).toBe(401)

    const restoredSession = await browser("/api/auth/session")
    expect(restoredSession.status).toBe(200)
    const { userId } = z.object({ userId: z.uuid() }).parse(await restoredSession.json())
    const list = z
      .object({
        viewerId: z.uuid(),
        connections: z.array(
          z
            .object({
              id: z.number(),
              repository: z.string(),
              expiresAt: z.iso.datetime(),
              inactiveAt: z.iso.datetime(),
            })
            .strict(),
        ),
      })
      .strict()
      .parse(await (await browser("/api/canvas/connections")).json())
    expect(list.viewerId).toBe(userId)
    expect(list.connections.map(({ repository }) => repository)).toEqual(["local/example"])
    const id = list.connections[0]!.id
    const credentialPath = join(
      root,
      "canvas-store",
      `${createHash("sha256")
        .update(`${origin}\nlocal/example\n${await realpath(repositoryPath)}`)
        .digest("hex")}.json`,
    )
    const replacedRefresh = z
      .object({ refreshToken: z.string() })
      .parse(JSON.parse(await readFile(credentialPath, "utf8"))).refreshToken
    const original = await prisma.canvasGrant.findUniqueOrThrow({ where: { id } })
    const withoutRotation = await canvas(
      "/api/canvas/connection/renewal",
      { refresh_token: replacedRefresh },
      "POST",
      false,
    )
    expect(withoutRotation.status).toBe(401)
    expect(await prisma.canvasGrant.findUniqueOrThrow({ where: { id } })).toEqual(original)
    expect(await prisma.canvasRefreshToken.count({ where: { grantId: id } })).toBe(0)
    await prisma.canvasGrant.update({ where: { id }, data: { expiresAt: new Date(0) } })
    expect(await extension.status({ register: false })).toMatchObject({ state: "connected" })
    const renewed = await prisma.canvasGrant.findUniqueOrThrow({ where: { id } })
    expect(renewed.tokenDigest).not.toBe(original.tokenDigest)
    expect(renewed.inactiveAt).toEqual(original.inactiveAt)
    expect(renewed.refreshDigest).toBe(original.refreshDigest)
    const [pending] = await prisma.canvasRefreshToken.findMany({
      where: { grantId: id, retiredAt: null },
    })
    expect(pending).toBeDefined()

    const oldDigest = createHash("sha256").update("old retired token").digest("hex")
    const recentDigest = createHash("sha256").update("recent retired token").digest("hex")
    const retentionBoundary = Date.now() - 30 * 86_400_000
    await prisma.canvasRefreshToken.createMany({
      data: [
        { grantId: id, digest: oldDigest, retiredAt: new Date(retentionBoundary - 60_000) },
        { grantId: id, digest: recentDigest, retiredAt: new Date(retentionBoundary + 60_000) },
      ],
    })
    await prisma.canvasGrant.update({ where: { id }, data: { expiresAt: new Date(0) } })
    expect(await openExtension().status({ register: false })).toMatchObject({
      state: "connected",
    })
    const promoted = await prisma.canvasGrant.findUniqueOrThrow({ where: { id } })
    expect(promoted.refreshDigest).toBe(pending!.digest)
    expect(await prisma.canvasRefreshToken.findUnique({ where: { digest: oldDigest } })).toBeNull()
    expect(
      await prisma.canvasRefreshToken.findUnique({ where: { digest: recentDigest } }),
    ).not.toBeNull()

    // Rotate twice more so the original refresh token is several generations old.
    for (let rotation = 0; rotation < 2; rotation++) {
      await prisma.canvasGrant.update({ where: { id }, data: { expiresAt: new Date(0) } })
      expect(await extension.status({ register: false })).toMatchObject({ state: "connected" })
    }
    const retired = await prisma.canvasRefreshToken.findMany({
      where: { grantId: id, retiredAt: { not: null } },
      select: { digest: true },
    })
    expect(retired).toHaveLength(4)
    expect(retired.map(({ digest }) => digest)).toEqual(
      expect.arrayContaining([original.refreshDigest, promoted.refreshDigest]),
    )

    // Unknown credentials, and pairing codes that can no longer be used, record one denied audit
    // per operation without changing responses.
    const unknownRefresh = `rr_${"u".repeat(43)}`
    await prisma.canvasPairing.updateMany({
      where: { userCode: untrackedPairing.userCode },
      data: { expiresAt: new Date(Date.now() - 1000) },
    })
    function audits(action: string) {
      return prisma.securityAudit.count({ where: { action } })
    }
    const unknownOperations = [
      {
        action: "canvas_connection.renew",
        attempt: async () =>
          expect(
            (await canvas("/api/canvas/connection/renewal", { refresh_token: unknownRefresh }))
              .status,
          ).toBe(401),
      },
      {
        action: "canvas_pairing.consume",
        attempt: async () => {
          for (const deviceCode of ["d".repeat(43), untrackedPairing.deviceCode]) {
            const polled = await canvas("/api/canvas/pairings/token", { device_code: deviceCode })
            expect(polled.status).toBe(200)
            expect(await polled.json()).toEqual({ status: "expired" })
          }
        },
      },
      {
        action: "canvas_connection.revoke",
        attempt: async () => {
          expect(
            (
              await canvas(
                "/api/canvas/connection/renewal",
                { refresh_token: unknownRefresh },
                "DELETE",
              )
            ).status,
          ).toBe(204)
          expect(
            (
              await fetch(`${origin}/api/canvas/connection`, {
                method: "DELETE",
                headers: { Authorization: `Bearer rp_${"u".repeat(43)}` },
              })
            ).status,
          ).toBe(401)
        },
      },
    ]
    // A denial audit that fails to write leaves the hour's audit allowance unused.
    for (const [action, path, body] of [
      [
        "canvas_connection.renew",
        "/api/canvas/connection/renewal",
        { refresh_token: unknownRefresh },
      ],
      ["canvas_pairing.consume", "/api/canvas/pairings/token", { device_code: "d".repeat(43) }],
    ] as const) {
      await withFailingSecurityAudit(action, async () => {
        expect((await canvas(path, body)).status).toBe(500)
      })
    }
    for (const { action, attempt } of unknownOperations) {
      const before = await audits(action)
      for (let repeat = 0; repeat < 3; repeat++) await attempt()
      expect(await audits(action)).toBe(before + 1)
    }

    expect(
      (await canvas("/api/canvas/connection/renewal", { refresh_token: replacedRefresh })).status,
    ).toBe(401)
    expect((await prisma.canvasGrant.findUniqueOrThrow({ where: { id } })).revokedAt).not.toBeNull()
    expect(
      await prisma.securityAudit.findFirst({
        where: { action: "canvas_connection.revoke", targetId: String(id) },
        select: { context: true },
      }),
    ).toMatchObject({ context: { reason: "refresh_token_reused" } })
    expect(await extension.status({ register: false })).toMatchObject({ state: "disconnected" })

    const repaired = await extension.pair()
    expect((await browser(`/api/canvas/approvals/${repaired.userCode}`, "POST")).status).toBe(200)
    expect(await extension.poll()).toEqual({ status: "approved" })
    const [reconnected] = z
      .object({ connections: z.array(z.object({ id: z.number() })) })
      .parse(await (await browser("/api/canvas/connections")).json()).connections

    // Renewing twice with the current token, as a retry after a lost response does, keeps both
    // pending tokens usable. Using one retires the other.
    const currentRefresh = z
      .object({ refreshToken: z.string() })
      .parse(JSON.parse(await readFile(credentialPath, "utf8"))).refreshToken
    async function renewWith(refreshToken: string) {
      const response = await canvas("/api/canvas/connection/renewal", {
        refresh_token: refreshToken,
      })
      expect(response.status).toBe(200)
      return z.object({ refreshToken: z.string() }).parse(await response.json()).refreshToken
    }
    const firstPending = await renewWith(currentRefresh)
    const secondPending = await renewWith(currentRefresh)
    const capDigests = Array.from({ length: 999 }, (_, index) =>
      createHash("sha256").update(`retained-${index}`).digest("hex"),
    )
    await prisma.canvasRefreshToken.createMany({
      data: capDigests.map((digest) => ({
        grantId: reconnected!.id,
        digest,
        retiredAt: new Date(),
      })),
    })
    const beforeCap = await prisma.canvasGrant.findUniqueOrThrow({
      where: { id: reconnected!.id },
    })
    const beforeCapTokens = await prisma.canvasRefreshToken.findMany({
      where: { grantId: reconnected!.id },
      orderBy: { digest: "asc" },
    })
    const atCap = await canvas("/api/canvas/connection/renewal", {
      refresh_token: firstPending,
    })
    expect(atCap.status).toBe(429)
    expect(Number(atCap.headers.get("retry-after"))).toBeGreaterThan(0)
    expect(await prisma.canvasGrant.findUniqueOrThrow({ where: { id: reconnected!.id } })).toEqual(
      beforeCap,
    )
    expect(
      await prisma.canvasRefreshToken.findMany({
        where: { grantId: reconnected!.id },
        orderBy: { digest: "asc" },
      }),
    ).toEqual(beforeCapTokens)
    await prisma.canvasRefreshToken.updateMany({
      where: { digest: capDigests[0] },
      data: { retiredAt: new Date(Date.now() - 30 * 86_400_000 - 60_000) },
    })
    await renewWith(firstPending)
    expect(
      await prisma.canvasRefreshToken.count({
        where: { digest: capDigests[0] },
      }),
    ).toBe(0)
    expect(
      await prisma.canvasRefreshToken.count({
        where: { grantId: reconnected!.id, retiredAt: { not: null } },
      }),
    ).toBe(1_000)

    // Pending tokens are capped, so the current token cannot stage tokens indefinitely.
    for (let renewal = 0; renewal < 9; renewal++) await renewWith(firstPending)
    expect(
      (await canvas("/api/canvas/connection/renewal", { refresh_token: firstPending })).status,
    ).toBe(401)
    expect(
      (await prisma.canvasGrant.findUniqueOrThrow({ where: { id: reconnected!.id } })).revokedAt,
    ).toBeNull()

    // Disconnecting with a retired token revokes the connection instead of leaving it active.
    expect(
      (await canvas("/api/canvas/connection/renewal", { refresh_token: secondPending }, "DELETE"))
        .status,
    ).toBe(204)
    expect(
      (await prisma.canvasGrant.findUniqueOrThrow({ where: { id: reconnected!.id } })).revokedAt,
    ).not.toBeNull()
    expect(
      await prisma.securityAudit.findFirst({
        where: { action: "canvas_connection.revoke", targetId: String(reconnected!.id) },
        select: { context: true },
      }),
    ).toMatchObject({ context: { reason: "refresh_token_reused" } })
    expect(await prisma.canvasRefreshToken.count({ where: { grantId: reconnected!.id } })).toBe(0)
    expect(await extension.status({ register: false })).toMatchObject({ state: "disconnected" })

    // Extensions that do not store rotated refresh tokens cannot renew.
    const legacy = await canvas(
      "/api/canvas/pairings",
      { repository: "local/example", renewable: true },
      "POST",
      false,
    )
    expect(legacy.status).toBe(201)
    expect(await legacy.json()).toMatchObject({ refreshToken: null })
    expect(
      (
        await canvas(
          "/api/canvas/connection/renewal",
          { refresh_token: firstPending },
          "POST",
          false,
        )
      ).status,
    ).toBe(401)

    const replaced = await extension.pair()
    expect((await browser(`/api/canvas/approvals/${replaced.userCode}`, "POST")).status).toBe(200)
    expect(await extension.poll()).toEqual({ status: "approved" })
    const [latest] = z
      .object({ connections: z.array(z.object({ id: z.number() })) })
      .parse(await (await browser("/api/canvas/connections")).json()).connections
    const latestRefresh = z
      .object({ refreshToken: z.string() })
      .parse(JSON.parse(await readFile(credentialPath, "utf8"))).refreshToken
    const winningPending = await renewWith(latestRefresh)
    const losingPending = await renewWith(latestRefresh)
    const inspector = new pg.Client({ connectionString: getDatabaseUrl() })
    await inspector.connect()
    try {
      let loser!: Promise<Response>
      await prisma.$transaction(async (transaction) => {
        const [backend] = await transaction.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid
        `
        await transaction.$queryRaw`SELECT id FROM canvas_grants WHERE id = ${latest!.id} FOR UPDATE`
        loser = canvas("/api/canvas/connection/renewal", { refresh_token: losingPending })
        await waitForBlockedQuery(inspector, backend!.pid, "canvas_grants")
        expect(
          await rotateCanvasAccess(
            transaction,
            latest!.id,
            createHash("sha256").update(winningPending).digest("hex"),
            {
              tokenDigest: createHash("sha256").update("race access").digest("hex"),
              nextRefreshDigest: createHash("sha256").update("race refresh").digest("hex"),
            },
            { access: 15 * 60_000, retiredRetention: 30 * 86_400_000 },
          ),
        ).not.toBeNull()
        expect(
          (await transaction.canvasGrant.findUniqueOrThrow({ where: { id: latest!.id } }))
            .refreshDigest,
        ).toBe(createHash("sha256").update(winningPending).digest("hex"))
      })
      expect((await loser).status).toBe(401)
      expect(
        (await prisma.canvasGrant.findUniqueOrThrow({ where: { id: latest!.id } })).revokedAt,
      ).not.toBeNull()
      expect(
        await prisma.securityAudit.findFirst({
          where: { action: "canvas_connection.revoke", targetId: String(latest!.id) },
          select: { context: true },
        }),
      ).toMatchObject({ context: { reason: "refresh_token_reused" } })
    } finally {
      await inspector.end()
    }
    expect(await (await browser("/api/canvas/connections")).json()).toEqual({
      viewerId: userId,
      connections: [],
    })
    expect(await extension.status({ register: false })).toMatchObject({ state: "disconnected" })
    await expect(
      extension.request("/api/canvas/decision-model/evaluations", {
        method: "POST",
        body: {
          branch: "prototype/example",
          commitSha,
          currentRoute: "/",
          screenshots: [],
        },
      }),
    ).rejects.toMatchObject({ statusCode: 401 })
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
    await rm(root, { force: true, recursive: true })
  }
})

it("lets a signed-in GitHub managed user with an underscore login approve a pairing", async () => {
  const server = createServer()
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const authentication = await createAuthenticationRouteDependencies(
      {
        NODE_ENV: "development",
        DATABASE_URL: process.env.DATABASE_URL,
        HUB_LOCAL_SIGN_IN: "true",
        HUB_APPLICATION_ORIGIN: origin,
        HUB_AUTHENTICATION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        HUB_BOOTSTRAP_SECRET: "synthetic-bootstrap-secret-for-canvas-test",
      },
      () => {
        throw new Error("The Canvas test must not reach an outside provider.")
      },
    )
    const getRepositoryPermission = vi.fn(() => Promise.resolve("write" as const))
    server.on(
      "request",
      createApp({
        authentication,
        product: Object.assign(createProductRouteDependencies(), { getRepositoryPermission }),
        logger: createLogger({ level: "silent" }),
      }),
    )
    const sessionSecret = randomBytes(32).toString("base64url")
    const providerId = randomUUID()
    const providerRevisionId = randomUUID()
    const userId = randomUUID()
    const externalIdentityId = randomUUID()
    const membershipId = randomUUID()
    await prisma.$transaction(async (transaction) => {
      await transaction.authenticationProvider.create({
        data: { enabled: false, id: providerId, key: "github" },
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
      await transaction.user.create({
        data: {
          id: userId,
          profile: { create: { provider: "github", login: "mona_octo", name: "Mona" } },
        },
      })
      await transaction.externalIdentity.create({
        data: {
          id: externalIdentityId,
          issuer: "https://github.com",
          provider: "github",
          subject: "1001",
          userId,
        },
      })
      await transaction.membership.create({ data: { id: membershipId, userId } })
      await transaction.membershipAssignment.create({
        data: {
          externalIdentityId,
          membershipId,
          providerAssignmentSubject: "1001",
          providerRevisionId,
          role: "MEMBER",
          source: "AUTHENTICATION_PROVIDER",
        },
      })
      await transaction.hubSession.create({
        data: {
          digest: createHash("sha256").update(sessionSecret).digest("hex"),
          expiresAt: new Date(Date.now() + 60 * 60_000),
          externalIdentityId,
          membershipId,
          providerRevisionId,
          revocationRevision: 0,
        },
      })
      await transaction.repository.create({
        data: {
          nameWithOwner: "octo-enterprise/example",
          defaultBranch: "main",
          githubRepositoryId: 42n,
        },
      })
    })
    const started = await fetch(`${origin}/api/canvas/pairings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Replica-Canvas-Refresh-Rotation": "1" },
      body: JSON.stringify({ repository: "octo-enterprise/example", renewable: true }),
    })
    expect(started.status).toBe(201)
    const { userCode } = z.object({ userCode: z.string() }).parse(await started.json())
    function approval(method: "GET" | "POST") {
      return fetch(`${origin}/api/canvas/approvals/${userCode}`, {
        method,
        headers: { Cookie: `hub_session=${sessionSecret}`, Origin: origin },
      })
    }

    const pending = await approval("GET")
    expect(pending.status).toBe(200)
    expect(await pending.json()).toMatchObject({
      code: userCode,
      repository: "octo-enterprise/example",
    })
    expect((await approval("POST")).status).toBe(200)
    const approved = await prisma.canvasPairing.findFirstOrThrow({
      where: { userCode },
      select: { approvedAt: true },
    })
    expect(approved.approvedAt).toBeInstanceOf(Date)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
})
