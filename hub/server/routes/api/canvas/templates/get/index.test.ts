import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import express from "express"
import { describe, expect, it, vi } from "vitest"

import type { CanvasAuthorization } from "../../../../../domains/canvas/authorization"
import type { PrismaClient } from "../../../../../generated/prisma/client"
import { authorizeCanvasReview } from "../../../../../domains/canvas/authorize-canvas-review"
import { authorizeCanvasRequest } from "../../authorize-canvas-request"
import { confirmCanvasRead } from "../../confirm-canvas-read"
import type { CanvasTemplateDependencies } from "./types"
import { get } from "."

vi.mock("../../authorize-canvas-request", () => ({ authorizeCanvasRequest: vi.fn() }))
vi.mock("../../confirm-canvas-read", () => ({ confirmCanvasRead: vi.fn() }))
vi.mock("../../../../../domains/canvas/authorize-canvas-review", () => ({
  authorizeCanvasReview: vi.fn(),
}))

async function withManifest(
  bytes: Uint8Array,
  storage: CanvasTemplateDependencies["storage"],
  run: (response: Response) => Promise<void>,
) {
  const repositoryId = "11111111-1111-4111-8111-111111111111"
  vi.mocked(authorizeCanvasReview).mockResolvedValue({
    status: "ok",
    data: { grantId: 1 },
  } as Awaited<ReturnType<typeof authorizeCanvasReview>>)
  vi.mocked(authorizeCanvasRequest).mockResolvedValue({
    grantId: 1,
    tokenDigest: "a".repeat(64),
    permission: "read",
    prototype: null,
    repository: {
      id: repositoryId,
      canvasId: 456,
      githubRepositoryId: 456n,
      defaultBranch: "main",
      local: false,
    },
    viewer: {
      membershipId: "22222222-2222-4222-8222-222222222222",
      externalIdentityId: "33333333-3333-4333-8333-333333333333",
      providerRevisionId: "44444444-4444-4444-8444-444444444444",
      revocationRevision: 0,
      sessionProvider: "github",
      issuer: "https://github.com",
      subject: "123",
      userId: "55555555-5555-4555-8555-555555555555",
      viewerId: 1,
      login: "template-viewer",
      name: null,
      githubAccessRevision: 0,
      role: "MEMBER",
    },
  })
  vi.mocked(confirmCanvasRead).mockResolvedValue(true)
  const app = express()
  app.get(
    "/api/canvas/templates",
    get({
      load: () =>
        Promise.resolve({
          prisma: {} as PrismaClient,
          authority: {} as CanvasAuthorization,
        }),
      findBuild: () =>
        Promise.resolve({
          repository: {
            id: repositoryId,
            nameWithOwner: "example/templates",
            defaultBranch: "main",
            localPath: null,
          },
          build: {
            id: "66666666-6666-4666-8666-666666666666",
            prototypeId: "77777777-7777-4777-8777-777777777777",
            number: 2,
            artifacts: [
              { path: "templates.json", storageKey: "saved-manifest", byteLength: bytes.length },
            ],
          },
        }),
      isRepositoryVisible: vi.fn().mockResolvedValue(true),
      storage,
    }),
  )
  const server = createServer(app)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    const { port } = server.address() as AddressInfo
    await run(await fetch(`http://127.0.0.1:${port}/api/canvas/templates`))
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
}

describe("get()", () => {
  it("returns the Canvas catalog without preview-only fields or prompt instructions", async () => {
    const route = "/settings.v2?panel=1#heading"
    const bytes = Buffer.from(
      JSON.stringify({
        version: 1,
        templates: [
          {
            id: "settings",
            name: "Settings",
            category: "Administration",
            description: "Edit preferences.",
            path: route,
          },
        ],
      }),
    )
    await withManifest(
      bytes,
      { read: () => Promise.resolve({ status: "ok", bytes }) },
      async (response) => {
        expect(response.status).toBe(200)
        const copyText: unknown = expect.any(String)
        expect(await response.json()).toEqual({
          templates: [
            { id: "default", name: "Default", route: "/" },
            { id: "settings", name: "Settings", route },
          ],
          copy: {
            heading: copyText,
            descriptionPlaceholder: copyText,
            templateLabel: copyText,
            previewUnavailable: copyText,
            addDetails: copyText,
            editDetails: copyText,
            detailsHeading: copyText,
            detailsDescription: copyText,
            changeLabel: copyText,
            changePlaceholder: copyText,
            audienceLabel: copyText,
            audiencePlaceholder: copyText,
            outcomeLabel: copyText,
            outcomePlaceholder: copyText,
            closeDetails: copyText,
            saveDetails: copyText,
            submitLabel: copyText,
          },
        })
      },
    )
  })

  it.each(["invalid", "not-found", "unavailable", "unconfigured"] as const)(
    "reports a %s saved manifest instead of silently returning Default",
    async (failure) => {
      const bytes = Buffer.from('{"version":1,"templates":[{"id":"broken"}]}')
      await withManifest(
        bytes,
        failure === "unconfigured"
          ? undefined
          : {
              read: () =>
                Promise.resolve(
                  failure === "invalid" ? { status: "ok", bytes } : { status: failure },
                ),
            },
        async (response) => {
          expect(response.status).toBe(503)
          expect(await response.json()).toEqual({
            error:
              "Hub could not read templates.json from the latest successful default-branch Build. Try again.",
          })
        },
      )
    },
  )
})
