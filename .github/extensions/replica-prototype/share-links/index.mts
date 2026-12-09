import { randomUUID } from "node:crypto"

import { createShareControlPreferences } from "../share-control-preferences/index.mjs"
import { readHubObject } from "../read-hub-object/index.mjs"
import { readHubError } from "../read-hub-error/index.mjs"
import type { ShareControlPreferences } from "../share-control-preferences/index.mjs"
import type { HubClient, HubRequestOptions, ConnectionScope } from "../create-hub-client/index.mjs"

export type ShareHub = Pick<HubClient, "origin" | "checkout" | "request">
export type ShareBrowser = (url: string) => Promise<{ ok: boolean; error?: string }>
export type ShareLinks = ReturnType<typeof createShareLinks>
export type ShareLink = ReturnType<typeof projectLink>
type ShareTarget = {
  id: string
  origin: string
  repository: string
  branch: string
  connectionScope: ConnectionScope
  links: Map<string, ShareLink>
  listing?: { cursor: string; ids: Set<string> }
  generation: number
  prototypeId?: number
  base?: string
  canManage?: boolean
  publicSharingEnabled?: unknown
  publicShareOrigin: string | null
  expirations: Set<unknown>
  buildNumbers: Set<number>
  preferenceIdentity?: string
  authorization?: { url: string; expiresAt: string } | null
  uncertain?: boolean
}

const EXPIRATIONS = new Set(["one_day", "seven_days", "thirty_days", "never"])
const SHARE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const READER_ORIGIN_CHANGED = "share_reader_origin_changed"

function fail(statusCode: number, message: string, code?: string): never {
  throw Object.assign(new Error(message), { statusCode, code })
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

function shareId(value: unknown): value is string {
  return typeof value === "string" && SHARE_ID.test(value)
}

function validDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
}

function readerOrigin(value: unknown, hubOrigin: string) {
  if (value == null) return null
  const reader = typeof value === "string" ? URL.parse(value) : null
  if (
    reader?.protocol === "https:" &&
    reader.origin === value &&
    reader.hostname !== new URL(hubOrigin).hostname
  )
    return reader.origin
}

function sharePasswordRequirement(value: unknown) {
  if (value == null || value === "required" || value === "optional") return value
  fail(502, "Hub returned an invalid share-link password requirement.")
}

function publicShareUrl(
  value: unknown,
  id: string,
  origin: string,
  publicShareOrigin: string | null,
) {
  if (value === null) return null
  if (typeof value !== "string" || !URL.canParse(value))
    fail(502, "Hub returned an invalid public share URL.")
  const url = new URL(value)
  const hubShare = url.origin === origin && url.pathname === `/shared/${id}`
  const publicExport = url.origin === publicShareOrigin && url.pathname === `/s/${id}`
  if (url.href !== `${url.origin}${url.pathname}` || (!hubShare && !publicExport))
    fail(502, "Hub returned an invalid public share URL.")
  return url.href
}

function projectLink(input: unknown, target: Pick<ShareTarget, "origin" | "publicShareOrigin">) {
  const value = readHubObject(input)
  const createdBy = readHubObject(value?.createdBy)
  if (
    !value ||
    !shareId(value.id) ||
    !positive(value.buildNumber) ||
    typeof value.label !== "string" ||
    !value.label.trim() ||
    Buffer.byteLength(value.label) > 100 ||
    !validDate(value.expiresAt) ||
    !validDate(value.createdAt) ||
    !createdBy ||
    typeof createdBy.login !== "string" ||
    createdBy.login.length > 256 ||
    (createdBy.name !== null && typeof createdBy.name !== "string") ||
    typeof value.viewerCanRevoke !== "boolean" ||
    typeof value.hasPassword !== "boolean" ||
    (value.status !== "active" &&
      value.status !== "pending" &&
      value.status !== "updating" &&
      value.status !== "failed" &&
      value.status !== "revoking")
  )
    fail(502, "Hub returned an invalid share link.")
  return {
    id: value.id,
    url: publicShareUrl(value.url, value.id, target.origin, target.publicShareOrigin),
    buildNumber: value.buildNumber,
    label: value.label,
    expiresAt: value.expiresAt,
    createdAt: value.createdAt,
    createdBy: { login: createdBy.login, name: createdBy.name },
    viewerCanRevoke: value.viewerCanRevoke,
    hasPassword: value.hasPassword,
    status: value.status,
  }
}

