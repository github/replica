import { execFileSync } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdir, readdir, readFile, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it, onTestFinished, vi } from "vitest"
import WebSocket from "ws"

import { createHubClient } from "../../../../../../.github/extensions/replica-prototype/create-hub-client/index.mjs"
import { parseMessage } from "../../../../../test/ws/parse-message"
import { rejected } from "../../../../../test/ws/rejected"
import { createApp } from "../../../../create-app"
import { createLogger } from "../../../../integrations/pino/create-logger"
import { listenForReviewChanges } from "../../../../integrations/postgres/listen-for-review-changes"
import { attachRealtimeServer } from "../../../../integrations/ws/attach-realtime-server"
import { prisma } from "../../../../integrations/prisma"
import { createAuthenticationRouteDependencies } from "../../auth/create-authentication-route-dependencies"
import { createProductRouteDependencies } from "../../product/create-product-route-dependencies"
import { createReviewRealtimeAccess } from "../../review-comments/create-review-realtime-access"

const anchor = {
  schemaVersion: 1,
  kind: "element",
  route: { pathname: "/checkout", search: "", hash: "" },
  selector: "#pay",
  accessibleName: "Pay now",
  tagName: "button",
  selectedText: "",
  rect: { x: 24, y: 120, width: 120, height: 40 },
  viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
  elementOffset: { x: 0.5, y: 0.5 },
}

