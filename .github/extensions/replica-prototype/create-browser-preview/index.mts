import { randomBytes } from "node:crypto"

import {
  BROWSER_LAUNCH_LIFETIME_MS,
  MAX_BROWSER_PREVIEW_URL_LENGTH,
  MAX_PENDING_BROWSER_LAUNCHES,
} from "./constants.mjs"

type Preview = {
  normalizedUrl: string
  previewUrl: string
  explicitName?: string
}

export function createBrowserPreview(currentPreview: () => Preview | undefined) {
  let document = capability()
  let closed = false
  const pending = new Map<string, { destination: string; expiresAt: number }>()

  return {
    prepare(input: { url?: unknown; name?: unknown }) {
      const current = closed ? undefined : currentPreview()
      if (!current) throw error(409, "Connect a prototype before opening its address.")
      const target = targetUrl(input.url, current.normalizedUrl)
      const name = title(input.name, current.explicitName)
      const now = Date.now()
      for (const [id, launch] of pending) if (launch.expiresAt <= now) pending.delete(id)
      if (pending.size >= MAX_PENDING_BROWSER_LAUNCHES)
        throw error(429, "Too many browser previews are opening. Try again shortly.")

      const id = capability()
      const query = new URLSearchParams({ document, url: target.href, name })
      pending.set(id, {
        destination: `/browser?${query.toString()}`,
        expiresAt: now + BROWSER_LAUNCH_LIFETIME_MS,
      })
      return { path: `/browser?launch=${id}`, cancel: () => pending.delete(id) }
    },
    read(search: URLSearchParams) {
      const current = closed ? undefined : currentPreview()
      if (!current) throw error(403, "Invalid browser preview token.")
      const proxy = new URL(current.previewUrl)
      if (search.has("launch")) {
        const [id, ...duplicates] = search.getAll("launch")
        const launch = id && duplicates.length === 0 && search.size === 1 ? pending.get(id) : null
        if (id && launch) pending.delete(id)
        if (!launch || launch.expiresAt <= Date.now())
          throw error(403, "This browser preview link has expired. Open it again from the canvas.")
        return {
          kind: "handoff" as const,
          destination: launch.destination,
          frameOrigin: proxy.origin,
        }
      }

      const documents = search.getAll("document")
      if (documents.length !== 1 || documents[0] !== document)
        throw error(403, "Invalid browser preview token.")
      if (search.getAll("url").length !== 1) throw error(422, "Enter a valid prototype URL.")
      if (search.getAll("name").length > 1) throw error(422, "Enter a valid prototype name.")
      const target = targetUrl(search.get("url"), current.normalizedUrl)
      const name = title(search.get("name"), current.explicitName)
      const source = new URL(target.href)
      source.protocol = proxy.protocol
      source.host = proxy.host
      return {
        kind: "preview" as const,
        frameOrigin: proxy.origin,
        config: { prototypeUrl: target.href, previewUrl: source.href, name },
      }
    },
    revoke() {
      pending.clear()
      document = capability()
    },
    close() {
      pending.clear()
      closed = true
    },
  }
}

function capability() {
  return randomBytes(32).toString("base64url")
}

function targetUrl(value: unknown, prototypeUrl: string) {
  if (typeof value !== "string") throw error(422, "Enter a valid prototype URL.")
  if (value.length > MAX_BROWSER_PREVIEW_URL_LENGTH)
    throw error(422, "The prototype address is too long to open in the browser.")
  if (value.trim() !== value || /[\\\p{Cc}]/u.test(value))
    throw error(422, "Enter a valid prototype URL.")
  const target = URL.parse(value)
  if (!target) throw error(422, "Enter a valid prototype URL.")
  if (target.href.length > MAX_BROWSER_PREVIEW_URL_LENGTH)
    throw error(422, "The prototype address is too long to open in the browser.")
  if (
    !["http:", "https:"].includes(target.protocol) ||
    target.origin !== new URL(prototypeUrl).origin ||
    target.username ||
    target.password
  )
    throw error(422, "The address must stay on this prototype's origin.")
  return target
}

function title(value: unknown, explicitName?: string) {
  if (value != null && !validName(value)) throw error(422, "Enter a valid prototype name.")
  return value?.trim() || (validName(explicitName) && explicitName.trim()) || "Replica prototype"
}

function validName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !/[\p{Cc}\uD800-\uDFFF]/u.test(value) &&
    Array.from(value).length <= 255
  )
}

function error(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode })
}
