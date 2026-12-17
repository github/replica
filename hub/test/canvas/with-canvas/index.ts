import { execFileSync } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdir, readdir, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, vi } from "vitest"

import { createHubClient } from "../../../../.github/extensions/replica-prototype/create-hub-client/index.mjs"
import { createApp } from "../../../server/create-app"
import type { PublicSharingService } from "../../../server/domains/public-sharing/types"
import { createLogger } from "../../../server/integrations/pino/create-logger"
import { listenForReviewChanges } from "../../../server/integrations/postgres/listen-for-review-changes"
import { prisma } from "../../../server/integrations/prisma"
import { attachRealtimeServer } from "../../../server/integrations/ws/attach-realtime-server"
import { createAuthenticationRouteDependencies } from "../../../server/routes/api/auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../../../server/routes/api/product/create-product-route-dependencies"
import { createReviewRealtimeAccess } from "../../../server/routes/api/review-comments/create-review-realtime-access"

interface CanvasOptions {
  publicSharing?: PublicSharingService
}

async function findAccessToken(directory: string): Promise<string> {
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const text = await readFile(join(entry.parentPath, entry.name), "utf8").catch(() => "")
    const token = /"token":"(rp_[A-Za-z0-9_-]{43})"/.exec(text)?.[1]
    if (token) return token
  }
  throw new Error("The paired extension saved no access token.")
}

/** Pairs the unchanged extension through local sign-in against a reviewable local prototype. */
async function pairCanvas(root: string, options: CanvasOptions) {
  const repositoryPath = join(root, ".local", "prototypes", "example")
  await mkdir(repositoryPath, { recursive: true })
  function git(...args: string[]) {
    execFileSync("git", args, { cwd: repositoryPath })
  }
  git("init", "--initial-branch=main", "--quiet")
  git(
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
  )
  git("switch", "--create", "prototype/example", "--quiet")
  const repository = await prisma.repository.create({
    data: { nameWithOwner: "local/example", defaultBranch: "main", localPath: repositoryPath },
  })
  const prototype = await prisma.prototype.create({
    data: {
      repositoryId: repository.id,
      branchName: "prototype/example",
      name: "Example draft",
      registeredAt: new Date("2026-11-20T12:00:00Z"),
    },
  })
  const build = await prisma.build.create({
    data: {
      prototypeId: prototype.id,
      number: 1,
      commitSha: "a".repeat(40),
      state: "successful",
      startedAt: new Date("2026-11-20T12:00:00Z"),
      finishedAt: new Date("2026-11-20T12:01:00Z"),
    },
  })
  const server = createServer()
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
  const permission = { value: "admin" as "none" | "read" | "admin" }
  /** Runs after a delete request is authorized and before its review transaction starts. */
  const beforeDelete = { run: () => Promise.resolve() }
  /** Stored repository access, which reads recheck after loading review data. */
  const visibility = { value: true }
  const dependencies = createProductRouteDependencies({
    withReviewCommentDeleteLock: async (operation) => {
      await beforeDelete.run()
      return operation()
    },
  })
  const product = Object.assign(dependencies, {
    getRepositoryPermission: vi.fn(() => Promise.resolve(permission.value)),
  })
  const isRepositoryVisible = product.isRepositoryVisible.bind(product)
  product.isRepositoryVisible = async (viewer, repositoryId) =>
    visibility.value && (await isRepositoryVisible(viewer, repositoryId))
  server.on(
    "request",
    createApp({
      authentication,
      product,
      publicSharing: options.publicSharing,
      logger: createLogger({ level: "silent" }),
    }),
  )
  const realtime = attachRealtimeServer({
    server,
    path: "/api/realtime",
    logger: createLogger({ level: "silent" }),
    limits: { maxSubscriptionsPerConnection: 1 },
    ...createReviewRealtimeAccess(authentication, product),
  })
  const listener = new AbortController()
  const listenerLogger = createLogger({ level: "silent" })
  const realtimeReady = new Promise<void>((resolve) => {
    listenerLogger.info = (input: unknown) => {
      if (input === "Review live updates are listening") resolve()
    }
  })
  const listening = listenForReviewChanges({
    databaseUrl: process.env.DATABASE_URL!,
    signal: listener.signal,
    logger: listenerLogger,
    changed: (scope) => realtime.broadcast(`review:${scope}`, { type: "changed", payload: null }),
    resynchronize: realtime.resynchronize,
  })
  const directory = join(root, "canvas-store")
  const extension = createHubClient(
    { repositoryPath, target: { repository: "local/example" } },
    { origin, directory },
  )
  const pairing = await extension.pair()
  const returnTo = new URL(pairing.verificationUrl).pathname
  const start = await fetch(`${origin}/api/auth/local/start`, {
    method: "POST",
    redirect: "manual",
    headers: { Origin: origin },
    body: new URLSearchParams({ return_to: returnTo }),
  })
  const callback = await fetch(new URL(start.headers.get("location")!, origin), {
    redirect: "manual",
    headers: {
      Cookie: start.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";", 1)[0])
        .join("; "),
    },
  })
  const session = callback.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("hub_session="))!
    .split(";", 1)[0]!
  const approval = await fetch(`${origin}/api/canvas/approvals/${pairing.userCode}`, {
    method: "POST",
    headers: { Cookie: session, Origin: origin },
  })
  expect(approval.status).toBe(200)
  expect(await extension.poll()).toEqual({ status: "approved" })
  const status = await extension.status({ register: false })
  if (status.state !== "connected") throw new Error("The extension did not connect.")
  const token = await findAccessToken(directory)
  const base = `/api/canvas/repositories/${String(status.prototype.repositoryId)}`
  return {
    server,
    realtimeReady,
    async stopRealtime() {
      listener.abort()
      await Promise.all([listening, realtime.close()])
    },
    extension,
    permission,
    visibility,
    beforeDelete,
    repository,
    prototype,
    build,
    repositoryBase: base,
    prototypeBase: `${base}/prototypes/${String(status.prototype.id)}`,
    canvasPrototypeId: status.prototype.id as number,
    raw: (path: string, init: RequestInit = {}) =>
      fetch(origin + path, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...init.headers,
        },
      }),
  }
}

/**
 * Runs a case against a Hub paired with the unchanged canvas extension through local sign-in, for a
 * reviewable local prototype with one successful Build, then stops the Hub and removes its files.
 */
export async function withCanvas(
  run: (canvas: Awaited<ReturnType<typeof pairCanvas>>) => Promise<void>,
  options: CanvasOptions = {},
) {
  const root = fileURLToPath(
    new URL(`../../../.local/canvas-test-${randomUUID()}/`, import.meta.url),
  )
  let canvas: Awaited<ReturnType<typeof pairCanvas>> | undefined
  try {
    canvas = await pairCanvas(root, options)
    await run(canvas)
  } finally {
    await canvas?.stopRealtime()
    const server = canvas?.server
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    }
    await rm(root, { force: true, recursive: true })
  }
}
