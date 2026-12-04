import { extname } from "node:path"
import express, { type Request, type Response } from "express"
import { z } from "zod"

import { createPublicShareByteAllowance } from "../../domains/public-share-export/create-public-share-byte-allowance/index.ts"
import { createPublicShareProof } from "../../domains/public-share-export/create-public-share-proof/index.ts"
import { readPublicShareProof } from "../../domains/public-share-export/read-public-share-proof/index.ts"
import { createPublicShareStateReader } from "../../domains/public-share-export/create-public-share-state-reader/index.ts"
import { publicShareStorageKey } from "../../domains/public-share-export/public-share-storage-key/index.ts"
import { resolvePublicShareFile } from "../../domains/public-share-export/resolve-public-share-file/index.ts"
import {
  maximumPublicShareCookieLifetime,
  publicShareCookiePrefix,
  publicShareIdPattern,
  type PublicShareObjectReader,
  type PublicShareState,
} from "../../domains/public-share-export/types.ts"
import { verifyPublicSharePassword } from "../../domains/public-share-export/verify-public-share-password/index.ts"
import { sendPublicSharePage } from "../../integrations/express/send-public-share-page/index.ts"
import { matchesIfNoneMatch } from "../../utils/matches-if-none-match/index.ts"
import { privatePreviewAddress } from "../../utils/private-preview-address/index.ts"

type ActiveShare = Extract<PublicShareState, { status: "active" }>

const maximumBufferedFileBytes = 100 * 1024 * 1024
// Separate from files so a large file read cannot block the policy checks it depends on.
// Room for two of the largest manifests loading at once.
const maximumBufferedMetadataBytes = 40 * 1024 * 1024
const maximumShareCookies = 8
// A temporary cooldown per visitor and link; it never locks or turns off the link.
const maximumPasswordFailures = 5
const passwordFailureWindow = 10 * 60 * 1000
const maximumConcurrentPasswordChecks = 4
const fileReadTimeout = 15_000
const passwordForm = z.strictObject({ password: z.string().max(256) })
const contentPolicy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ")
const contentTypes: Record<string, string> = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".otf": "font/otf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
}

interface PublicShareReaderOptions {
  /** Exact HTTPS origins that serve shares: the generated hostname and an optional custom one. */
  origins: readonly string[]
  trustedProxyHops: number
  readObject: PublicShareObjectReader
  policyCacheMilliseconds?: number
  /** A download that makes no progress for this long is dropped, releasing its allowance. */
  responseIdleMilliseconds?: number
  now?: () => number
  /** Receives one privacy-safe access record per request. */
  log?: (entry: PublicShareAccessLog) => void
}

/** Why the reader refused a request; never includes share, run or repository identifiers. */
type DenialReason =
  | "host"
  | "service-worker"
  | "invalid-request"
  | "no-share-cookie"
  | "no-active-share"
  | "inactive"
  | "not-in-manifest"
  | "file-missing"
  | "password-required"
  | "password-not-set"
  | "password-incorrect"
  | "throttled"
  | "busy"
  | "storage-unavailable"

export interface PublicShareAccessLog {
  method: string
  status: number
  path: "/s" | "mount" | "health" | "other"
  durationMs: number
  reason?: DenialReason
}

function pathClass(path: string): PublicShareAccessLog["path"] {
  if (path === "/health") return "health"
  if (path.startsWith("/s/")) return "/s"
  if (path.startsWith("/previews/github/")) return "mount"
  return "other"
}

function deny(response: Response, reason: DenialReason) {
  response.locals.denial = reason
  return response
}

// A path under a valid private prototype mount, decided from the path alone.
function isMountPath(path: string) {
  const [, repositoryId = "", runId = ""] =
    /^\/previews\/github\/([^/]+)\/([^/]+)\//.exec(path) ?? []
  return privatePreviewAddress(repositoryId, runId) !== null
}

function isDocument(request: Request) {
  const destination = request.get("sec-fetch-dest")
  if (destination !== undefined) return destination === "document"
  return (request.get("accept") ?? "").includes("text/html")
}

// The browser sends every share cookie whose path covers the request. Browsers list older cookies
// first, so checking the newest few keeps a just-opened link usable beside revoked ones.
function readShareCookies(request: Request) {
  const found: { shareId: string; proof: string }[] = []
  const pairs = request.headers.cookie?.split(";") ?? []
  for (const pair of pairs.reverse()) {
    const separator = pair.indexOf("=")
    const name = separator < 0 ? "" : pair.slice(0, separator).trim()
    if (!name.startsWith(publicShareCookiePrefix)) continue
    const shareId = name.slice(publicShareCookiePrefix.length)
    const proof = pair.slice(separator + 1).trim()
    if (!publicShareIdPattern.test(shareId) || proof.length > 128) continue
    found.push({ shareId, proof })
    if (found.length >= maximumShareCookies) break
  }
  return found
}

