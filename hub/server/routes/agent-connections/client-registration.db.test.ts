import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, it, vi } from "vitest"

import { createApp } from "../../create-app"
import { createLogger } from "../../integrations/pino/create-logger"
import { prisma } from "../../integrations/prisma"
import { createAuthenticationRouteDependencies } from "../api/auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../api/product/create-product-route-dependencies"
import { createAgentConnections } from "../../domains/agent-connections/create-agent-connections"

// Keep the real HTTP and transaction paths; only shrink the test's capacity.
vi.mock(import("../../repositories/agent-clients/create-agent-client/index.ts"), async (load) => {
  const { createAgentClient } = await load()
  return { createAgentClient: (db, data) => createAgentClient(db, data, { pending: 1, total: 3 }) }
})

it("keeps a separate pending allowance within the overall client limit", async () => {
  const server = createServer()
  try {
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const applicationOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    server.on(
      "request",
      createApp({
        authentication: await createAuthenticationRouteDependencies({
          NODE_ENV: "development",
          DATABASE_URL: process.env.DATABASE_URL,
          HUB_LOCAL_SIGN_IN: "true",
          HUB_APPLICATION_ORIGIN: applicationOrigin,
          HUB_AUTHENTICATION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
          HUB_BOOTSTRAP_SECRET: "synthetic-bootstrap-secret-for-agent-test",
        }),
        product: createProductRouteDependencies(),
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
        logger: createLogger({ level: "silent" }),
      }),
    )
    async function register(name: string, redirectUris = ["http://127.0.0.1:9/callback"]) {
      return fetch(`${applicationOrigin}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: name,
          redirect_uris: redirectUris,
        }),
      })
    }
    async function recordApproval(response: Response) {
      expect(response.status).toBe(201)
      const { client_id } = (await response.json()) as { client_id: string }
      await prisma.agentAuthorization.create({
        data: {
          clientId: client_id,
          redirectUri: "http://127.0.0.1:9/callback",
          codeChallenge: "challenge",
          approvedAt: new Date(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      })
    }

    const oversized = await register("Oversized metadata", [
      `http://127.0.0.1:9/${"a".repeat(2050)}`,
    ])
    expect(await oversized.json()).toMatchObject({ error: "invalid_client_metadata" })
    await recordApproval(await register("Approved agent"))

    const concurrent = await Promise.all([
      register("First concurrent agent"),
      register("Second concurrent agent"),
    ])
    expect(concurrent.map(({ status }) => status).sort()).toEqual([201, 400])
    expect(await prisma.agentClient.count()).toBe(2)

    const atCapacity = await register("Agent at capacity")
    expect(atCapacity.status).toBe(400)
    expect(await atCapacity.json()).toMatchObject({ error: "too_many_requests" })
    // Approval releases the pending slot, but does not expand the total pool.
    await recordApproval(concurrent.find((response) => response.ok)!)
    await recordApproval(await register("Next agent"))
    expect((await register("No remaining capacity")).status).toBe(400)
    expect(await prisma.agentClient.count()).toBe(3)
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
  }
}, 20_000)

it("reclaims an expired registration but preserves an authorization already in progress", async () => {
  const agents = createAgentConnections(prisma)
  const data = {
    id: randomUUID(),
    name: "Pending agent",
    redirectUris: ["http://127.0.0.1:9/callback"],
  }
  const old = new Date(Date.now() - 11 * 60_000)
  await agents.registerClient(data)
  const start = {
    clientId: data.id,
    redirectUri: data.redirectUris[0]!,
    codeChallenge: "challenge",
  }
  const authorizationId = await agents.startAuthorization(start)
  expect(authorizationId).toBeTruthy()
  await prisma.agentClient.update({ where: { id: data.id }, data: { createdAt: old } })

  expect(await agents.startAuthorization(start)).toBeNull()
  const next = { ...data, id: randomUUID() }
  expect(await agents.registerClient(next)).toBeNull()
  expect(await agents.readAuthorization(authorizationId!)).not.toBeNull()
  await prisma.agentAuthorization.update({
    where: { id: authorizationId! },
    data: { expiresAt: old },
  })
  expect(await agents.registerClient(next)).toMatchObject({ id: next.id })
  expect(await prisma.agentClient.findUnique({ where: { id: data.id } })).toBeNull()
})