const timestamp: unknown = expect.any(String)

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
async function pairCanvas(root: string) {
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
    createApp({ authentication, product, logger: createLogger({ level: "silent" }) }),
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

async function withCanvas(run: (canvas: Awaited<ReturnType<typeof pairCanvas>>) => Promise<void>) {
  const root = fileURLToPath(
    new URL(`../../../../../.local/canvas-review-test-${randomUUID()}/`, import.meta.url),
  )
  let canvas: Awaited<ReturnType<typeof pairCanvas>> | undefined
  try {
    canvas = await pairCanvas(root)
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

it("lets the unchanged extension start, discuss, resolve and delete a review thread", async () => {
  await withCanvas(async ({ extension, raw, prototypeBase, repositoryBase, canvasPrototypeId }) => {
    const created = await raw(`${prototypeBase}/review_comments`, {
      method: "POST",
      body: JSON.stringify({
        review_comment: { build_number: 1, body: "Move @nobody's button", anchor },
      }),
    })
    expect(created.status).toBe(201)
    const {
      comments: [root],
    } = (await created.json()) as { comments: { id: number }[] }
    expect(root).toMatchObject({
      kind: "root",
      body: "Move @nobody's button",
      buildNumber: 1,
      anchor,
      author: { login: "local-developer", avatarUrl: null },
      viewerCanEdit: true,
      resolvedAt: null,
      activityVersion: 1,
      viewerLastSeenActivityVersion: 1,
    })
    const threadId = root!.id

    const reply = (await extension.request(`${prototypeBase}/review_comments/${threadId}/replies`, {
      method: "POST",
      body: { review_comment: { body: "Done" } },
    })) as { comments: { id: number; kind: string; rootId?: number }[] }
    expect(reply.comments.map(({ kind }) => kind)).toEqual(["reply", "root"])
    expect(reply.comments[0]).toMatchObject({ rootId: threadId })
    const replyId = reply.comments[0]!.id

    const reacted = (await extension.request(
      `${prototypeBase}/review_comments/${replyId}/reactions`,
      {
        method: "POST",
        body: { review_comment_reaction: { content: "+1", activity_version: 2 } },
      },
    )) as { comments: { id: number; reactions: unknown[] }[] }
    expect(reacted.comments.find(({ id }) => id === replyId)?.reactions).toEqual([
      { content: "+1", count: 1, viewerHasReacted: true },
    ])
    await extension.request(`${prototypeBase}/review_comments/${replyId}/reactions/%2B1`, {
      method: "DELETE",
      body: { review_comment_reaction: { activity_version: 3 } },
    })
    await expect(
      extension.request(`${prototypeBase}/review_comments/${threadId}/read`, { method: "DELETE" }),
    ).resolves.toMatchObject({ comments: [{ viewerLastSeenActivityVersion: null }] })

    await expect(
      extension.request(`${prototypeBase}/review_comments/${threadId}/resolution`, {
        method: "POST",
      }),
    ).resolves.toMatchObject({
      comments: [{ resolvedBy: { login: "local-developer" }, resolvedAt: timestamp }],
    })
    await expect(
      extension.request(`${prototypeBase}/review_comments/${threadId}/replies`, {
        method: "POST",
        body: { review_comment: { body: "Too late" } },
      }),
    ).rejects.toMatchObject({ statusCode: 422 })
    await extension.request(`${prototypeBase}/review_comments/${threadId}/resolution`, {
      method: "DELETE",
    })
    await expect(
      extension.request(`${prototypeBase}/review_comments/${replyId}`, {
        method: "PATCH",
        body: { review_comment: { body: "Done now" } },
      }),
    ).resolves.toMatchObject({
      comments: [{ id: replyId, body: "Done now", editedAt: timestamp }, { id: threadId }],
    })
    await extension.request(`${prototypeBase}/review_comments/${replyId}`, { method: "DELETE" })

    const listed = (await extension.request(`${prototypeBase}/review_comments`)) as {
      comments: { id: number; body: string | null; deletedAt: string | null }[]
      hasMore: boolean
      nextCursor: null
    }
    expect(listed).toMatchObject({ hasMore: false, nextCursor: null })
    expect(listed.comments.map(({ id, body }) => [id, body])).toEqual([
      [threadId, "Move @nobody's button"],
      [replyId, null],
    ])
    const repository = (await extension.request(`${repositoryBase}/review_comments`)) as {
      comments: { prototype: unknown }[]
    }
    expect(repository.comments[0]?.prototype).toEqual({
      id: canvasPrototypeId,
      name: "Example draft",
      branch: "prototype/example",
    })
    await expect(
      extension.request(`${prototypeBase}/review_comments?improvement_notes=include`),
    ).rejects.toMatchObject({ statusCode: 400 })
    await expect(extension.request(`${prototypeBase}/mention_candidates?q=local`)).resolves.toEqual(
      { candidates: [] },
    )
  })
}, 30_000)

it("pages thread replies and repository summaries with opaque cursors", async () => {
  await withCanvas(async ({ extension, prototypeBase, repositoryBase, canvasPrototypeId }) => {
    const roots: number[] = []
    for (const body of ["First", "Second"]) {
      const result = (await extension.request(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: { review_comment: { build_number: 1, body, anchor } },
      })) as { comments: { id: number }[] }
      roots.push(result.comments[0]!.id)
    }
    for (const body of ["One", "Gone", "Two", "Three"]) {
      const reply = (await extension.request(
        `${prototypeBase}/review_comments/${roots[0]}/replies`,
        { method: "POST", body: { review_comment: { body } } },
      )) as { comments: { id: number }[] }
      if (body === "Gone")
        await extension.request(`${prototypeBase}/review_comments/${reply.comments[0]!.id}`, {
          method: "DELETE",
        })
    }

    const first = (await extension.request(
      `${prototypeBase}/review_comments/${roots[0]}/thread?pageSize=2`,
    )) as { replies: { body: string }[]; replyCount: number; hasMore: boolean; nextCursor: string }
    expect(first).toMatchObject({
      root: { id: roots[0], prototype: { id: canvasPrototypeId } },
      replyCount: 3,
      hasMore: true,
    })
    expect(first.replies.map(({ body }) => body)).toEqual(["One", "Two"])
    const second = await extension.request(
      `${prototypeBase}/review_comments/${roots[0]}/thread?pageSize=2&cursor=${first.nextCursor}`,
    )
    expect(second).toMatchObject({ replies: [{ body: "Three" }], hasMore: false, nextCursor: null })
    await expect(
      extension.request(
        `${prototypeBase}/review_comments/${roots[1]}/thread?pageSize=2&cursor=${first.nextCursor}`,
      ),
    ).rejects.toMatchObject({ statusCode: 400 })
    await extension.request(`${prototypeBase}/review_comments/${roots[0]}/replies`, {
      method: "POST",
      body: { review_comment: { body: "Four" } },
    })
    await expect(
      extension.request(
        `${prototypeBase}/review_comments/${roots[0]}/thread?pageSize=2&cursor=${first.nextCursor}`,
      ),
    ).rejects.toMatchObject({ statusCode: 409 })

    await extension.request(`${prototypeBase}/review_comments/${roots[1]}/resolution`, {
      method: "POST",
    })
    const summaries = (await extension.request(
      `${repositoryBase}/review_comment_summaries?pageSize=1`,
    )) as { comments: { id: number }[]; hasMore: boolean; nextCursor: string }
    expect(summaries.comments).toEqual([
      expect.objectContaining({
        id: roots[1],
        body: "Second",
        authorLogin: "local-developer",
        prototype: { id: canvasPrototypeId, name: "Example draft", branch: "prototype/example" },
        buildNumber: 1,
        resolvedAt: timestamp,
        replyCount: 0,
        targetContext: {
          kind: "element",
          route: anchor.route,
          accessibleName: "Pay now",
          tagName: "button",
          selectedText: "",
        },
        screenshotReference: null,
      }),
    ])
    const next = (await extension.request(
      `${repositoryBase}/review_comment_summaries?pageSize=1&cursor=${summaries.nextCursor}`,
    )) as { comments: { id: number; replyCount: number }[]; hasMore: boolean }
    expect(next).toMatchObject({ hasMore: false, nextCursor: null })
    await expect(
      extension.request(
        `${repositoryBase}/review_comment_summaries?pageSize=1&resolution=resolved&cursor=${summaries.nextCursor}`,
      ),
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(next.comments).toEqual([expect.objectContaining({ id: roots[0], replyCount: 4 })])
    await expect(
      extension.request(`${repositoryBase}/review_comment_summaries?resolution=unresolved`),
    ).resolves.toMatchObject({ comments: [{ id: roots[0] }] })
  })
}, 30_000)

it("shrinks a summary page to the response budget instead of failing", async () => {
  await withCanvas(async ({ extension, prototypeBase, repositoryBase }) => {
    for (let index = 0; index < 8; index += 1) {
      await extension.request(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: {
          review_comment: { build_number: 1, body: `${index} ${"x".repeat(9_000)}`, anchor },
        },
      })
    }
    const first = (await extension.request(`${repositoryBase}/review_comment_summaries`)) as {
      comments: unknown[]
      hasMore: boolean
      nextCursor: string
    }
    expect(first.comments.length).toBeGreaterThan(0)
    expect(first.comments.length).toBeLessThan(8)
    expect(first.hasMore).toBe(true)
    const rest = (await extension.request(
      `${repositoryBase}/review_comment_summaries?cursor=${first.nextCursor}`,
    )) as { comments: unknown[]; hasMore: boolean }
    expect(first.comments.length + rest.comments.length).toBe(8)
    expect(rest.hasMore).toBe(false)
  })
}, 30_000)

it("limits review access to the connection's repository, live permission and own messages", async () => {
  await withCanvas(
    async ({
      extension,
      raw,
      permission,
      repository,
      prototype,
      build,
      prototypeBase,
      canvasPrototypeId,
    }) => {
      const other = await prisma.user.create({
        data: { profile: { create: { provider: "local", login: "mona", name: "Mona" } } },
      })
      const thread = await prisma.reviewThread.create({
        data: {
          repositoryId: repository.id,
          prototypeId: prototype.id,
          buildId: build.id,
          anchor,
          comments: {
            create: { authorId: other.id, authorLogin: "mona", authorName: "Mona", body: "Mona's" },
          },
        },
        include: { comments: true },
      })
      const othersId = thread.comments[0]!.publicId
      const listed = (await extension.request(`${prototypeBase}/review_comments`)) as {
        comments: { viewerCanEdit: boolean; author: unknown }[]
      }
      expect(listed.comments[0]).toMatchObject({
        viewerCanEdit: false,
        author: { login: "mona", name: "Mona", avatarUrl: null },
      })
      await expect(
        extension.request(`${prototypeBase}/review_comments/${othersId}`, {
          method: "PATCH",
          body: { review_comment: { body: "Mine now" } },
        }),
      ).rejects.toMatchObject({ statusCode: 403 })

      expect(
        (
          await raw(
            `/api/canvas/repositories/999999/prototypes/${canvasPrototypeId}/review_comments`,
          )
        ).status,
      ).toBe(404)
      expect((await raw(`${prototypeBase}0/review_comments`)).status).toBe(404)
      expect(
        (
          await raw(`${prototypeBase}/review_comments`, {
            headers: { Authorization: "Bearer rp_x" },
          })
        ).status,
      ).toBe(401)
      expect(
        (
          await raw(`${prototypeBase}/review_comments`, {
            headers: { Origin: "https://example.test" },
          })
        ).status,
      ).toBe(403)
      permission.value = "none"
      const denied = await raw(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: JSON.stringify({ review_comment: { build_number: 1, body: "Hidden", anchor } }),
      })
      expect(denied.status).toBe(403)
      permission.value = "read"
      expect(
        (
          await raw(`${prototypeBase}/review_comments`, {
            method: "POST",
            body: JSON.stringify({ review_comment: { build_number: 1, body: "Reader", anchor } }),
          })
        ).status,
      ).toBe(201)
      expect(await prisma.reviewComment.count({ where: { body: "Hidden" } })).toBe(0)
    },
  )
}, 30_000)

/** Adds an active local teammate who can be mentioned on local repositories. */
async function localTeammate(login: string) {
  const provider = await prisma.authenticationProvider.findUniqueOrThrow({
    where: { key: "local" },
  })
  const user = await prisma.user.create({
    data: { profile: { create: { provider: "local", login } } },
  })
  const identity = await prisma.externalIdentity.create({
    data: { userId: user.id, provider: "local", issuer: "http://localhost", subject: randomUUID() },
  })
  const membership = await prisma.membership.create({ data: { userId: user.id } })
  await prisma.membershipAssignment.create({
    data: {
      membershipId: membership.id,
      externalIdentityId: identity.id,
      providerRevisionId: provider.selectedRevisionId,
      providerAssignmentSubject: identity.subject,
      source: "AUTHENTICATION_PROVIDER",
      role: "MEMBER",
    },
  })
  return user
}

/** Adds a reviewable prototype with one successful Build. */
async function reviewablePrototype(repositoryId: string, branchName: string, buildNumber = 1) {
  const prototype = await prisma.prototype.create({
    data: { repositoryId, branchName, name: branchName, registeredAt: new Date() },
  })
  const build = await prisma.build.create({
    data: {
      prototypeId: prototype.id,
      number: buildNumber,
      commitSha: "b".repeat(40),
      state: "successful",
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })
  return { prototype, build }
}

it("refuses a connection revoked before or during a review change without saving it", async () => {
  await withCanvas(async ({ raw, beforeDelete, prototypeBase }) => {
    const created = await raw(`${prototypeBase}/review_comments`, {
      method: "POST",
      body: JSON.stringify({ review_comment: { build_number: 1, body: "Keep me", anchor } }),
    })
    const {
      comments: [root],
    } = (await created.json()) as { comments: { id: number }[] }

    beforeDelete.run = async () => {
      await prisma.canvasGrant.updateMany({ data: { revokedAt: new Date() } })
    }
    const deleted = await raw(`${prototypeBase}/review_comments/${root!.id}`, {
      method: "DELETE",
    })
    expect(deleted.status).toBe(401)
    await expect(
      prisma.reviewComment.findUniqueOrThrow({ where: { publicId: root!.id } }),
    ).resolves.toMatchObject({ body: "Keep me", deletedAt: null })

    const later = await raw(`${prototypeBase}/review_comments`, {
      method: "POST",
      body: JSON.stringify({ review_comment: { build_number: 1, body: "Too late", anchor } }),
    })
    expect(later.status).toBe(401)
    expect(await prisma.reviewComment.count({ where: { body: "Too late" } })).toBe(0)
  })
}, 30_000)

it("keeps review messages of other prototypes and repositories out of this prototype's path", async () => {
  await withCanvas(async ({ raw, repository, prototypeBase, repositoryBase }) => {
    const sibling = await reviewablePrototype(repository.id, "prototype/sibling")
    const siblingBase = `${repositoryBase}/prototypes/${sibling.prototype.canvasId}`
    const created = await raw(`${siblingBase}/review_comments`, {
      method: "POST",
      body: JSON.stringify({ review_comment: { build_number: 1, body: "Sibling", anchor } }),
    })
    expect(created.status).toBe(201)
    const {
      comments: [siblingRoot],
    } = (await created.json()) as { comments: { id: number }[] }

    const viewer = await prisma.userProfile.findFirstOrThrow({
      where: { provider: "local", login: "local-developer" },
    })
    const elsewhere = await prisma.repository.create({
      data: { nameWithOwner: "local/elsewhere", defaultBranch: "main", localPath: "/elsewhere" },
    })
    const foreign = await reviewablePrototype(elsewhere.id, "prototype/foreign")
    const foreignThread = await prisma.reviewThread.create({
      data: {
        repositoryId: elsewhere.id,
        prototypeId: foreign.prototype.id,
        buildId: foreign.build.id,
        anchor,
        comments: {
          create: { authorId: viewer.userId, authorLogin: "local-developer", body: "Foreign" },
        },
      },
      include: { comments: true },
    })

    for (const id of [siblingRoot!.id, foreignThread.comments[0]!.publicId]) {
      const path = `${prototypeBase}/review_comments/${id}`
      const attempts: [string, string, unknown?][] = [
        [`${path}/thread`, "GET"],
        [path, "PATCH", { review_comment: { body: "Moved" } }],
        [`${path}/replies`, "POST", { review_comment: { body: "Reply" } }],
        [`${path}/resolution`, "POST"],
        [`${path}/read`, "POST", { review_thread_read: { activity_version: 1 } }],
        [
          `${path}/reactions`,
          "POST",
          { review_comment_reaction: { content: "+1", activity_version: 1 } },
        ],
        [path, "DELETE"],
      ]
      for (const [url, method, body] of attempts) {
        const response = await raw(url, {
          method,
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        expect([method, url, response.status]).toEqual([method, url, 404])
      }
      await expect(
        prisma.reviewComment.findUniqueOrThrow({
          where: { publicId: id },
          include: { thread: true, reactions: true, replies: true },
        }),
      ).resolves.toMatchObject({
        editedAt: null,
        deletedAt: null,
        reactions: [],
        replies: [],
        thread: { resolvedAt: null },
      })
    }
  })
}, 30_000)

it("starts a thread only on a successful Build of the addressed prototype", async () => {
  await withCanvas(async ({ raw, repository, prototype, prototypeBase }) => {
    await prisma.build.create({
      data: {
        prototypeId: prototype.id,
        number: 2,
        commitSha: "c".repeat(40),
        state: "failed",
        startedAt: new Date(),
        finishedAt: new Date(),
      },
    })
    await reviewablePrototype(repository.id, "prototype/sibling", 3)

    for (const buildNumber of [2, 3, 4]) {
      const response = await raw(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: JSON.stringify({
          review_comment: { build_number: buildNumber, body: "Wrong Build", anchor },
        }),
      })
      expect([buildNumber, response.status]).toEqual([buildNumber, 404])
    }
    expect(await prisma.reviewComment.count()).toBe(0)
  })
}, 30_000)

it("filters repository summaries by creation time and rejects an empty range", async () => {
  await withCanvas(async ({ extension, raw, prototypeBase, repositoryBase }) => {
    const created: Record<string, string> = {
      Early: "2026-11-01T10:00:00.000Z",
      Middle: "2026-11-15T10:00:00.000Z",
      Late: "2026-11-29T10:00:00.000Z",
    }
    for (const [body, createdAt] of Object.entries(created)) {
      const result = (await extension.request(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: { review_comment: { build_number: 1, body, anchor } },
      })) as { comments: { id: number }[] }
      await prisma.reviewComment.update({
        where: { publicId: result.comments[0]!.id },
        data: { createdAt: new Date(createdAt) },
      })
    }

    const window = (await extension.request(
      `${repositoryBase}/review_comment_summaries?from=2026-11-10T00:00:00Z&to=2026-11-20T00:00:00Z`,
    )) as { comments: { body: string }[]; hasMore: boolean }
    expect(window.comments.map(({ body }) => body)).toEqual(["Middle"])
    expect(window.hasMore).toBe(false)
    const since = (await extension.request(
      `${repositoryBase}/review_comment_summaries?from=2026-11-10T00:00:00Z`,
    )) as { comments: { body: string }[] }
    expect(since.comments.map(({ body }) => body)).toEqual(["Late", "Middle"])

    // Hub stores milliseconds; microsecond bounds must still select exactly as the client asked.
    const middle = "2026-11-15T10:00:00"
    for (const [range, expected] of [
      [`from=${middle}.000500Z`, ["Late"]],
      [`from=${middle}.000000Z&to=${middle}.000500Z`, ["Middle"]],
      [`from=${middle}.000400Z&to=${middle}.000500Z`, []],
    ] as const) {
      const page = (await extension.request(
        `${repositoryBase}/review_comment_summaries?${range}`,
      )) as { comments: { body: string }[] }
      expect(page.comments.map(({ body }) => body)).toEqual(expected)
    }

    for (const range of [
      "from=2026-11-20T00:00:00Z&to=2026-11-10T00:00:00Z",
      "from=2026-11-20T00:00:00Z&to=2026-11-20T00:00:00Z",
    ]) {
      expect((await raw(`${repositoryBase}/review_comment_summaries?${range}`)).status).toBe(400)
    }
  })
}, 30_000)

it("gives a discovered but unregistered branch an empty feed so local drafts stay visible", async () => {
  await withCanvas(async ({ extension, prototype, prototypeBase }) => {
    await prisma.prototype.update({ where: { id: prototype.id }, data: { registeredAt: null } })
    await expect(extension.request(`${prototypeBase}/review_comments`)).resolves.toEqual({
      comments: [],
      nextCursor: null,
      hasMore: false,
    })
    await expect(
      extension.request(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: { review_comment: { build_number: 1, body: "Not yet", anchor } },
      }),
    ).rejects.toMatchObject({ statusCode: 404 })
  })
}, 30_000)

it("returns no review data once stored repository access is withdrawn", async () => {
  await withCanvas(async ({ extension, raw, visibility, prototypeBase, repositoryBase }) => {
    const created = (await extension.request(`${prototypeBase}/review_comments`, {
      method: "POST",
      body: { review_comment: { build_number: 1, body: "Private", anchor } },
    })) as { comments: { id: number }[] }
    visibility.value = false
    for (const path of [
      `${prototypeBase}/review_comments`,
      `${prototypeBase}/review_comments/${created.comments[0]!.id}/thread`,
      `${prototypeBase}/mention_candidates`,
      `${repositoryBase}/review_comments`,
      `${repositoryBase}/review_comment_summaries`,
    ]) {
      const response = await raw(path)
      expect(response.status).toBe(401)
      expect(await response.text()).not.toContain("Private")
    }
  })
}, 30_000)

it("rejects a reaction based on a stale thread version without saving it", async () => {
  await withCanvas(async ({ extension, raw, prototypeBase }) => {
    const created = (await extension.request(`${prototypeBase}/review_comments`, {
      method: "POST",
      body: { review_comment: { build_number: 1, body: "Ship it?", anchor } },
    })) as { comments: { id: number }[] }
    const threadId = created.comments[0]!.id
    await extension.request(`${prototypeBase}/review_comments/${threadId}/replies`, {
      method: "POST",
      body: { review_comment: { body: "Not yet" } },
    })

    const stale = await raw(`${prototypeBase}/review_comments/${threadId}/reactions`, {
      method: "POST",
      body: JSON.stringify({
        review_comment_reaction: { content: "+1", activity_version: 1 },
      }),
    })
    expect(stale.status).toBe(409)
    expect(await prisma.reviewReaction.count()).toBe(0)
  })
}, 30_000)

it("suggests and notifies a mentioned teammate as Hub's review pages do", async () => {
  await withCanvas(async ({ extension, prototypeBase }) => {
    const mona = await localTeammate("mona")

    await expect(extension.request(`${prototypeBase}/mention_candidates?q=mo`)).resolves.toEqual({
      candidates: [{ login: "mona", avatarUrl: null }],
    })
    await extension.request(`${prototypeBase}/review_comments`, {
      method: "POST",
      body: { review_comment: { build_number: 1, body: "Can you check this, @mona?", anchor } },
    })
    expect(
      await prisma.reviewNotification.findMany({ select: { recipientKey: true, kind: true } }),
    ).toEqual([{ recipientKey: `user:${mona.id}`, kind: "mention" }])
  })
}, 30_000)

it("delivers review changes to a canvas socket admitted by its ticket until access ends", async () => {
  await withCanvas(
    async ({ extension, realtimeReady, repository, prototype, build, prototypeBase }) => {
      await realtimeReady
      const ticket = (await extension.request(`${prototypeBase}/realtime_ticket`, {
        method: "POST",
      })) as { url: string; protocol: string; channel: string }
      expect(ticket.channel).toBe(`review:${repository.id}:${prototype.id}`)

      const forged = new WebSocket(ticket.url, [
        "replica-canvas.v1",
        `${ticket.protocol.slice(0, -1)}${ticket.protocol.endsWith("A") ? "B" : "A"}`,
      ])
      forged.on("error", () => {})
      expect(await rejected(forged)).toBe(401)
      const outOfRange = new WebSocket(ticket.url, [
        "replica-canvas.v1",
        ticket.protocol.replace(/^replica-canvas\.\d+\./, "replica-canvas.9999999999."),
      ])
      outOfRange.on("error", () => {})
      expect(await rejected(outOfRange)).toBe(401)

      const socket = new WebSocket(ticket.url, ["replica-canvas.v1", ticket.protocol])
      onTestFinished(() => socket.terminate())
      await once(socket, "open")
      expect(socket.protocol).toBe("replica-canvas.v1")
      const subscribed = once(socket, "message")
      socket.send(JSON.stringify({ type: "subscribe", channel: ticket.channel }))
      expect(parseMessage(((await subscribed) as [WebSocket.RawData])[0])).toEqual({
        type: "subscribed",
        channel: ticket.channel,
      })

      const changed = once(socket, "message")
      await extension.request(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: { review_comment: { build_number: 1, body: "Live", anchor } },
      })
      expect(parseMessage(((await changed) as [WebSocket.RawData])[0])).toEqual({
        type: "event",
        channel: ticket.channel,
        event: { type: "changed", payload: null },
      })

      await prisma.canvasGrant.updateMany({ data: { revokedAt: new Date() } })
      const closed = Promise.race([
        once(socket, "close").then((args) => (args as [number])[0]),
        once(socket, "message").then(() => "delivered after revocation"),
      ])
      await prisma.reviewThread.create({
        data: {
          repositoryId: repository.id,
          prototypeId: prototype.id,
          buildId: build.id,
          anchor,
          comments: {
            create: {
              authorId: (await prisma.user.create({ data: {} })).id,
              authorLogin: "mona",
              body: "Hidden",
            },
          },
        },
      })
      await expect(closed).resolves.toBe(4403)
    },
  )
}, 30_000)