function temporarilyUnavailable(response: Response) {
  return deny(response, "storage-unavailable")
    .status(503)
    .type("text")
    .send("This shared prototype is temporarily unavailable.")
}

/** Serves exported shares read-only. It reads only export storage and never contacts Hub. */
export function createPublicShareReader({
  origins,
  trustedProxyHops,
  readObject,
  policyCacheMilliseconds,
  responseIdleMilliseconds = 30_000,
  now = Date.now,
  log,
}: PublicShareReaderOptions) {
  const app = express()
  const hosts = new Set(origins.map((origin) => new URL(origin).host))
  const reserve = createPublicShareByteAllowance(maximumBufferedFileBytes)
  const readShare = createPublicShareStateReader({
    readObject,
    policyCacheMilliseconds,
    reserve: createPublicShareByteAllowance(maximumBufferedMetadataBytes),
    now,
  })
  const passwordFailures = new Map<string, { count: number; resetAt: number }>()
  let passwordChecks = 0

  function notFound(request: Request, response: Response, reason: DenialReason) {
    deny(response, reason)
    if (isDocument(request)) return sendPublicSharePage(response, 404, { kind: "unavailable" })
    return response.sendStatus(404)
  }

  // Returns when the browser's proof for this share was issued, if it has a current one.
  function readProof(request: Request, { manifest, policy }: ActiveShare) {
    for (const { shareId, proof } of readShareCookies(request)) {
      if (shareId !== manifest.shareId) continue
      const valid = readPublicShareProof(proof, manifest, policy, now())
      if (valid) return valid
    }
    return null
  }

  // A share without a password opens only while Hub allows that. Otherwise it stays closed until
  // its owner adds a password, and the page never reveals its prototype.
  function passwordNotSet(response: Response) {
    return sendPublicSharePage(deny(response, "password-not-set"), 403, {
      kind: "password-not-set",
    })
  }

  // Sets the share cookie for its mount and for its entry link, then opens the start page. A
  // reopened link keeps its original issue time, so revisiting it does not extend access.
  function openShare(response: Response, { manifest, policy }: ActiveShare, issuedAt = now()) {
    const name = `${publicShareCookiePrefix}${manifest.shareId}`
    const proof = createPublicShareProof(manifest, policy, issuedAt)
    const maxAge = Math.min(
      Date.parse(policy.expiresAt) - now(),
      issuedAt + maximumPublicShareCookieLifetime - now(),
    )
    for (const path of [manifest.mount, `/s/${manifest.shareId}`]) {
      const options = { httpOnly: true, secure: true, sameSite: "lax", path } as const
      // Browsers keep a replaced cookie's original age; deleting it first makes this the newest.
      response.clearCookie(name, options)
      response.cookie(name, proof, { ...options, maxAge })
    }
    return response
      .status(303)
      .location(`${manifest.mount}${manifest.entry.slice(1)}`)
      .end()
  }

  app.disable("x-powered-by")
  app.disable("etag")
  app.set("trust proxy", trustedProxyHops)
  if (log) {
    app.use((request, response, next) => {
      const started = performance.now()
      response.once("close", () => {
        const denial = response.locals.denial as DenialReason | undefined
        log({
          method: request.method,
          status: response.statusCode,
          path: pathClass(request.path),
          durationMs: Math.round(performance.now() - started),
          ...(denial ? { reason: denial } : {}),
        })
      })
      next()
    })
  }
  app.use((request, response, next) => {
    response.setHeader("Cache-Control", "no-store")
    response.setHeader("Referrer-Policy", "no-referrer")
    response.setHeader("X-Content-Type-Options", "nosniff")
    response.setHeader("X-Frame-Options", "DENY")
    response.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive")
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin")
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin")
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.setHeader("Content-Security-Policy", contentPolicy)
    if (!request.secure || !hosts.has(request.get("host") ?? "")) {
      return deny(response, "host").sendStatus(404)
    }
    if (request.get("service-worker") || request.get("sec-fetch-dest") === "serviceworker") {
      return deny(response, "service-worker").sendStatus(404)
    }
    next()
  })

  app.get("/health", (_request, response) => response.sendStatus(204))

  // Share cookies cover only the slash-terminated mount, and routers that use a basename can show
  // the mount without its slash. Add the slash from the path alone, before reading any share.
  app.get("/previews/github/:repositoryId/:runId", (request, response, next) => {
    const address = privatePreviewAddress(request.params.repositoryId, request.params.runId)
    if (!address || request.path !== address.mount.slice(0, -1)) return next()
    const separator = request.originalUrl.indexOf("?")
    const query = separator < 0 ? "" : request.originalUrl.slice(separator)
    return response.status(302).location(`${address.mount}${query}`).end()
  })

  app.get("/s/:shareId", async (request, response) => {
    const { shareId } = request.params
    if (!publicShareIdPattern.test(shareId)) return notFound(request, response, "invalid-request")
    const state = await readShare(shareId)
    if (state.status === "unavailable") return temporarilyUnavailable(response)
    if (state.status === "inactive") {
      return sendPublicSharePage(deny(response, "inactive"), 404, { kind: "unavailable" })
    }
    const { password, passwordOptional } = state.policy
    if (!password && !passwordOptional) return passwordNotSet(response)
    const proof = password ? readProof(request, state) : null
    if (password && !proof) {
      return sendPublicSharePage(deny(response, "password-required"), 200, {
        kind: "password",
        action: `/s/${shareId}`,
      })
    }
    return openShare(response, state, proof?.issuedAt)
  })

  app.post(
    "/s/:shareId",
    (request, response, next) => {
      if (
        // The form must come from the same allowed host that received it.
        request.get("origin") !== `https://${request.get("host")}` ||
        !request.is("application/x-www-form-urlencoded") ||
        !publicShareIdPattern.test(request.params.shareId)
      )
        return deny(response, "invalid-request").sendStatus(404)
      next()
    },
    express.urlencoded({ extended: false, limit: "1kb", parameterLimit: 1, inflate: false }),
    async (request, response) => {
      const { shareId } = request.params
      const action = `/s/${shareId}`
      const form = passwordForm.safeParse(request.body)
      if (!form.success) return deny(response, "invalid-request").sendStatus(400)
      const state = await readShare(shareId)
      if (state.status === "unavailable") return temporarilyUnavailable(response)
      if (state.status === "inactive") {
        return sendPublicSharePage(deny(response, "inactive"), 404, { kind: "unavailable" })
      }
      const password = state.policy.password
      if (!password) {
        return state.policy.passwordOptional ? openShare(response, state) : passwordNotSet(response)
      }
      // Attempts count per caller, so one caller's guesses cannot lock out other viewers. Each
      // attempt is counted before its check, so concurrent guesses cannot exceed the limit.
      // Each replica keeps its own count.
      const caller = `${request.ip ?? ""} ${shareId}`
      let attempts = passwordFailures.get(caller)
      if (attempts && attempts.resetAt <= now()) {
        passwordFailures.delete(caller)
        attempts = undefined
      }
      if (attempts && attempts.count >= maximumPasswordFailures) {
        return sendPublicSharePage(deny(response, "throttled"), 429, {
          kind: "password",
          action,
          error: "throttled",
        })
      }
      if (passwordChecks >= maximumConcurrentPasswordChecks) {
        return sendPublicSharePage(deny(response, "busy"), 429, {
          kind: "password",
          action,
          error: "busy",
        })
      }
      if (!attempts) {
        if (passwordFailures.size >= 10_000) {
          passwordFailures.delete(passwordFailures.keys().next().value!)
        }
        attempts = { count: 0, resetAt: now() + passwordFailureWindow }
        passwordFailures.set(caller, attempts)
      }
      attempts.count += 1
      passwordChecks += 1
      let correct: boolean
      try {
        correct = await verifyPublicSharePassword(form.data.password, password)
      } catch {
        attempts.count -= 1
        return temporarilyUnavailable(response)
      } finally {
        passwordChecks -= 1
      }
      if (!correct) {
        return sendPublicSharePage(deny(response, "password-incorrect"), 401, {
          kind: "password",
          action,
          error: "incorrect",
        })
      }
      if (passwordFailures.get(caller) === attempts) passwordFailures.delete(caller)
      // The link can be revoked, expire or change password while the hash is checked.
      const current = await readShare(shareId)
      if (current.status === "unavailable") return temporarilyUnavailable(response)
      if (current.status === "inactive" || current.policy.password?.hash !== password.hash) {
        return sendPublicSharePage(deny(response, "inactive"), 404, { kind: "unavailable" })
      }
      return openShare(response, current)
    },
  )

  app.get("/{*path}", async (request, response) => {
    // Track disconnects from the start, so one during the metadata reads below is not missed.
    const disconnected = new AbortController()
    let release: (() => void) | null = null
    let reading = false
    response.once("close", () => {
      disconnected.abort()
      if (!reading) release?.()
    })
    const document = isDocument(request)
    const cookies = readShareCookies(request)
    // A copied mount address opened in a browser that never opened its link. Decided from the
    // path and the absence of any share cookie, so it reveals nothing about which shares exist.
    if (cookies.length === 0 && document && isMountPath(request.path)) {
      return sendPublicSharePage(deny(response, "no-share-cookie"), 404, {
        kind: "share-link-only",
        linkPrefix: `https://${request.get("host")}/s/`,
      })
    }
    let unavailable = false
    let share: { shareId: string; proof: string; state: ActiveShare } | null = null
    for (const { shareId, proof } of cookies) {
      const state = await readShare(shareId)
      if (state.status === "unavailable") unavailable = true
      if (
        state.status === "active" &&
        request.path.startsWith(state.manifest.mount) &&
        readPublicShareProof(proof, state.manifest, state.policy, now())
      ) {
        share = { shareId, proof, state }
        break
      }
    }
    if (!share) {
      if (unavailable) return temporarilyUnavailable(response)
      return notFound(request, response, cookies.length ? "no-active-share" : "no-share-cookie")
    }

    const { shareId, proof, state } = share
    let relative: string
    try {
      relative = decodeURIComponent(request.path.slice(state.manifest.mount.length))
    } catch {
      return notFound(request, response, "invalid-request")
    }
    const file = resolvePublicShareFile(state.manifest, relative, document)
    const key = file && publicShareStorageKey(shareId, { kind: "file", sha256: file.sha256 })
    if (!file || !key) return notFound(request, response, "not-in-manifest")
    // A directory requested without a literal trailing slash would resolve its relative URLs one
    // level up. Build the redirect from the path alone, never from an absolute-form request target.
    const directoryIndex =
      relative !== "" &&
      file.path === (relative.endsWith("/") ? `${relative}index.html` : `${relative}/index.html`)
    if (directoryIndex && !request.path.endsWith("/")) {
      const query = request.originalUrl.includes("?")
        ? request.originalUrl.slice(request.originalUrl.indexOf("?"))
        : ""
      return response
        .status(302)
        .location(`${request.path.replace(/%2f$/i, "")}/${query}`)
        .end()
    }

    const entityTag = `"${file.sha256}"`
    const contentType = contentTypes[extname(file.path).toLowerCase()] ?? "application/octet-stream"
    const size = file.size
    // Browsers revalidate every file, so each reuse still passes the policy checks above.
    function sendFileHeaders(status: number) {
      response.setHeader("Cache-Control", "private, no-cache")
      response.setHeader("ETag", entityTag)
      response.type(contentType)
      if (status === 200) response.setHeader("Content-Length", size)
      return response.status(status)
    }
    if (matchesIfNoneMatch(request.get("if-none-match"), entityTag)) {
      return sendFileHeaders(304).end()
    }
    if (request.method === "HEAD") return sendFileHeaders(200).end()

    if (disconnected.signal.aborted) return
    // Keep the reservation until both the read and the response end, so disconnecting cannot
    // admit new reads while this one still holds its buffer.
    release = reserve(file.size)
    if (!release) return temporarilyUnavailable(response)
    response.setTimeout(responseIdleMilliseconds, () => response.destroy())
    reading = true
    try {
      const stored = await readObject(
        key,
        file.size,
        AbortSignal.any([AbortSignal.timeout(fileReadTimeout), disconnected.signal]),
      )
      if (disconnected.signal.aborted) return
      if (stored.status === "not-found") return notFound(request, response, "file-missing")
      if (stored.status !== "ok" || stored.bytes.byteLength !== file.size) {
        return temporarilyUnavailable(response)
      }
      // Revocation, expiry or a password change during a slow read stops this response too.
      const current = await readShare(shareId)
      if (current.status === "unavailable") return temporarilyUnavailable(response)
      if (
        current.status !== "active" ||
        !readPublicShareProof(proof, current.manifest, current.policy, now())
      )
        return notFound(request, response, "inactive")
      return sendFileHeaders(200).end(stored.bytes)
    } catch {
      return temporarilyUnavailable(response)
    } finally {
      reading = false
      if (disconnected.signal.aborted) release()
    }
  })

  app.use((request, response) => notFound(request, response, "invalid-request"))
  app.use((error: unknown, _request: Request, response: Response, next: express.NextFunction) => {
    if (response.headersSent) return next(error)
    const status =
      typeof error === "object" && error !== null && "status" in error ? error.status : null
    if (status === 400 || status === 413 || status === 415) {
      return deny(response, "invalid-request").sendStatus(status)
    }
    return temporarilyUnavailable(response)
  })
  return app
}
