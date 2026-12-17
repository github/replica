import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"

import { withCanvas } from "../../../../../test/canvas/with-canvas"
import { PublicSharingError } from "../../../../domains/public-sharing/errors"
import { prisma } from "../../../../integrations/prisma"
import { createPublicSharingRouteDependencies } from "../../public-sharing/create-public-sharing-route-dependencies"
import type { CanvasShareLink, CanvasShareLinkPage } from "../contracts"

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

it("lists shareable Builds newest first and lets the extension share an older Build", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ extension, raw, prototype, build, prototypeBase }) => {
      await shareableBuild(build.id)
      const newerBuild = await prisma.build.create({
        data: {
          prototypeId: prototype.id,
          number: 2,
          commitSha: "b".repeat(40),
          state: "successful",
        },
      })
      await shareableBuild(newerBuild.id)
      await expect(
        extension.request("/api/canvas/prototype?branch=prototype%2Fexample"),
      ).resolves.toMatchObject({
        publicSharingEnabled: true,
        canManageShareLinks: true,
        publicShareOrigin: null,
        shareLinkExpirationOptions: ["one_day", "seven_days"],
      })
      await expect(extension.request(`${prototypeBase}/share_links`)).resolves.toMatchObject({
        shareableBuilds: [2, 1],
        shareLinks: [],
      })

      const created = await raw(`${prototypeBase}/share_links`, {
        method: "POST",
        body: JSON.stringify({
          share_link: { build_number: 1, label: " Partner review ", expiration: "seven_days" },
        }),
      })
      expect(created.status).toBe(201)
      const { publicShareOrigin, ...link } = (await created.json()) as CanvasShareLink &
        Pick<CanvasShareLinkPage, "publicShareOrigin">
      expect(publicShareOrigin).toBeNull()
      expect(link).toMatchObject({
        buildNumber: 1,
        label: "Partner review",
        createdBy: { login: "local-developer", name: null },
        viewerCanRevoke: true,
        status: "active",
        hasPassword: false,
      })
      expect(link.url).toBe(`${extension.origin}/shared/${link.id}`)

      await expect(extension.request(`${prototypeBase}/share_links`)).resolves.toEqual({
        publicShareOrigin: null,
        shareLinkPasswordRequirement: null,
        shareableBuilds: [2, 1],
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

it("reports the current reader origin in connected sharing responses", async () => {
  const publicShareOrigin = "https://reader.example"
  const publicSharing = { ...(await localSharing(true)), publicShareOrigin }
  await withCanvas(
    async ({ extension, build, prototypeBase }) => {
      await expect(
        extension.request("/api/canvas/prototype?branch=prototype%2Fexample"),
      ).resolves.toMatchObject({ publicShareOrigin })
      await shareableBuild(build.id)
      const route = `${prototypeBase}/share_links`
      await expect(
        extension.request(route, {
          method: "POST",
          body: { share_link: { build_number: 1, label: "Review", expiration: "one_day" } },
        }),
      ).resolves.toMatchObject({ publicShareOrigin })

      publicSharing.publicShareOrigin = "https://custom-reader.example"
      await expect(extension.request(route)).resolves.toMatchObject({
        publicShareOrigin: publicSharing.publicShareOrigin,
        shareLinks: [{ label: "Review" }],
      })
    },
    { publicSharing },
  )
}, 30_000)

it("forwards the password and reports a missing or short one with a stable code", async () => {
  const sharing = await localSharing(true)
  const passwords: (string | undefined)[] = []
  // Export links need hosted GitHub sharing; this stands in for its password checks.
  const publicSharing = {
    ...sharing,
    createLink(input: Parameters<typeof sharing.createLink>[0]) {
      passwords.push(input.password)
      return Promise.reject(
        input.password
          ? new PublicSharingError("invalid_password", "Use a longer password.")
          : new PublicSharingError("password_required", "Public links need a password."),
      )
    },
  }
  await withCanvas(
    async ({ raw, build, prototypeBase }) => {
      await shareableBuild(build.id)
      const shareLink = { build_number: 1, label: "Partner review", expiration: "seven_days" }
      for (const [password, code] of [
        [undefined, "share_link_password_required"],
        ["fifteen-chars15", "share_link_password_invalid"],
        ["a".repeat(1_100), "share_link_password_invalid"],
      ] as const) {
        const response = await raw(`${prototypeBase}/share_links`, {
          method: "POST",
          body: JSON.stringify({ share_link: { ...shareLink, password } }),
        })
        expect(response.status).toBe(422)
        expect(await response.json()).toMatchObject({ code })
      }
      expect(passwords).toEqual([undefined, "fifteen-chars15", "a".repeat(1_100)])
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
        shareLinks: { id: string; label: string }[]
        hasMore: boolean
        nextCursor: string
      }
      expect(first.shareLinks).toHaveLength(25)
      expect(first.hasMore).toBe(true)
      // Revoking a link from the first page must not shift the next page past a link.
      await extension.request(`${prototypeBase}/share_links/${first.shareLinks[0]!.id}`, {
        method: "DELETE",
      })
      const rest = (await extension.request(
        `${prototypeBase}/share_links?cursor=${first.nextCursor}`,
      )) as { shareLinks: { label: string }[]; hasMore: boolean }
      expect(rest).toMatchObject({ hasMore: false, nextCursor: null })
      expect(rest).not.toHaveProperty("shareableBuilds")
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
        shareLinkExpirationOptions: ["one_day", "seven_days"],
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
      permission.value = "read"
      expect((await raw(`${prototypeBase}/share_links`)).status).toBe(403)
      permission.value = "none"
      expect((await raw(`${prototypeBase}/share_links`)).status).toBe(403)
      expect(await prisma.shareLink.count()).toBe(0)
    },
    { publicSharing },
  )
}, 30_000)

it("lists only share links that are neither revoked nor expired", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ extension, repository, prototype, build, prototypeBase }) => {
      await shareableBuild(build.id)
      const user = await prisma.user.create({ data: {} })
      const [active, revoked, expired] = await Promise.all(
        ["Active", "Revoked", "Expired"].map((label) =>
          publicSharing.createLink({
            repositoryId: repository.id,
            prototypeId: prototype.id,
            buildNumber: 1,
            createdById: user.id,
            createdByLogin: "mona",
            label,
            expiration: "one_day",
          }),
        ),
      )
      await prisma.shareLink.update({
        where: { publicId: revoked!.publicId },
        data: { revokedAt: new Date() },
      })
      await prisma.shareLink.update({
        where: { publicId: expired!.publicId },
        data: {
          createdAt: new Date(Date.now() - 2 * 86_400_000),
          expiresAt: new Date(Date.now() - 1000),
        },
      })

      await expect(extension.request(`${prototypeBase}/share_links`)).resolves.toMatchObject({
        shareLinks: [{ id: active!.publicId, label: "Active" }],
        hasMore: false,
      })
    },
    { publicSharing },
  )
}, 30_000)

