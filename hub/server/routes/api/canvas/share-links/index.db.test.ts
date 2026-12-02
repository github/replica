import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"

import { withCanvas } from "../../../../../test/canvas/with-canvas"
import { prisma } from "../../../../integrations/prisma"
import { createPublicSharingRouteDependencies } from "../../public-sharing/create-public-sharing-route-dependencies"

async function localSharing(enabled: boolean) {
  const sharing = await createPublicSharingRouteDependencies({
    HUB_APPLICATION_ORIGIN: "http://hub.localhost:3001",
    HUB_PREVIEW_ORIGIN: "http://preview.localhost:3001",
    HUB_SHARE_LINK_MAX_DAYS: "7",
  })
  if (enabled) await sharing.changeSettings("enable")
  return sharing
}

async function shareableBuild(buildId: string) {
  await prisma.buildArtifact.create({
    data: {
      buildId,
      byteLength: 15,
      kind: "dist",
      path: "dist/index.html",
      storageKey: randomUUID(),
    },
  })
}

it("lets the extension list, create and revoke share links while sharing is on", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ extension, raw, build, prototypeBase }) => {
      await shareableBuild(build.id)
      await expect(
        extension.request("/api/canvas/prototype?branch=prototype%2Fexample"),
      ).resolves.toMatchObject({
        publicSharingEnabled: true,
        canManageShareLinks: true,
        shareLinkExpirationOptions: ["one_day", "seven_days"],
      })

      const created = await raw(`${prototypeBase}/share_links`, {
        method: "POST",
        body: JSON.stringify({
          share_link: { build_number: 1, label: " Partner review ", expiration: "seven_days" },
        }),
      })
      expect(created.status).toBe(201)
      const link = (await created.json()) as { id: string; url: string }
      expect(link).toMatchObject({
        buildNumber: 1,
        label: "Partner review",
        createdBy: { login: "local-developer", name: null },
        viewerCanRevoke: true,
        status: "active",
        hasPassword: false,
      })
      expect(new URL(link.url).pathname).toBe(`/shared/${link.id}`)

      await expect(extension.request(`${prototypeBase}/share_links`)).resolves.toEqual({
        shareLinks: [link],
        hasMore: false,
        nextCursor: null,
      })
      await expect(
        extension.request(`${prototypeBase}/share_links/${link.id}`, { method: "DELETE" }),
      ).resolves.toEqual({ status: "revoked" })
      await expect(extension.request(`${prototypeBase}/share_links`)).resolves.toMatchObject({
        shareLinks: [],
      })
      await expect(
        extension.request(`${prototypeBase}/share_links/${link.id}`, { method: "DELETE" }),
      ).rejects.toMatchObject({ statusCode: 404 })
      await expect(
        extension.request(`${prototypeBase}/share_links`, {
          method: "POST",
          body: { share_link: { build_number: 1, label: "Too long", expiration: "thirty_days" } },
        }),
      ).rejects.toMatchObject({ statusCode: 422 })
    },
    { publicSharing },
  )
}, 30_000)

it("pages active share links newest first", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ extension, repository, prototype, build, prototypeBase }) => {
      await shareableBuild(build.id)
      const user = await prisma.user.create({ data: {} })
      for (let index = 0; index < 26; index += 1) {
        await publicSharing.createLink({
          repositoryId: repository.id,
          prototypeId: prototype.id,
          buildNumber: 1,
          createdById: user.id,
          createdByLogin: "mona",
          label: `Link ${index}`,
          expiration: "one_day",
        })
      }
      const first = (await extension.request(`${prototypeBase}/share_links`)) as {
        shareLinks: { label: string }[]
        hasMore: boolean
        nextCursor: string
      }
      expect(first.shareLinks).toHaveLength(25)
      expect(first.hasMore).toBe(true)
      const rest = (await extension.request(
        `${prototypeBase}/share_links?cursor=${first.nextCursor}`,
      )) as { shareLinks: { label: string }[]; hasMore: boolean }
      expect(rest).toMatchObject({ hasMore: false, nextCursor: null })
      expect(
        new Set([...first.shareLinks, ...rest.shareLinks].map(({ label }) => label)).size,
      ).toBe(26)
    },
    { publicSharing },
  )
}, 30_000)

it("refuses share links while sharing is off or repository access is gone", async () => {
  const publicSharing = await localSharing(false)
  await withCanvas(
    async ({ extension, raw, permission, build, prototypeBase }) => {
      await shareableBuild(build.id)
      await expect(
        extension.request("/api/canvas/prototype?branch=prototype%2Fexample"),
      ).resolves.toMatchObject({
        publicSharingEnabled: false,
        canManageShareLinks: false,
        shareLinkExpirationOptions: [],
      })
      const listed = await raw(`${prototypeBase}/share_links`)
      expect(listed.status).toBe(403)
      expect(await listed.json()).toMatchObject({ code: "public_sharing_disabled" })
      const created = await raw(`${prototypeBase}/share_links`, {
        method: "POST",
        body: JSON.stringify({
          share_link: { build_number: 1, label: "Hidden", expiration: "one_day" },
        }),
      })
      expect(created.status).toBe(403)

      await publicSharing.changeSettings("enable")
      permission.value = "none"
      expect((await raw(`${prototypeBase}/share_links`)).status).toBe(403)
      expect(await prisma.shareLink.count()).toBe(0)
    },
    { publicSharing },
  )
}, 30_000)
