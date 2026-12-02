import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import pg from "pg"
import { expect, it, vi } from "vitest"

import { getDatabaseUrl } from "../../../test/database/get-database-url"
import { waitForBlockedQuery } from "../../../test/database/wait-for-blocked-query"
import { createApp } from "../../create-app"
import { createLogger } from "../../integrations/pino/create-logger"
import { prisma } from "../../integrations/prisma"
import { createAuthenticationRouteDependencies } from "../api/auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../api/product/create-product-route-dependencies"

vi.mock("../../integrations/prisma", async () => {
  const [{ PrismaPg }, { PrismaClient }] = await Promise.all([
    import("@prisma/adapter-pg"),
    import("../../generated/prisma/client"),
  ])
  return {
    prisma: new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
      // The expiry races must outlast Prisma's default five-second transaction timeout.
      transactionOptions: { timeout: 20_000 },
    }),
  }
})

it("connects an agent with a protected Hub session and ends access on sign-out", async () => {
  const server = createServer()
  try {
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const requestOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const applicationOrigin = requestOrigin.replace("http:", "https:")
    const authentication = await createAuthenticationRouteDependencies(
      {
        NODE_ENV: "development",
        DATABASE_URL: process.env.DATABASE_URL,
        HUB_LOCAL_SIGN_IN: "true",
        HUB_APPLICATION_ORIGIN: applicationOrigin,
        HUB_AUTHENTICATION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        HUB_BOOTSTRAP_SECRET: "synthetic-bootstrap-secret-for-agent-test",
      },
      () => {
        throw new Error("The agent connection test must not reach an outside provider.")
      },
    )
    const product = Object.assign(createProductRouteDependencies(), {
      getRepositoryPermission: vi.fn(() => Promise.resolve("admin" as const)),
    })
    const githubRepositoryId = BigInt(Math.floor(Math.random() * 1_000_000_000) + 1)
    const repository = await prisma.repository.create({
      data: {
        nameWithOwner: `octo/agent-${githubRepositoryId}`,
        defaultBranch: "main",
        githubRepositoryId,
      },
    })
    const logLines: string[] = []
    server.on(
      "request",
      createApp({
        trustedProxyHops: 1,
        authentication,
        product,
        agentConnections: {
          applicationOrigin,
          databaseUrl: process.env.DATABASE_URL!,
          learning: {
            cliPath: "/missing/cli.mjs",
            nodePath: "node",
            root: "/",
            staticDirectories: [],
          },
        },
        logger: createLogger({ destination: { write: (line) => logLines.push(line) } }),
      }),
    )
    const mcpUrl = `${requestOrigin}/mcp/repositories/${repository.id}`
    function callMcp(token?: string) {
      return fetch(mcpUrl, {
        method: "POST",
        headers: {
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    }

    const unauthenticated = await callMcp()
    expect(unauthenticated.status).toBe(401)
    expect(unauthenticated.headers.get("www-authenticate")).toContain(
      `${applicationOrigin}/.well-known/oauth-protected-resource/mcp`,
    )

    expect(
      await (await fetch(`${requestOrigin}/.well-known/oauth-protected-resource/mcp`)).json(),
    ).toMatchObject({
      resource: `${applicationOrigin}/mcp`,
      authorization_servers: [`${applicationOrigin}/`],
    })

    const redirectUri = "http://127.0.0.1:9/callback"
    const registered = (await (
      await fetch(`${requestOrigin}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: "Test agent", redirect_uris: [redirectUri] }),
      })
    ).json()) as { client_id: string; client_secret?: string }
    expect(registered.client_secret).toBeUndefined()

    const verifier = randomBytes(32).toString("base64url")
    const authorize = await fetch(
      `${requestOrigin}/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: registered.client_id,
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        state: "agent-state",
      })}`,
      { redirect: "manual" },
    )
    const approvalPath = authorize.headers.get("location")!
    expect(approvalPath).toMatch(/^\/agents\/approve\/[0-9a-f-]{36}$/)
    const authorizationId = approvalPath.split("/").at(-1)!
    const authorizationPath = `/api/agent-connections/authorizations/${authorizationId}`
    expect((await fetch(requestOrigin + authorizationPath)).status).toBe(401)

    const start = await fetch(`${requestOrigin}/api/auth/local/start`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: applicationOrigin },
      body: new URLSearchParams({ return_to: approvalPath }),
    })
    const callbackUrl = new URL(start.headers.get("location")!, applicationOrigin)
    const callback = await fetch(`${requestOrigin}${callbackUrl.pathname}${callbackUrl.search}`, {
      redirect: "manual",
      headers: {
        "X-Forwarded-Proto": "https",
        Cookie: start.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";", 1)[0])
          .join("; "),
      },
    })
    expect(callback.headers.get("location")).toBe(approvalPath)
    const session = callback.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("__Host-hub_session="))!
      .split(";", 1)[0]!
    function browser(path: string, method = "GET", body?: unknown) {
      return fetch(requestOrigin + path, {
        method,
        headers: {
          Cookie: session,
          Origin: applicationOrigin,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
    }
    const pending = (await (await browser(authorizationPath)).json()) as {
      agent: string
      redirectUri: string
      session: string
    }
    expect(pending).toMatchObject({ agent: "Test agent", redirectUri })
    // A page loaded under a different account must not approve for this one.
    expect(
      (await browser(`${authorizationPath}/approve`, "POST", { session: "other" })).status,
    ).toBe(409)
    const { redirectUrl } = (await (
      await browser(`${authorizationPath}/approve`, "POST", { session: pending.session })
    ).json()) as { redirectUrl: string }
    const returned = new URL(redirectUrl)
    expect(returned.searchParams.get("state")).toBe("agent-state")
    expect(
      (await browser(`${authorizationPath}/approve`, "POST", { session: pending.session })).status,
    ).toBe(410)

    function requestTokens(fields: Record<string, string>) {
      return fetch(`${requestOrigin}/token`, {
        method: "POST",
        body: new URLSearchParams(fields),
      })
    }
    const codeExchange = {
      grant_type: "authorization_code",
      client_id: registered.client_id,
      code: returned.searchParams.get("code")!,
      redirect_uri: redirectUri,
    }
    expect((await requestTokens({ ...codeExchange, code_verifier: "wrong" })).status).toBe(400)
    const firstTokens = (await (
      await requestTokens({ ...codeExchange, code_verifier: verifier })
    ).json()) as { access_token: string; refresh_token: string }
    expect((await requestTokens({ ...codeExchange, code_verifier: verifier })).status).toBe(400)

    const otherClient = (await (
      await fetch(`${requestOrigin}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: "Other agent", redirect_uris: [redirectUri] }),
      })
    ).json()) as { client_id: string }
    function refreshWith(clientId: string, refreshToken: string) {
      return requestTokens({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: refreshToken,
      })
    }
    expect((await refreshWith(otherClient.client_id, firstTokens.refresh_token)).status).toBe(400)
    const firstConnection = await prisma.agentConnection.findFirstOrThrow({
      where: { clientId: registered.client_id },
    })
    await prisma.agentConnection.update({
      where: { id: firstConnection.id },
      data: { revocationRevision: firstConnection.revocationRevision + 1 },
    })
    expect((await refreshWith(registered.client_id, firstTokens.refresh_token)).status).toBe(400)
    expect(
      await prisma.agentConnection.findUniqueOrThrow({ where: { id: firstConnection.id } }),
    ).toMatchObject({
      refreshDigest: firstConnection.refreshDigest,
      tokenDigest: firstConnection.tokenDigest,
    })
    await prisma.agentConnection.update({
      where: { id: firstConnection.id },
      data: { revocationRevision: firstConnection.revocationRevision },
    })
    // Refresh waits for a revocation in progress instead of rotating under authority it read earlier.
    let releaseRevocation!: () => void
    let revocationLocked!: () => void
    const locked = new Promise<void>((resolve) => (revocationLocked = resolve))
    let revocationPid = 0
    const revocation = prisma.$transaction(async (transaction) => {
      const [backend] = await transaction.$queryRaw<
        Array<{ pid: number }>
      >`SELECT pg_backend_pid() AS pid`
      revocationPid = backend!.pid
      await transaction.$queryRaw`SELECT 1 FROM "session_revocation_states" WHERE "key" = 'global' FOR UPDATE`
      revocationLocked()
      await new Promise<void>((resolve) => (releaseRevocation = resolve))
    })
    await locked
    const blockedRefresh = refreshWith(registered.client_id, firstTokens.refresh_token)
    const revocationInspector = new pg.Client({ connectionString: getDatabaseUrl() })
    await revocationInspector.connect()
    try {
      await waitForBlockedQuery(revocationInspector, revocationPid, "session_revocation_states")
    } finally {
      await revocationInspector.end()
      releaseRevocation()
    }
    await revocation
    const tokens = (await (await blockedRefresh).json()) as {
      access_token: string
      refresh_token: string
    }
    expect((await callMcp(firstTokens.access_token)).status).toBe(401)
    expect((await refreshWith(registered.client_id, firstTokens.refresh_token)).status).toBe(400)

    const malformed = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.access_token}`,
      },
      body: '{"note":"private-malformed-agent-image"',
    })
    expect(malformed.status).toBe(400)
    await malformed.arrayBuffer()
    await vi.waitFor(() =>
      expect(
        logLines.some((line) => line.includes('"statusCode":400') && line.includes("/mcp/")),
      ).toBe(true),
    )
    expect(logLines.join("\n")).not.toContain("private-malformed-agent-image")
    expect(logLines.join("\n")).not.toContain(tokens.access_token)

    // Local sign-in cannot read GitHub repositories, so the token works but access stops
    // at the repository check.
    expect((await callMcp(tokens.access_token)).status).toBe(403)

    const listed = (await (await browser("/api/agent-connections")).json()) as {
      connections: { id: string; agent: string }[]
    }
    expect(listed.connections).toEqual([expect.objectContaining({ agent: "Test agent" })])
    const connectionId = listed.connections[0]!.id
    expect((await browser(`/api/agent-connections/${connectionId}`, "DELETE")).status).toBe(204)
    expect((await callMcp(tokens.access_token)).status).toBe(401)

    // The token request must repeat the redirect URI the authorization request used.
    const withoutRedirect = await fetch(
      `${requestOrigin}/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: registered.client_id,
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      })}`,
      { redirect: "manual" },
    )
    const withoutRedirectPath = `/api/agent-connections/authorizations/${withoutRedirect.headers.get("location")!.split("/").at(-1)}`
    const withoutRedirectApproved = (await (
      await browser(`${withoutRedirectPath}/approve`, "POST", { session: pending.session })
    ).json()) as { redirectUrl: string }
    const omittedRedirect = await requestTokens({
      grant_type: "authorization_code",
      client_id: registered.client_id,
      code: new URL(withoutRedirectApproved.redirectUrl).searchParams.get("code")!,
      code_verifier: verifier,
    })
    expect(omittedRedirect.status).toBe(400)
    expect(await omittedRedirect.json()).toMatchObject({ error: "invalid_grant" })

    // A request saved before the redirect policy cannot send the browser to a disallowed address.
    const staleRedirect = await fetch(
      `${requestOrigin}/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: registered.client_id,
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      })}`,
      { redirect: "manual" },
    )
    const staleRedirectId = staleRedirect.headers.get("location")!.split("/").at(-1)!
    await prisma.agentAuthorization.update({
      where: { id: staleRedirectId },
      data: { redirectUri: "javascript:alert(1)" },
    })
    const staleRedirectPath = `/api/agent-connections/authorizations/${staleRedirectId}`
    expect((await browser(staleRedirectPath)).status).toBe(410)
    expect(
      (await browser(`${staleRedirectPath}/approve`, "POST", { session: pending.session })).status,
    ).toBe(410)

    // An agent can also give up its own access through the standard revocation endpoint.
    const again = await fetch(
      `${requestOrigin}/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: registered.client_id,
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      })}`,
      { redirect: "manual" },
    )
    const againPath = `/api/agent-connections/authorizations/${again.headers.get("location")!.split("/").at(-1)}`
    const againApproved = (await (
      await browser(`${againPath}/approve`, "POST", { session: pending.session })
    ).json()) as { redirectUrl: string }
    const agentTokens = (await (
      await requestTokens({
        ...codeExchange,
        code: new URL(againApproved.redirectUrl).searchParams.get("code")!,
        code_verifier: verifier,
      })
    ).json()) as { access_token: string }

    const pendingClient = (await (
      await fetch(`${requestOrigin}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: "Pending agent", redirect_uris: [redirectUri] }),
      })
    ).json()) as { client_id: string }
    const pendingAuthorization = await fetch(
      `${requestOrigin}/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: pendingClient.client_id,
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      })}`,
      { redirect: "manual" },
    )
    expect(pendingAuthorization.status).toBe(302)
    const pendingAuthorizationId = pendingAuthorization.headers.get("location")!.split("/").at(-1)!
    const staleAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
    await prisma.agentClient.update({
      where: { id: registered.client_id },
      data: { createdAt: staleAt },
    })
    await prisma.agentClient.update({
      where: { id: pendingClient.client_id },
      data: { createdAt: staleAt },
    })
    const staleClient = await prisma.agentClient.create({
      data: {
        name: "Expired registration",
        redirectUris: [redirectUri],
        createdAt: staleAt,
      },
    })
    const cleanupRegistration = await fetch(`${requestOrigin}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "New agent", redirect_uris: [redirectUri] }),
    })
    expect(cleanupRegistration.status).toBe(201)
    expect(await prisma.agentClient.findUnique({ where: { id: staleClient.id } })).toBeNull()
    expect(
      await prisma.agentClient.findUnique({ where: { id: registered.client_id } }),
    ).not.toBeNull()
    expect(
      await prisma.agentConnection.findFirst({
        where: {
          clientId: registered.client_id,
          revokedAt: null,
          inactiveAt: { gt: new Date() },
        },
      }),
    ).not.toBeNull()
    expect(
      await prisma.agentAuthorization.findUnique({
        where: { id: pendingAuthorizationId },
      }),
    ).toMatchObject({ clientId: pendingClient.client_id, consumedAt: null })

    const revoked = await fetch(`${requestOrigin}/revoke`, {
      method: "POST",
      body: new URLSearchParams({
        client_id: registered.client_id,
        token: agentTokens.access_token,
      }),
    })
    expect(revoked.status).toBe(200)
    expect((await callMcp(agentTokens.access_token)).status).toBe(401)

    const sessionBoundAuthorization = await fetch(
      `${requestOrigin}/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: registered.client_id,
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      })}`,
      { redirect: "manual" },
    )
    expect(sessionBoundAuthorization.status).toBe(302)
    const sessionBoundPath = `/api/agent-connections/authorizations/${sessionBoundAuthorization.headers.get("location")!.split("/").at(-1)}`
    const sessionBoundPending = (await (await browser(sessionBoundPath)).json()) as {
      session: string
    }
    const sessionBoundApproval = (await (
      await browser(`${sessionBoundPath}/approve`, "POST", {
        session: sessionBoundPending.session,
      })
    ).json()) as { redirectUrl: string }
    const sessionBoundTokens = (await (
      await requestTokens({
        ...codeExchange,
        code: new URL(sessionBoundApproval.redirectUrl).searchParams.get("code")!,
        code_verifier: verifier,
      })
    ).json()) as { access_token: string; refresh_token: string }
    expect((await callMcp(sessionBoundTokens.access_token)).status).toBe(403)

    async function approvedCode() {
      const response = await fetch(
        `${requestOrigin}/authorize?${new URLSearchParams({
          response_type: "code",
          client_id: registered.client_id,
          redirect_uri: redirectUri,
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
          code_challenge_method: "S256",
        })}`,
        { redirect: "manual" },
      )
      const path = `/api/agent-connections/authorizations/${response.headers.get("location")!.split("/").at(-1)}`
      const approval = (await (
        await browser(`${path}/approve`, "POST", { session: pending.session })
      ).json()) as { redirectUrl: string }
      return {
        code: new URL(approval.redirectUrl).searchParams.get("code")!,
        authorizationId: path.split("/").at(-1)!,
      }
    }

    const locker = new pg.Client({ connectionString: getDatabaseUrl() })
    const inspector = new pg.Client({ connectionString: getDatabaseUrl() })
    await locker.connect()
    await inspector.connect()
    try {
      const sessionRecord = await prisma.hubSession.findUniqueOrThrow({
        where: { id: pending.session },
      })
      const { rows } = await locker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
      const blockerPid = rows[0]!.pid
      // Refresh rechecks the session after waiting for its row or the connection's row.
      for (const blocked of ["hub_sessions", "agent_connections"] as const) {
        const expiringSession = await prisma.hubSession.create({
          data: {
            membershipId: sessionRecord.membershipId,
            externalIdentityId: sessionRecord.externalIdentityId,
            providerRevisionId: sessionRecord.providerRevisionId,
            revocationRevision: sessionRecord.revocationRevision,
            digest: createHash("sha256").update(randomBytes(32)).digest("hex"),
            expiresAt: new Date(Date.now() + 4_000),
          },
        })
        const { code, authorizationId } = await approvedCode()
        await prisma.agentAuthorization.update({
          where: { id: authorizationId },
          data: { sessionId: expiringSession.id },
        })
        const expiringTokens = (await (
          await requestTokens({ ...codeExchange, code, code_verifier: verifier })
        ).json()) as { refresh_token: string }
        const connection = await prisma.agentConnection.findFirstOrThrow({
          where: { sessionId: expiringSession.id },
        })
        await locker.query("BEGIN")
        try {
          await locker.query(
            blocked === "hub_sessions"
              ? "SELECT id FROM hub_sessions WHERE id = $1 FOR UPDATE"
              : "SELECT id FROM agent_connections WHERE id = $1 FOR UPDATE",
            [blocked === "hub_sessions" ? expiringSession.id : connection.id],
          )
          const refresh = refreshWith(registered.client_id, expiringTokens.refresh_token)
          await waitForBlockedQuery(inspector, blockerPid, blocked)
          await locker.query(
            "SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz - clock_timestamp())) + 0.02))",
            [expiringSession.expiresAt],
          )
          await locker.query("COMMIT")
          const response = await refresh
          expect(response.status).toBe(400)
          expect(await response.json()).toMatchObject({ error: "invalid_grant" })
          expect(
            await prisma.agentConnection.findUniqueOrThrow({ where: { id: connection.id } }),
          ).toMatchObject({
            refreshDigest: connection.refreshDigest,
            tokenDigest: connection.tokenDigest,
          })
        } finally {
          await locker.query("ROLLBACK")
        }
      }

      for (const ending of ["expiry-authority", "expiry-session", "sign-out"] as const) {
        const { code, authorizationId } = await approvedCode()
        const expiringSession =
          ending !== "sign-out"
            ? await prisma.hubSession.create({
                data: {
                  membershipId: sessionRecord.membershipId,
                  externalIdentityId: sessionRecord.externalIdentityId,
                  providerRevisionId: sessionRecord.providerRevisionId,
                  revocationRevision: sessionRecord.revocationRevision,
                  digest: createHash("sha256").update(randomBytes(32)).digest("hex"),
                  expiresAt: new Date(Date.now() + 8_000),
                },
              })
            : null
        if (expiringSession) {
          await prisma.agentAuthorization.update({
            where: { id: authorizationId },
            data: { sessionId: expiringSession.id },
          })
        }
        const connectionCount = await prisma.agentConnection.count()
        await locker.query("BEGIN")
        try {
          if (ending === "expiry-session") {
            await locker.query("SELECT id FROM hub_sessions WHERE id = $1 FOR UPDATE", [
              expiringSession!.id,
            ])
          } else {
            await locker.query(
              "SELECT revision FROM session_revocation_states WHERE key = 'global' FOR UPDATE",
            )
          }
          const exchange = requestTokens({ ...codeExchange, code, code_verifier: verifier })
          await waitForBlockedQuery(
            inspector,
            blockerPid,
            ending === "expiry-session" ? "hub_sessions" : "session_revocation_states",
          )
          if (expiringSession) {
            await locker.query(
              "SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz - clock_timestamp())) + 0.02))",
              [expiringSession.expiresAt],
            )
          } else {
            expect((await browser("/api/auth/session/sign-out", "POST")).status).toBe(204)
          }
          await locker.query("COMMIT")
          const response = await exchange
          expect(response.status).toBe(400)
          expect(await response.json()).toMatchObject({ error: "invalid_grant" })
          expect(await prisma.agentConnection.count()).toBe(connectionCount)
        } finally {
          await locker.query("ROLLBACK")
        }
      }
    } finally {
      await locker.end()
      await inspector.end()
    }
    expect((await callMcp(sessionBoundTokens.access_token)).status).toBe(401)
    expect((await refreshWith(registered.client_id, sessionBoundTokens.refresh_token)).status).toBe(
      400,
    )
    expect(
      await prisma.securityAudit.count({
        where: { action: { in: ["agent_connection.approve", "agent_connection.revoke"] } },
      }),
    ).toBe(11)
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
    await prisma.$disconnect()
  }
}, 90_000)