it("keeps a canvas ticket to its own prototype's channel", async () => {
  await withCanvas(async ({ extension, realtimeReady, repository, prototypeBase }) => {
    await realtimeReady
    const ticket = (await extension.request(`${prototypeBase}/realtime_ticket`, {
      method: "POST",
    })) as { url: string; protocol: string }
    const other = await reviewablePrototype(repository.id, "prototype/other")
    const socket = new WebSocket(ticket.url, ["replica-canvas.v1", ticket.protocol])
    onTestFinished(() => socket.terminate())
    await once(socket, "open")
    const reply = once(socket, "message")
    socket.send(
      JSON.stringify({
        type: "subscribe",
        channel: `review:${repository.id}:${other.prototype.id}`,
      }),
    )
    expect(parseMessage(((await reply) as [WebSocket.RawData])[0])).toEqual({
      type: "error",
      code: "FORBIDDEN",
    })
  })
}, 30_000)

it("admits a canvas ticket for 30 seconds after it is issued", async () => {
  await withCanvas(async ({ extension, prototypeBase }) => {
    const before = Date.now()
    const ticket = (await extension.request(`${prototypeBase}/realtime_ticket`, {
      method: "POST",
    })) as { url: string; protocol: string }
    const after = Date.now()

    vi.useFakeTimers({ toFake: ["Date"], now: before + 29_000 })
    const socket = new WebSocket(ticket.url, ["replica-canvas.v1", ticket.protocol])
    onTestFinished(() => socket.terminate())
    await once(socket, "open")

    vi.setSystemTime(after + 30_000)
    const expired = new WebSocket(ticket.url, ["replica-canvas.v1", ticket.protocol])
    expired.on("error", () => {})
    expect(await rejected(expired)).toBe(401)
  })
}, 30_000)