it("keeps another prototype's share links, Builds and pages out of this prototype", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ extension, raw, repository, repositoryBase, prototypeBase }) => {
      const other = await prisma.prototype.create({
        data: { repositoryId: repository.id, branchName: "prototype/other", name: "Other" },
      })
      const otherBuild = await prisma.build.create({
        data: { prototypeId: other.id, number: 3, commitSha: "b".repeat(40), state: "successful" },
      })
      await shareableBuild(otherBuild.id)
      const user = await prisma.user.create({ data: {} })
      const links = []
      for (let index = 0; index < 26; index += 1) {
        links.push(
          await publicSharing.createLink({
            repositoryId: repository.id,
            prototypeId: other.id,
            buildNumber: 3,
            createdById: user.id,
            createdByLogin: "mona",
            label: `Other ${index}`,
            expiration: "one_day",
          }),
        )
      }
      const { nextCursor } = (await extension.request(
        `${repositoryBase}/prototypes/${other.canvasId}/share_links`,
      )) as { nextCursor: string }

      await expect(extension.request(`${prototypeBase}/share_links`)).resolves.toMatchObject({
        shareableBuilds: [],
      })
      expect((await raw(`${prototypeBase}/share_links?cursor=${nextCursor}`)).status).toBe(400)
      await expect(
        extension.request(`${prototypeBase}/share_links/${links[0]!.publicId}`, {
          method: "DELETE",
        }),
      ).rejects.toMatchObject({ statusCode: 404 })
      const created = await raw(`${prototypeBase}/share_links`, {
        method: "POST",
        body: JSON.stringify({
          share_link: { build_number: 3, label: "Borrowed", expiration: "one_day" },
        }),
      })
      expect(created.status).toBe(404)
      expect(await prisma.shareLink.count({ where: { revokedAt: null } })).toBe(26)
      expect(await prisma.shareLink.count({ where: { prototypeId: { not: other.id } } })).toBe(0)
    },
    { publicSharing },
  )
}, 30_000)

it("refuses to share a Build that cannot be shared", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ extension, raw, prototype, prototypeBase }) => {
      const failed = await prisma.build.create({
        data: { prototypeId: prototype.id, number: 2, commitSha: "c".repeat(40), state: "failed" },
      })
      await shareableBuild(failed.id)
      await expect(extension.request(`${prototypeBase}/share_links`)).resolves.toMatchObject({
        shareableBuilds: [],
      })

      // Build 1 succeeded without a preview, Build 2 failed and Build 9 does not exist.
      for (const buildNumber of [1, 2, 9]) {
        const created = await raw(`${prototypeBase}/share_links`, {
          method: "POST",
          body: JSON.stringify({
            share_link: { build_number: buildNumber, label: "Review", expiration: "one_day" },
          }),
        })
        expect(created.status).toBe(404)
      }
      expect(await prisma.shareLink.count()).toBe(0)
    },
    { publicSharing },
  )
}, 30_000)

it("refuses share-link requests from browsers or without a valid connection token", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ raw, build, prototypeBase }) => {
      await shareableBuild(build.id)
      const body = JSON.stringify({
        share_link: { build_number: 1, label: "Review", expiration: "one_day" },
      })

      const browser = await raw(`${prototypeBase}/share_links`, {
        method: "POST",
        headers: { Origin: "http://127.0.0.1" },
        body,
      })
      expect(browser.status).toBe(403)
      const forged = await raw(`${prototypeBase}/share_links`, {
        method: "POST",
        headers: { Authorization: `Bearer rp_${"A".repeat(43)}` },
        body,
      })
      expect(forged.status).toBe(401)
      expect(await prisma.shareLink.count()).toBe(0)
    },
    { publicSharing },
  )
}, 30_000)

it("returns no share links once stored repository access is withdrawn", async () => {
  const publicSharing = await localSharing(true)
  await withCanvas(
    async ({ raw, visibility, prototypeBase }) => {
      visibility.value = false
      expect((await raw(`${prototypeBase}/share_links`)).status).toBe(401)
    },
    { publicSharing },
  )
}, 30_000)
