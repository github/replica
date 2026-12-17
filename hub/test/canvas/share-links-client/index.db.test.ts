import { randomUUID } from "node:crypto"
import { expect, it, vi } from "vitest"

import { createShareLinks } from "../../../../.github/extensions/replica-prototype/share-links/index.mjs"
import { prisma } from "../../../server/integrations/prisma"
import { createPublicSharingRouteDependencies } from "../../../server/routes/api/public-sharing/create-public-sharing-route-dependencies"
import { withCanvas } from "../with-canvas"

it("shares the displayed Build through the connected Canvas client after a newer Build arrives", async () => {
  const publicSharing = await createPublicSharingRouteDependencies({
    HUB_APPLICATION_ORIGIN: "http://hub.localhost:3001",
    HUB_PREVIEW_ORIGIN: "http://preview.localhost:3001",
    HUB_SHARE_LINK_MAX_DAYS: "7",
  })
  await publicSharing.changeSettings("enable")

  await withCanvas(
    async ({ extension, prototype, build }) => {
      const artifact = {
        byteLength: 15,
        kind: "dist" as const,
        path: "dist/index.html",
      }
      await prisma.buildArtifact.create({
        data: { ...artifact, buildId: build.id, storageKey: randomUUID() },
      })
      const launchBrowser = vi.fn(() => Promise.resolve({ ok: true }))
      const share = createShareLinks(() => Promise.resolve(extension), launchBrowser, {
        read: () => Promise.resolve(false),
        write: () => Promise.resolve(),
        readFullScreenPreview: () => Promise.resolve(true),
        writeFullScreenPreview: () => Promise.resolve(),
      })

      const context = await share("context")
      if (!("target" in context) || !context.target) throw new Error("No sharing context.")
      expect(context).toMatchObject({
        prototype: { canManageShareLinks: true, build: { number: build.number } },
      })
      const target = { target: context.target }
      const emptyPage = {
        shareLinks: [],
        hasMore: false,
        nextCursor: null,
        shareLinkPasswordRequirement: null,
      }
      await expect(share("list", target)).resolves.toEqual({
        ...emptyPage,
        shareableBuilds: [build.number],
      })

      const newerBuild = await prisma.build.create({
        data: {
          prototypeId: prototype.id,
          number: build.number + 1,
          commitSha: "b".repeat(40),
          state: "successful",
          startedAt: new Date("2026-11-21T12:00:00Z"),
          finishedAt: new Date("2026-11-21T12:01:00Z"),
          artifacts: { create: { ...artifact, storageKey: randomUUID() } },
        },
      })
      await expect(
        extension.request("/api/canvas/prototype?branch=prototype%2Fexample"),
      ).resolves.toMatchObject({ build: { number: newerBuild.number } })
      const refreshedPage = { ...emptyPage, shareableBuilds: [newerBuild.number, build.number] }

      const created = await share("create", {
        ...target,
        buildNumber: build.number,
        label: "Partner review",
        expiration: "seven_days",
      })
      if (!("id" in created) || !created.id) throw new Error("No share link was created.")
      const publicUrl = `${extension.origin}/shared/${created.id}`
      expect(created).toMatchObject({
        url: publicUrl,
        buildNumber: build.number,
        label: "Partner review",
        status: "active",
        viewerCanRevoke: true,
        createdBy: { login: "local-developer", name: null },
      })
      await expect(share("list", target)).resolves.toEqual({
        ...refreshedPage,
        shareLinks: [created],
      })

      const selected = { ...target, id: created.id }
      await expect(share("open", selected)).resolves.toEqual({ opened: true })
      expect(launchBrowser).toHaveBeenCalledExactlyOnceWith(publicUrl)
      await expect(share("delete", selected)).resolves.toEqual({ status: "revoked" })
      await expect(share("list", target)).resolves.toEqual(refreshedPage)
    },
    { publicSharing },
  )
}, 30_000)