it("refuses a canvas ticket issued before the connection's access token was renewed", async () => {
  await withCanvas(async ({ extension, prototypeBase }) => {
    const stale = (await extension.request(`${prototypeBase}/realtime_ticket`, {
      method: "POST",
    })) as { url: string; protocol: string }
    await prisma.canvasGrant.updateMany({ data: { expiresAt: new Date(0) } })
    expect(await extension.status({ register: false })).toMatchObject({ state: "connected" })

    const refused = new WebSocket(stale.url, ["replica-canvas.v1", stale.protocol])
    refused.on("error", () => {})
    expect(await rejected(refused)).toBe(401)
    const renewed = (await extension.request(`${prototypeBase}/realtime_ticket`, {
      method: "POST",
    })) as { url: string; protocol: string }
    const socket = new WebSocket(renewed.url, ["replica-canvas.v1", renewed.protocol])
    onTestFinished(() => socket.terminate())
    await once(socket, "open")
  })
}, 30_000)

it("closes a canvas socket from any origin once its user can no longer read the repository", async () => {
  await withCanvas(
    async ({
      extension,
      realtimeReady,
      permission,
      repository,
      prototype,
      build,
      prototypeBase,
    }) => {
      await realtimeReady
      const ticket = (await extension.request(`${prototypeBase}/realtime_ticket`, {
        method: "POST",
      })) as { url: string; protocol: string; channel: string }
      const socket = new WebSocket(ticket.url, ["replica-canvas.v1", ticket.protocol], {
        origin: "https://elsewhere.example.test",
      })
      onTestFinished(() => socket.terminate())
      await once(socket, "open")
      const subscribed = once(socket, "message")
      socket.send(JSON.stringify({ type: "subscribe", channel: ticket.channel }))
      expect(parseMessage(((await subscribed) as [WebSocket.RawData])[0])).toEqual({
        type: "subscribed",
        channel: ticket.channel,
      })

      permission.value = "none"
      const closed = Promise.race([
        once(socket, "close").then((args) => (args as [number])[0]),
        once(socket, "message").then(() => "delivered without repository access"),
      ])
      await prisma.reviewThread.create({
        data: {
          repositoryId: repository.id,
          prototypeId: prototype.id,
          buildId: build.id,
          anchor,
          comments: {
            create: {
              authorId: (await prisma.user.create({ data: {} })).id,
              authorLogin: "mona",
              body: "Hidden",
            },
          },
        },
      })
      await expect(closed).resolves.toBe(4403)
    },
  )
}, 30_000)
