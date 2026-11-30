import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, it } from "vitest"

import { createApp } from "../../create-app"
import { createLogger } from "../../integrations/pino/create-logger"
import { prisma } from "../../integrations/prisma"
import { createAuthenticationRouteDependencies } from "../api/auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../api/product/create-product-route-dependencies"

it("serializes anonymous client registrations at the retained-client limit", async () => {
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
    await prisma.agentClient.createMany({
      data: Array.from({ length: 9_999 }, (_, index) => ({
        id: randomUUID(),
        name: `Retained client ${index}`,
        redirectUris: ["http://127.0.0.1:9/callback"],
      })),
    })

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

    const oversized = await register("Oversized metadata", [
      `http://127.0.0.1:9/${"a".repeat(2050)}`,
    ])
    expect(await oversized.json()).toMatchObject({ error: "invalid_client_metadata" })

    const concurrent = await Promise.all([
      register("First concurrent agent"),
      register("Second concurrent agent"),
    ])
    expect(concurrent.map(({ status }) => status).sort()).toEqual([201, 400])
    expect(await prisma.agentClient.count()).toBe(10_000)

    const atCapacity = await register("Agent at capacity")
    expect(atCapacity.status).toBe(400)
    expect(await atCapacity.json()).toMatchObject({ error: "too_many_requests" })
    expect(await prisma.agentClient.count()).toBe(10_000)
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
  }
}, 20_000)