export function createShareLinks(
  hubClient: () => Promise<ShareHub | null | undefined>,
  launchBrowser: ShareBrowser,
  preferences: ShareControlPreferences = createShareControlPreferences(),
) {
  let current: ShareTarget | undefined
  let opening = false
  let mutating = false

  async function verify(target: ShareTarget) {
    const hub = await hubClient()
    const checkout = hub && (await hub.checkout())
    if (
      !hub ||
      hub.origin !== target.origin ||
      checkout?.repository !== target.repository ||
      checkout?.branch !== target.branch ||
      current !== target
    )
      fail(
        409,
        "Hub or checkout changed. Return to preview and reopen Share prototype.",
        "stale_share_target",
      )
    return hub
  }

  function requireCurrentResponse(target: ShareTarget, generation: number) {
    if (generation !== target.generation)
      fail(
        409,
        "Sharing access changed. Refresh active links before trying again.",
        "stale_share_target",
      )
  }

  // Keep the context, but prevent older replies from restoring access.
  function forgetAuthorization(target: ShareTarget) {
    target.generation += 1
    target.links.clear()
    target.listing = undefined
    target.authorization = null
  }

  function requireCurrentReaderOrigin(target: ShareTarget, advertised: unknown) {
    const origin = readerOrigin(advertised, target.origin)
    if (origin === target.publicShareOrigin) return
    forgetAuthorization(target)
    target.publicShareOrigin = origin ?? null
    if (origin === undefined)
      fail(502, "Hub returned an invalid public share origin.", READER_ORIGIN_CHANGED)
    fail(
      409,
      "Hub changed its public reader address. Refresh links before trying again.",
      READER_ORIGIN_CHANGED,
    )
  }

  async function request(target: ShareTarget, route: string, options: HubRequestOptions = {}) {
    const generation = target.generation
    const hub = await verify(target)
    requireCurrentResponse(target, generation)
    const result = await hub
      .request(route, {
        expectedTarget: {
          repository: target.repository,
          branch: target.branch,
        },
        connectionScope: target.connectionScope,
        ...options,
      })
      .catch((caught: unknown) => {
        const error = readHubError(caught)
        if (generation !== target.generation) throw error
        if (
          error.code === "public_sharing_disabled" ||
          error.code === "public_sharing_changed" ||
          error.code === "creator_access_changed" ||
          error.statusCode === 401 ||
          error.statusCode === 404 ||
          (error.statusCode === 403 && error.code !== "fresh_authorization_required")
        ) {
          forgetAuthorization(target)
          if (error.code === "public_sharing_disabled") target.publicSharingEnabled = false
        }
        throw error
      })
    try {
      await verify(target)
      requireCurrentResponse(target, generation)
    } catch (caught) {
      const error = readHubError(caught)
      error.deliveryPhase = "after_dispatch"
      throw error
    }
    return result
  }

  function targetFor(input: Record<string, unknown>) {
    if (!current || input.target !== current.id || !current.base || !current.preferenceIdentity)
      fail(
        409,
        "Sharing context expired. Return to preview and reopen Share prototype.",
        "stale_share_target",
      )
    return current
  }

  function requirePublicSharing(
    target: ShareTarget,
    prototype: { publicSharingEnabled?: unknown } = target,
  ) {
    if (prototype.publicSharingEnabled !== false) return
    target.publicSharingEnabled = false
    forgetAuthorization(target)
    fail(403, "Public sharing is disabled for this Hub.", "public_sharing_disabled")
  }

  return async function shareLinks(action: string, rawInput: unknown = {}) {
    const input = readHubObject(rawInput)
    if (!input || Array.isArray(input)) fail(422, "Invalid sharing request.")
    if (action === "context") {
      if (opening || mutating)
        fail(409, "A sharing request is still in progress. Wait before reopening.")
      opening = true
      try {
        const hub = await hubClient()
        if (!hub) fail(409, "Enter a Hub URL and connect before sharing.")
        const checkout = await hub.checkout()
        if (!checkout.repository || !checkout.branch)
          fail(409, "Open a named prototype branch before sharing.")
        const target: ShareTarget = {
          id: randomUUID(),
          origin: hub.origin,
          repository: checkout.repository,
          branch: checkout.branch,
          connectionScope: {},
          links: new Map(),
          generation: 0,
          publicShareOrigin: null,
          expirations: new Set(),
          buildNumbers: new Set(),
        }
        current = target
        const prototype = await request(
          target,
          `/api/canvas/prototype?branch=${encodeURIComponent(target.branch)}`,
        )
        if (
          !positive(prototype.id) ||
          !positive(prototype.repositoryId) ||
          prototype.branch !== target.branch ||
          (prototype.canManageShareLinks !== undefined &&
            typeof prototype.canManageShareLinks !== "boolean")
        )
          fail(
            409,
            "This Hub cannot verify sharing support. Update Hub and reopen Share prototype.",
          )
        target.prototypeId = prototype.id
        target.base = `/api/canvas/repositories/${prototype.repositoryId}/prototypes/${prototype.id}/share_links`
        target.canManage = prototype.canManageShareLinks === true
        target.publicSharingEnabled = prototype.publicSharingEnabled
        const origin = readerOrigin(prototype.publicShareOrigin, target.origin)
        if (origin === undefined) fail(502, "Hub returned an invalid public share origin.")
        target.publicShareOrigin = origin
        sharePasswordRequirement(prototype.shareLinkPasswordRequirement)
        if (
          prototype.shareLinkExpirationOptions !== undefined &&
          (!Array.isArray(prototype.shareLinkExpirationOptions) ||
            !prototype.shareLinkExpirationOptions.length ||
            !prototype.shareLinkExpirationOptions.every(
              (value: unknown) => typeof value === "string" && EXPIRATIONS.has(value),
            ) ||
            new Set(prototype.shareLinkExpirationOptions).size !==
              prototype.shareLinkExpirationOptions.length)
        )
          fail(502, "Hub returned an invalid share-link expiration policy.")
        target.expirations = new Set(
          Array.isArray(prototype.shareLinkExpirationOptions)
            ? prototype.shareLinkExpirationOptions
            : EXPIRATIONS,
        )
        const buildNumber = prototype.published && readHubObject(prototype.build)?.number
        if (positive(buildNumber)) target.buildNumbers.add(buildNumber)
        target.preferenceIdentity = JSON.stringify([
          target.origin,
          prototype.repositoryId,
          prototype.id,
        ])
        let controlSettingsIncluded = false
        let controlSettingsError = ""
        try {
          controlSettingsIncluded = await preferences.read(target.preferenceIdentity)
        } catch {
          controlSettingsError =
            "The share preference could not be read. Control settings are off by default."
        }
        let fullScreenPreview = true
        let fullScreenPreviewError = ""
        try {
          fullScreenPreview = await preferences.readFullScreenPreview()
        } catch {
          fullScreenPreviewError =
            "The full-screen preview setting could not be read. Full screen is on by default."
        }
        await verify(target)
        return {
          target: target.id,
          hubOrigin: target.origin,
          repository: target.repository,
          branch: target.branch,
          prototype,
          controlSettingsIncluded,
          controlSettingsError,
          fullScreenPreview,
          fullScreenPreviewError,
        }
      } finally {
        opening = false
      }
    }

    const target = targetFor(input)
    const generation = target.generation
    if (action === "controls-preference") {
      if (typeof input.included !== "boolean") fail(422, "Invalid share preference.")
      if (opening || mutating) fail(409, "A sharing request is still in progress.")
      mutating = true
      try {
        await verify(target)
        requireCurrentResponse(target, generation)
        try {
          if (!target.preferenceIdentity) fail(409, "Sharing context expired.")
          await preferences.write(target.preferenceIdentity, input.included)
        } catch {
          fail(
            500,
            "This preference could not be saved. It will only apply while this page is open.",
          )
        }
        await verify(target)
        requireCurrentResponse(target, generation)
        return { included: input.included }
      } finally {
        mutating = false
      }
    }
    if (action === "preview-preference") {
      if (typeof input.fullScreenPreview !== "boolean")
        fail(422, "Invalid full-screen preview preference.")
      if (opening || mutating) fail(409, "A sharing request is still in progress.")
      mutating = true
      try {
        try {
          await preferences.writeFullScreenPreview(input.fullScreenPreview)
        } catch {
          fail(500, "This setting could not be saved. It will only apply to this link.")
        }
        return { fullScreenPreview: input.fullScreenPreview }
      } finally {
        mutating = false
      }
    }
    requirePublicSharing(target)
    if (!target.canManage) fail(403, "You do not have permission to manage share links.")
    if (action === "authorize") {
      if (!target.authorization || Date.parse(target.authorization.expiresAt) <= Date.now())
        fail(410, "Authorization expired. Submit the action again to request a fresh check.")
      const prototype = await request(
        target,
        `/api/canvas/prototype?branch=${encodeURIComponent(target.branch)}`,
      )
      requireCurrentResponse(target, generation)
      requirePublicSharing(target, prototype)
      const result = await launchBrowser(target.authorization.url)
      if (!result.ok) fail(502, result.error || "Could not open the browser.")
      return { opened: true }
    }
    if (action === "list") {
      if (input.cursor != null && (typeof input.cursor !== "string" || input.cursor.length > 4096))
        fail(422, "Invalid share-link page cursor.")
      const listing = input.cursor ? target.listing : undefined
      if (input.cursor && listing?.cursor !== input.cursor)
        fail(409, "The share-link list changed. Refresh links before continuing.")
      const page = await request(
        target,
        `${target.base}${input.cursor ? `?cursor=${encodeURIComponent(input.cursor)}` : ""}`,
      )
      requireCurrentResponse(target, generation)
      if (listing && target.listing !== listing)
        fail(409, "The share-link list changed. Refresh links before continuing.")
      if (Object.hasOwn(page, "publicShareOrigin"))
        requireCurrentReaderOrigin(target, page.publicShareOrigin)
      if (
        !Array.isArray(page.shareLinks) ||
        page.shareLinks.length > 25 ||
        typeof page.hasMore !== "boolean" ||
        (page.hasMore
          ? typeof page.nextCursor !== "string" || !page.nextCursor || page.nextCursor.length > 4096
          : page.nextCursor !== null)
      )
        fail(502, "Hub returned an invalid share-link list.")
      const shareLinks = page.shareLinks.map((link) => projectLink(link, target))
      const requirement = sharePasswordRequirement(page.shareLinkPasswordRequirement)
      const { shareableBuilds } = page
      if (shareableBuilds !== undefined) {
        if (
          input.cursor ||
          !Array.isArray(shareableBuilds) ||
          !shareableBuilds.every(positive) ||
          shareableBuilds.some(
            (number, index) => index > 0 && number >= (shareableBuilds[index - 1] ?? 0),
          )
        )
          fail(502, "Hub returned an invalid list of shareable Builds.")
        target.buildNumbers = new Set(shareableBuilds)
      }
      const ids = listing?.ids ?? new Set<string>()
      for (const link of shareLinks) {
        target.links.set(link.id, link)
        ids.add(link.id)
      }
      // Only a completed list proves that a previously retrieved link is no longer listed.
      if (typeof page.nextCursor === "string") {
        target.listing = { cursor: page.nextCursor, ids }
      } else {
        for (const id of target.links.keys()) {
          if (!ids.has(id)) target.links.delete(id)
        }
        target.listing = undefined
        target.uncertain = false
      }
      return {
        shareLinks,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        ...(shareableBuilds === undefined ? {} : { shareableBuilds }),
        ...(requirement === undefined ? {} : { shareLinkPasswordRequirement: requirement }),
      }
    }
    if (action === "open") {
      const link = shareId(input.id) ? target.links.get(input.id) : undefined
      if (!link) fail(404, "Refresh the share-link list before opening this link.")
      if (!link.url || link.status !== "active" || Date.parse(link.expiresAt) <= Date.now())
        fail(409, "This public share link is not available to open.")
      const prototype = await request(
        target,
        `/api/canvas/prototype?branch=${encodeURIComponent(target.branch)}`,
      )
      requireCurrentResponse(target, generation)
      requirePublicSharing(target, prototype)
      if (prototype.id !== target.prototypeId || prototype.canManageShareLinks !== true) {
        forgetAuthorization(target)
        fail(403, "Sharing permission changed. Return to preview and reopen Share prototype.")
      }
      requireCurrentReaderOrigin(target, prototype.publicShareOrigin)
      const latest = target.links.get(link.id)
      if (
        !latest ||
        latest.url !== link.url ||
        latest.status !== "active" ||
        latest.expiresAt !== link.expiresAt ||
        Date.parse(latest.expiresAt) <= Date.now()
      )
        fail(409, "The share link changed. Refresh links before opening it.")
      const destination = new URL(link.url)
      if (
        destination.origin !== target.origin &&
        !latest.hasPassword &&
        sharePasswordRequirement(prototype.shareLinkPasswordRequirement) === "required"
      ) {
        forgetAuthorization(target)
        fail(
          409,
          "This link needs a password before it can open. Add one in Hub.",
          "share_link_password_required",
        )
      }
      if (input.controlsQuery !== undefined) {
        if (destination.origin !== target.origin)
          fail(422, "Public export links do not include control settings.")
        if (
          typeof input.controlsQuery !== "string" ||
          Buffer.byteLength(input.controlsQuery) > 8192
        )
          fail(422, "Control settings exceed the share URL limit.")
        const controls = new URLSearchParams(input.controlsQuery)
        const seen = new Set<string>()
        for (const [key, value] of controls) {
          if (
            !/^rc\.[a-zA-Z][a-zA-Z0-9_-]{0,63}\.[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key) ||
            seen.has(key)
          )
            fail(422, "Invalid control settings parameters.")
          seen.add(key)
          destination.searchParams.set(key, value)
        }
        if (Buffer.byteLength(destination.search.slice(1)) > 8192)
          fail(422, "Control settings exceed the share URL limit.")
      }
      const result = await launchBrowser(destination.href)
      if (!result.ok) fail(502, result.error || "Could not open the browser.")
      return { opened: true }
    }
    if (!["create", "delete"].includes(action)) fail(405, "Sharing action not supported.")
    if (mutating) fail(409, "A sharing request is already in progress.")
    if (target.uncertain)
      fail(409, "Refresh active links before another sharing request.", "share_delivery_unknown")
    const toRevoke =
      action === "delete" && shareId(input.id) ? target.links.get(input.id) : undefined
    let label: string | undefined
    if (action === "create") {
      if (
        !positive(input.buildNumber) ||
        !target.buildNumbers.has(input.buildNumber) ||
        typeof input.label !== "string" ||
        !input.label.trim() ||
        Buffer.byteLength(input.label.trim()) > 100 ||
        !target.expirations.has(input.expiration)
      )
        fail(422, "Choose the displayed published Build, a label up to 100 bytes, and an expiry.")
      if (input.password !== undefined && typeof input.password !== "string")
        fail(422, "Enter a valid share-link password.")
      label = input.label.trim()
    } else {
      if (!toRevoke) fail(404, "Refresh the share-link list before deleting this link.")
      if (!toRevoke.viewerCanRevoke || toRevoke.status === "revoking")
        fail(403, "Hub does not allow you to delete this link.")
    }
    mutating = true
    let confirmedResponse = false
    try {
      if (!target.base) fail(409, "Sharing context expired.")
      const result = await request(
        target,
        toRevoke ? `${target.base}/${toRevoke.id}` : target.base,
        {
          method: action === "create" ? "POST" : "DELETE",
          interactive: true,
          ...(action === "create"
            ? {
                body: {
                  share_link: {
                    build_number: input.buildNumber,
                    label,
                    expiration: input.expiration,
                    ...(input.password ? { password: input.password } : {}),
                  },
                },
              }
            : {}),
        },
      )
      confirmedResponse = true
      requireCurrentResponse(target, generation)
      target.authorization = null
      if (toRevoke) {
        if (result.status !== "revoked" && result.status !== "revoking")
          fail(502, "Hub did not confirm the share-link revocation.")
        // A list started before revocation must not restore the old active URL.
        target.generation += 1
        target.listing = undefined
        if (result.status === "revoked") target.links.delete(toRevoke.id)
        else
          target.links.set(toRevoke.id, { ...toRevoke, status: "revoking", viewerCanRevoke: false })
        return { status: result.status }
      }
      if (Object.hasOwn(result, "publicShareOrigin"))
        requireCurrentReaderOrigin(target, result.publicShareOrigin)
      const link = projectLink(result, target)
      if (link.buildNumber !== input.buildNumber)
        fail(502, "Hub did not confirm the displayed Build.")
      target.generation += 1
      target.listing = undefined
      target.links.set(link.id, link)
      return link
    } catch (caught) {
      const error = readHubError(caught)
      if (confirmedResponse && error.code === READER_ORIGIN_CHANGED) {
        target.uncertain = true
        fail(
          error.statusCode === 409 ? 409 : 502,
          `${error.message} The sharing request may have completed.`,
          READER_ORIGIN_CHANGED,
        )
      }
      const authorization = readHubObject(readHubObject(error)?.authorization)
      if (error.code === "fresh_authorization_required" && authorization) {
        requireCurrentResponse(target, generation)
        if (typeof authorization.url !== "string" || typeof authorization.expiresAt !== "string")
          fail(502, "Hub returned invalid sharing authorization.")
        target.authorization = {
          url: authorization.url,
          expiresAt: authorization.expiresAt,
        }
      }
      if (
        (confirmedResponse || error.deliveryPhase === "after_dispatch") &&
        (error.code === "stale_share_target" ||
          error.code === "stale_comment_target" ||
          !(
            typeof error.statusCode === "number" &&
            [400, 401, 403, 404, 409, 413, 422, 429].includes(error.statusCode)
          ))
      ) {
        target.uncertain = true
        fail(
          502,
          "The sharing request may have completed. Refresh active links before trying again.",
          "share_delivery_unknown",
        )
      }
      if (!error.statusCode && error.deliveryPhase === "before_dispatch")
        fail(503, "The sharing request could not be sent. Refresh and try again.")
      if (!error.statusCode) {
        target.uncertain = true
        fail(
          502,
          "The sharing request may have completed. Refresh active links before trying again.",
          "share_delivery_unknown",
        )
      }
      throw error
    } finally {
      mutating = false
    }
  }
}
