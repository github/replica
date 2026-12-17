import { createHash, randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { hashPublicSharePassword } from "../../domains/public-share-export/hash-public-share-password"
import type {
  PublicShareObjectReader,
  PublicSharePassword,
} from "../../domains/public-share-export/types"
import type { verifyPublicSharePassword } from "../../domains/public-share-export/verify-public-share-password"
import { createPublicShareFileObjectReader } from "../../integrations/filesystem/create-public-share-object-reader"
import { createPublicShareReader, type PublicShareAccessLog } from "."

const passwordCheck = vi.hoisted(() => ({ after: null as (() => Promise<void>) | null }))
vi.mock(
  "../../domains/public-share-export/verify-public-share-password",
  async (importOriginal) => {
    const actual = await importOriginal<{
      verifyPublicSharePassword: typeof verifyPublicSharePassword
    }>()
    return {
      verifyPublicSharePassword: async (
        ...input: Parameters<typeof actual.verifyPublicSharePassword>
      ) => {
        const correct = await actual.verifyPublicSharePassword(...input)
        await passwordCheck.after?.()
        return correct
      },
    }
  },
)

const origin = "https://reader.example.azurecontainerapps.io"
const customOrigin = "https://share.example.net"
const mount = "/previews/github/901/1201/"
const storageParent = fileURLToPath(new URL("../../../.local/test-public-shares/", import.meta.url))
const hour = 60 * 60 * 1000
// Every public share needs a password, so shares use this one unless a test sets another.
const sharePassword = "shared review password"
let sharePasswordHash: Promise<PublicSharePassword> | undefined

type WritePolicy = Awaited<
  ReturnType<Awaited<ReturnType<typeof startReader>>["writeShare"]>
>["writePolicy"]

function digest(value: Buffer) {
  return createHash("sha256").update(value).digest("hex")
}

function cookiePair(header: string) {
  return header.split(";")[0]!
}

// Opening sends a clearing cookie before each new one; this returns the first new one.
function openedCookie(headers: IncomingHttpHeaders) {
  return cookiePair(headers["set-cookie"]!.find((header) => /;\s*Max-Age=/i.test(header))!)
}

function documentHeaders(cookie: string) {
  return { cookie, "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" }
}

function assetHeaders(cookie: string) {
  return { cookie, "sec-fetch-dest": "script", "sec-fetch-mode": "no-cors" }
}

function passwordHeaders(headers: Record<string, string> = {}) {
  return { origin, "content-type": "application/x-www-form-urlencoded", ...headers }
}

async function startReader(
  options: {
    policyCacheMilliseconds?: number
    responseIdleMilliseconds?: number
    now?: () => number
    wrapRead?: (read: PublicShareObjectReader) => PublicShareObjectReader
    log?: (entry: PublicShareAccessLog) => void
  } = {},
) {
  await mkdir(storageParent, { recursive: true })
  const directory = await mkdtemp(join(storageParent, "reader-"))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const fileReader = createPublicShareFileObjectReader(directory)
  const readObject = vi.fn(options.wrapRead ? options.wrapRead(fileReader) : fileReader)
  const app = createPublicShareReader({
    origins: [origin, customOrigin],
    trustedProxyHops: 1,
    readObject,
    policyCacheMilliseconds: options.policyCacheMilliseconds,
    responseIdleMilliseconds: options.responseIdleMilliseconds,
    now: options.now,
    log: options.log,
  })
  const server = createServer(app).listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo
  const clock = options.now ?? Date.now

  function request(
    path: string,
    options: {
      method?: string
      headers?: Record<string, string>
      body?: string
      signal?: AbortSignal
    } = {},
  ) {
    return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        const outgoing = httpRequest(
          {
            host: "127.0.0.1",
            port,
            path,
            method: options.method,
            signal: options.signal,
            headers: {
              host: new URL(origin).host,
              "x-forwarded-proto": "https",
              ...options.headers,
            },
          },
          (response) => {
            const chunks: Buffer[] = []
            response.on("data", (chunk: Buffer) => chunks.push(chunk))
            response.on("error", reject)
            response.on("end", () =>
              resolve({
                status: response.statusCode!,
                headers: response.headers,
                body: Buffer.concat(chunks),
              }),
            )
          },
        )
        outgoing.on("error", reject)
        outgoing.end(options.body)
      },
    )
  }

  // Writes an export in the order Hub does: files, then the manifest, then the activating policy.
  async function writeShare(
    files: Record<string, string | Buffer>,
    share: {
      mount?: string
      entry?: string
      password?: PublicSharePassword | null
      expiresAt?: number
      extraManifestFiles?: Record<string, { sha256: string; size: number }>
    } = {},
  ) {
    const shareId = randomUUID()
    const root = join(directory, "shares", shareId)
    await mkdir(join(root, "files"), { recursive: true })
    const manifestFiles: Record<string, { sha256: string; size: number }> = {
      ...share.extraManifestFiles,
    }
    const hashes: Record<string, string> = {}
    for (const [path, content] of Object.entries(files)) {
      const bytes = Buffer.from(content)
      const sha256 = digest(bytes)
      await writeFile(join(root, "files", sha256), bytes)
      manifestFiles[path] = { sha256, size: bytes.byteLength }
      hashes[path] = sha256
    }
    const shareMount = share.mount ?? mount
    await writeFile(
      join(root, "manifest.json"),
      JSON.stringify({
        version: 1,
        shareId,
        mount: shareMount,
        entry: share.entry ?? "/",
        files: manifestFiles,
      }),
    )
    let policy: Record<string, unknown> & { passwordOptional?: true } = {
      version: 1,
      shareId,
      state: "active",
      expiresAt: new Date(share.expiresAt ?? clock() + hour).toISOString(),
      password:
        share.password === undefined
          ? await (sharePasswordHash ??= hashPublicSharePassword(sharePassword))
          : share.password,
    }
    async function writePolicy(changes: Partial<typeof policy>) {
      policy = { ...policy, ...changes }
      await writeFile(join(root, "policy.json"), JSON.stringify(policy))
    }
    await writePolicy({})

    // Opens the link by submitting its password.
    async function open(password = sharePassword) {
      const opened = await request(`/s/${shareId}`, {
        method: "POST",
        headers: passwordHeaders(),
        body: new URLSearchParams({ password }).toString(),
      })
      expect(opened.status).toBe(303)
      return openedCookie(opened.headers)
    }

    return { shareId, mount: shareMount, root, hashes, writePolicy, open }
  }

  return { server, request, writeShare, readObject }
}

describe("createPublicShareReader()", () => {
  it("opens a link with share-only cookies and serves its files with strict headers", async () => {
    const start = Date.parse("2026-11-29T08:00:00.000Z")
    const { request, writeShare } = await startReader({ now: () => start })
    const html = "<!doctype html><title>Shared</title>"
    const script = "console.log('shared')"
    const { shareId } = await writeShare(
      { "index.html": html, "assets/app.js": script },
      { entry: "/welcome%20back/100%25?tab=first#/details", expiresAt: start + hour },
    )

    const opened = await request(`/s/${shareId}`, {
      method: "POST",
      headers: passwordHeaders({ cookie: "hub_session=signed-in" }),
      body: new URLSearchParams({ password: sharePassword }).toString(),
    })
    expect(opened.status).toBe(303)
    expect(opened.headers.location).toBe(`${mount}welcome%20back/100%25?tab=first#/details`)
    // Each path's cookie is cleared, then set, so a reopened cookie becomes the newest.
    const cookies = opened.headers["set-cookie"]!
    expect(cookies).toHaveLength(4)
    for (const [index, path] of [mount, mount, `/s/${shareId}`, `/s/${shareId}`].entries()) {
      const cookie = cookies[index]!
      const cleared = index % 2 === 0
      expect(cookie).toMatch(
        new RegExp(`^__Secure-replica-share-${shareId}=${cleared ? "" : "\\d+\\.[\\w-]+"};`),
      )
      expect(cookie).toMatch(new RegExp(`;\\s*Path=${path}(?:;|$)`, "i"))
      expect(cookie).toMatch(
        cleared ? /;\s*Expires=Thu, 01 Jan 1970 00:00:00 GMT\b/i : /;\s*Max-Age=3600\b/i,
      )
      expect(cookie).toMatch(/;\s*HttpOnly\b/i)
      expect(cookie).toMatch(/;\s*Secure\b/i)
      expect(cookie).toMatch(/;\s*SameSite=Lax\b/i)
      expect(cookie).not.toMatch(/;\s*Domain=/i)
    }
    const cookie = `hub_session=signed-in; ${cookiePair(cookies[1]!)}`

    const page = await request(`${mount}welcome%20back/100%25?tab=first`, {
      headers: documentHeaders(cookie),
    })
    const asset = await request(`${mount}assets/app.js`, { headers: assetHeaders(cookie) })
    expect(page.status).toBe(200)
    expect(page.body.toString()).toBe(html)
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8")
    expect(asset.status).toBe(200)
    expect(asset.body.toString()).toBe(script)
    expect(asset.headers["content-type"]).toBe("text/javascript; charset=utf-8")
    for (const response of [opened, page, asset]) {
      expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'")
      expect(response.headers["content-security-policy"]).toContain("default-src 'none'")
      expect(response.headers["x-robots-tag"]).toContain("noindex")
      expect(response.headers["referrer-policy"]).toBe("no-referrer")
      expect(response.headers["x-content-type-options"]).toBe("nosniff")
    }
    for (const response of [page, asset]) {
      expect(response.headers["set-cookie"]).toBeUndefined()
      expect(response.headers["cache-control"]).toBe("private, no-cache")
    }
    const directives = String(page.headers["content-security-policy"])
      .split(";")
      .map((directive) => directive.trim())
    expect(directives).toContain("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'")
    expect(directives).toContain("connect-src 'self' data: blob:")
    expect(directives).toContain("worker-src blob:")
    expect(opened.headers["content-security-policy"]).not.toContain("script-src")
  })

  it("falls back to index.html only for extensionless document navigations", async () => {
    const { request, writeShare } = await startReader()
    const html = "<!doctype html><title>App shell</title>"
    const { open } = await writeShare({ "index.html": html, "assets/app.js": "app()" })
    const cookie = await open()

    const navigation = await request(`${mount}projects/42`, { headers: documentHeaders(cookie) })
    const acceptNavigation = await request(`${mount}projects/42`, {
      headers: { cookie, accept: "text/html,application/xhtml+xml" },
    })
    const dataFetch = await request(`${mount}projects/42`, {
      headers: { cookie, "sec-fetch-dest": "empty", accept: "text/html" },
    })
    const missingAsset = await request(`${mount}assets/missing.js`, {
      headers: documentHeaders(cookie),
    })

    expect(navigation.status).toBe(200)
    expect(navigation.body.toString()).toBe(html)
    expect(acceptNavigation.status).toBe(200)
    expect(acceptNavigation.body.toString()).toBe(html)
    expect(dataFetch.status).toBe(404)
    expect(missingAsset.status).toBe(404)
    expect(missingAsset.body.toString()).not.toContain("App shell")
  })

  it("serves a directory's index.html at its slash path and redirects its slashless path", async () => {
    const { request, writeShare } = await startReader()
    const docs = "<!doctype html><title>Docs</title>"
    const { open } = await writeShare({ "index.html": "root", "docs/index.html": docs })
    const cookie = await open()

    const withSlash = await request(`${mount}docs/`, { headers: documentHeaders(cookie) })
    const withoutSlash = await request(`${mount}docs?x=1`, { headers: documentHeaders(cookie) })

    expect(withSlash.status).toBe(200)
    expect(withSlash.body.toString()).toBe(docs)
    expect(withoutSlash.status).toBe(302)
    expect(withoutSlash.headers.location).toBe(`${mount}docs/?x=1`)

    // An encoded slash is not a literal one for relative URLs, and an absolute-form request
    // target must not move the redirect to another host.
    for (const [path, location] of [
      [`${mount}docs%2F`, `${mount}docs/`],
      [`http://evil.example${mount}docs?x=1`, `${mount}docs/?x=1`],
    ] as const) {
      const response = await request(path, { headers: documentHeaders(cookie) })
      expect(response.status, path).toBe(302)
      expect(response.headers.location, path).toBe(location)
    }
  })

  it("adds the slash to a slashless mount root before reading any share", async () => {
    const { request, readObject } = await startReader()
    const root = mount.slice(0, -1)

    // Browsers send no share cookie here, because each cookie's path ends with the slash.
    for (const path of [`${root}?tab=1&x=%2F`, `http://evil.example${root}?tab=1&x=%2F`]) {
      const response = await request(path, { headers: { "sec-fetch-dest": "document" } })
      expect(response.status, path).toBe(302)
      expect(response.headers.location, path).toBe(`${mount}?tab=1&x=%2F`)
    }
    expect((await request(root, { method: "HEAD" })).headers.location).toBe(mount)
    expect((await request("/previews/github/0901/1201")).status).toBe(404)
    expect(readObject).not.toHaveBeenCalled()
  })

  it("explains that a copied mount address opens only from its share link", async () => {
    const { request, writeShare } = await startReader({ policyCacheMilliseconds: 0 })
    const { writePolicy, open } = await writeShare({ "index.html": "root", "app.js": "app()" })
    const revokedCookie = await open()
    const page = `${mount}checkout?step=2`

    const copied = await request(page, { headers: { "sec-fetch-dest": "document" } })
    const htmlNavigation = await request(page, { headers: { accept: "text/html" } })
    expect(copied.status).toBe(404)
    expect(htmlNavigation.status).toBe(404)
    for (const response of [copied, htmlNavigation]) {
      const body = response.body.toString()
      expect(body).toContain("This page only opens from its share link.")
      expect(body).toContain(`<code>${origin}/s/</code>`)
      expect(body).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
      expect(body).not.toContain("901")
      expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'")
      expect(response.headers["referrer-policy"]).toBe("no-referrer")
      expect(response.headers["x-robots-tag"]).toContain("noindex")
      expect(response.headers["cache-control"]).toBe("no-store")
    }

    // An unknown mount answers the same way, so the page reveals nothing about shares.
    const unknown = await request("/previews/github/5/6/", {
      headers: { "sec-fetch-dest": "document" },
    })
    expect(unknown.body.toString()).toBe(copied.body.toString())

    // Subresources, other paths and a browser holding an inactive link's cookie keep their responses.
    const asset = await request(`${mount}app.js`, { headers: { "sec-fetch-dest": "script" } })
    expect(asset.status).toBe(404)
    expect(asset.body.byteLength).toBeLessThan(20)
    const other = await request("/elsewhere", { headers: { "sec-fetch-dest": "document" } })
    expect(other.body.toString()).toContain("This shared prototype isn't available")
    await writePolicy({ state: "revoked" })
    const revoked = await request(page, { headers: documentHeaders(revokedCookie) })
    expect(revoked.status).toBe(404)
    expect(revoked.body.toString()).toContain("This shared prototype isn't available")
  })

  it("logs one privacy-safe line per request", async () => {
    const entries: PublicShareAccessLog[] = []
    const { request, writeShare } = await startReader({ log: (entry) => entries.push(entry) })
    const { shareId, open } = await writeShare({ "index.html": "root" })
    const cookie = await open()

    await request(`${mount}?tab=private`, { headers: documentHeaders(cookie) })
    await request(`${mount}missing.js`, { headers: assetHeaders(cookie) })
    await request(mount, {
      headers: { "sec-fetch-dest": "document", "x-forwarded-for": "203.0.113.9" },
    })
    await request("/health")
    await request("/health", { headers: { host: "elsewhere.example" } })
    await new Promise((resolve) => setImmediate(resolve))

    expect(entries.map((entry) => ({ ...entry, durationMs: 0 }))).toEqual([
      { method: "POST", status: 303, path: "/s", durationMs: 0 },
      { method: "GET", status: 200, path: "mount", durationMs: 0 },
      { method: "GET", status: 404, path: "mount", reason: "not-in-manifest", durationMs: 0 },
      { method: "GET", status: 404, path: "mount", reason: "no-share-cookie", durationMs: 0 },
      { method: "GET", status: 204, path: "health", durationMs: 0 },
      { method: "GET", status: 404, path: "health", reason: "host", durationMs: 0 },
    ])
    expect(entries.every(({ durationMs }) => Number.isInteger(durationMs) && durationMs >= 0)).toBe(
      true,
    )
    const logged = JSON.stringify(entries)
    for (const secret of [shareId, "901", "1201", "private", "203.0.113.9", "open"]) {
      expect(logged).not.toContain(secret)
    }
  })

  it("serves only files listed in an opened share's manifest", async () => {
    const { request, writeShare } = await startReader()
    const { shareId, hashes, open } = await writeShare({
      "index.html": "root",
      "assets/app.js": "app()",
    })
    const sha256 = hashes["assets/app.js"]!

    const unopened = await request(`${mount}assets/app.js`, { headers: assetHeaders("") })
    expect(unopened.status).toBe(404)

    const cookie = await open()
    for (const path of [
      `${mount}assets/`,
      `${mount}${sha256}`,
      `${mount}files/${sha256}`,
      `${mount}%2e%2e/%2e%2e/%2e%2e/%2e%2e/shares/${shareId}/manifest.json`,
      `/shares/${shareId}/manifest.json`,
      `/shares/${shareId}/policy.json`,
      `/shares/${shareId}/files/${sha256}`,
    ]) {
      const response = await request(path, { headers: assetHeaders(cookie) })
      expect(response.status, path).toBe(404)
      expect(response.body.toString(), path).not.toContain(shareId)
    }
  })

  it("serves a share with 2,000 long file paths and a large asset", async () => {
    const { request, writeShare } = await startReader()
    const large = Buffer.alloc(8 * 1024 * 1024, "a")
    // Paths near the 2,048-byte limit make the manifest about 4 MiB.
    const extraManifestFiles = Object.fromEntries(
      Array.from({ length: 1_998 }, (_, index) => [
        `assets/${"a".repeat(2_000)}/chunk-${index}.js`,
        { sha256: digest(Buffer.from(String(index))), size: 1 },
      ]),
    )
    const { open } = await writeShare(
      { "index.html": "root", "assets/large.bin": large },
      { extraManifestFiles },
    )
    const cookie = await open()

    const response = await request(`${mount}assets/large.bin`, { headers: assetHeaders(cookie) })

    expect(response.status).toBe(200)
    expect(response.headers["content-length"]).toBe(String(large.byteLength))
    expect(response.body.equals(large)).toBe(true)
  })

  it("holds the file allowance until an abandoned read settles without blocking other links", async () => {
    const largeSha = digest(Buffer.from("large"))
    let largeRead: { signal: AbortSignal; settle: () => void } | null = null
    const { request, writeShare } = await startReader({
      wrapRead: (read) => (key, maximumBytes, signal) => {
        if (!key.endsWith(largeSha)) return read(key, maximumBytes, signal)
        return new Promise((resolve) => {
          largeRead = { signal, settle: () => resolve({ status: "unavailable" }) }
        })
      },
    })
    const { open } = await writeShare(
      { "index.html": "root", "assets/app.js": "app()" },
      { extraManifestFiles: { "assets/large.bin": { sha256: largeSha, size: 100 * 1024 * 1024 } } },
    )
    const other = await writeShare({ "index.html": "other" })
    const cookie = await open()
    const asset = `${mount}assets/app.js`
    const client = new AbortController()

    const abandoned = request(`${mount}assets/large.bin`, {
      headers: assetHeaders(cookie),
      signal: client.signal,
    }).catch(() => null)
    await vi.waitFor(() => expect(largeRead).not.toBeNull())
    const whileReading = await request(`/s/${other.shareId}`)
    client.abort()
    await abandoned
    await vi.waitFor(() => expect(largeRead!.signal.aborted).toBe(true))
    const afterDisconnect = await request(asset, { headers: assetHeaders(cookie) })
    largeRead!.settle()
    await vi.waitFor(async () =>
      expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(200),
    )

    expect(whileReading.status).toBe(200)
    expect(afterDisconnect.status).toBe(503)
  })

  it("does not hold the file allowance for a client that leaves while the link loads", async () => {
    let heldPolicy: (() => void) | null = null
    let holdNextPolicy = false
    const { server, request, writeShare } = await startReader({
      policyCacheMilliseconds: 0,
      wrapRead: (read) => async (key, maximumBytes, signal) => {
        if (!holdNextPolicy || !key.endsWith("policy.json")) return read(key, maximumBytes, signal)
        holdNextPolicy = false
        await new Promise<void>((resolve) => (heldPolicy = resolve))
        return read(key, maximumBytes, signal)
      },
    })
    const { open } = await writeShare(
      { "index.html": "root", "assets/app.js": "app()" },
      {
        extraManifestFiles: {
          "assets/large.bin": { sha256: digest(Buffer.from("large")), size: 100 * 1024 * 1024 },
        },
      },
    )
    const cookie = await open()
    let left = false
    server.once("request", (_request, response) => response.once("close", () => (left = true)))
    const client = new AbortController()

    holdNextPolicy = true
    const abandoned = request(`${mount}assets/large.bin`, {
      headers: assetHeaders(cookie),
      signal: client.signal,
    }).catch(() => null)
    await vi.waitFor(() => expect(heldPolicy).not.toBeNull())
    client.abort()
    await abandoned
    await vi.waitFor(() => expect(left).toBe(true))
    heldPolicy!()

    await vi.waitFor(async () =>
      expect(
        (await request(`${mount}assets/app.js`, { headers: assetHeaders(cookie) })).status,
      ).toBe(200),
    )
  })

  it("drops a file response that stops making progress and releases its allowance", async () => {
    const large = Buffer.alloc(64 * 1024 * 1024, "a")
    const largeSha = digest(large)
    const { server, request, writeShare } = await startReader({
      responseIdleMilliseconds: 200,
      wrapRead: (read) => (key, maximumBytes, signal) => {
        if (!key.endsWith(largeSha)) return read(key, maximumBytes, signal)
        return Promise.resolve({ status: "ok", bytes: large })
      },
    })
    const { open } = await writeShare(
      { "index.html": "root" },
      { extraManifestFiles: { "assets/large.bin": { sha256: largeSha, size: large.byteLength } } },
    )
    const cookie = await open()
    const path = `${mount}assets/large.bin`
    const client = new AbortController()
    onTestFinished(() => client.abort())

    // The client never reads the body, so the server's writes stall once socket buffers fill.
    const stalled = httpRequest({
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      path,
      signal: client.signal,
      headers: {
        host: new URL(origin).host,
        "x-forwarded-proto": "https",
        ...assetHeaders(cookie),
      },
    })
    stalled.on("error", () => {})
    stalled.end()
    const [stalledResponse] = (await once(stalled, "response")) as [IncomingMessage]
    expect(stalledResponse.statusCode).toBe(200)

    await vi.waitFor(
      async () => {
        const response = await request(path, { headers: assetHeaders(cookie) })
        expect(response.status).toBe(200)
        expect(response.body.byteLength).toBe(large.byteLength)
      },
      { timeout: 3_000 },
    )
  })

  it("serves a 100 MiB file whose read outlasts the policy cache", async () => {
    let clock = Date.parse("2026-11-29T08:00:00.000Z")
    const large = Buffer.alloc(100 * 1024 * 1024, "a")
    const largeSha = digest(large)
    const { request, writeShare } = await startReader({
      now: () => clock,
      wrapRead: (read) => (key, maximumBytes, signal) => {
        if (!key.endsWith(largeSha)) return read(key, maximumBytes, signal)
        clock += 10_000
        return Promise.resolve({ status: "ok", bytes: large })
      },
    })
    const { open } = await writeShare(
      { "index.html": "root" },
      { extraManifestFiles: { "assets/large.bin": { sha256: largeSha, size: large.byteLength } } },
    )
    const cookie = await open()

    const response = await request(`${mount}assets/large.bin`, { headers: assetHeaders(cookie) })

    expect(response.status).toBe(200)
    expect(response.body.byteLength).toBe(large.byteLength)
  })

  it("revalidates and answers HEAD from the manifest without reading the file", async () => {
    const { request, writeShare, readObject } = await startReader()
    const script = "app()"
    const { hashes, open } = await writeShare({ "index.html": "root", "assets/app.js": script })
    const cookie = await open()
    const entityTag = `"${hashes["assets/app.js"]}"`

    const head = await request(`${mount}assets/app.js`, {
      method: "HEAD",
      headers: assetHeaders(cookie),
    })
    const revalidated = await request(`${mount}assets/app.js`, {
      headers: { ...assetHeaders(cookie), "if-none-match": entityTag },
    })

    expect(head.status).toBe(200)
    expect(head.headers["content-length"]).toBe(String(Buffer.byteLength(script)))
    expect(head.headers.etag).toBe(entityTag)
    expect(revalidated.status).toBe(304)
    expect(revalidated.body.byteLength).toBe(0)
    expect(readObject.mock.calls.map(([key]) => key)).not.toContainEqual(
      expect.stringContaining("/files/"),
    )
  })

  it("stops GET, HEAD and revalidation as soon as the link is revoked", async () => {
    const { request, writeShare } = await startReader({ policyCacheMilliseconds: 0 })
    const { shareId, hashes, writePolicy, open } = await writeShare({
      "index.html": "root",
      "assets/app.js": "app()",
    })
    const cookie = await open()
    const asset = `${mount}assets/app.js`
    expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(200)

    await writePolicy({ state: "revoked" })

    const get = await request(asset, { headers: assetHeaders(cookie) })
    const head = await request(asset, { method: "HEAD", headers: assetHeaders(cookie) })
    const revalidated = await request(asset, {
      headers: { ...assetHeaders(cookie), "if-none-match": `"${hashes["assets/app.js"]}"` },
    })
    const link = await request(`/s/${shareId}`, { headers: documentHeaders(cookie) })
    expect(get.status).toBe(404)
    expect(head.status).toBe(404)
    expect(revalidated.status).toBe(404)
    expect(link.status).toBe(404)
    expect(link.headers["set-cookie"]).toBeUndefined()
    expect(link.body.toString()).toContain("This shared prototype isn't available")
  })

  it.each<[string, (share: { root: string; writePolicy: WritePolicy }) => Promise<void>, number]>([
    ["is revoked", ({ writePolicy }) => writePolicy({ state: "revoked" }), 404],
    [
      "gets a new password",
      async ({ writePolicy }) =>
        writePolicy({ password: await hashPublicSharePassword("battery staple horse") }),
      404,
    ],
    ["can't be read", ({ root }) => writeFile(join(root, "policy.json"), "{"), 503],
  ])("does not send a file when the link %s during its read", async (_name, change, status) => {
    let afterFileRead: (() => Promise<void>) | null = null
    const { request, writeShare } = await startReader({
      policyCacheMilliseconds: 0,
      wrapRead: (read) => async (key, maximumBytes, signal) => {
        const result = await read(key, maximumBytes, signal)
        if (key.includes("/files/")) await afterFileRead?.()
        return result
      },
    })
    const share = await writeShare(
      { "index.html": "root", "assets/app.js": "x" },
      { password: await hashPublicSharePassword("correct horse battery") },
    )
    const cookie = await share.open("correct horse battery")
    afterFileRead = () => change(share)

    const response = await request(`${mount}assets/app.js`, { headers: assetHeaders(cookie) })

    expect(response.status).toBe(status)
    expect(response.body.toString()).not.toBe("x")
  })

  it.each<[string, (writePolicy: WritePolicy) => Promise<void>]>([
    ["is revoked", (writePolicy) => writePolicy({ state: "revoked" })],
    [
      "gets a new password",
      async (writePolicy) =>
        writePolicy({ password: await hashPublicSharePassword("battery staple horse") }),
    ],
  ])(
    "does not open a password link that %s while the password is checked",
    async (_name, change) => {
      const { request, writeShare } = await startReader({ policyCacheMilliseconds: 0 })
      const { shareId, writePolicy } = await writeShare(
        { "index.html": "root" },
        { password: await hashPublicSharePassword("correct horse battery") },
      )
      passwordCheck.after = () => change(writePolicy)
      onTestFinished(() => {
        passwordCheck.after = null
      })

      const response = await request(`/s/${shareId}`, {
        method: "POST",
        headers: passwordHeaders(),
        body: "password=correct+horse+battery",
      })

      expect(response.status).toBe(404)
      expect(response.headers["set-cookie"]).toBeUndefined()
    },
  )

  it("stops GET and HEAD at expiry even while the policy is cached", async () => {
    let clock = Date.parse("2026-11-29T08:00:00.000Z")
    const { request, writeShare } = await startReader({ now: () => clock })
    const { shareId, open } = await writeShare(
      { "index.html": "root", "assets/app.js": "app()" },
      { expiresAt: clock + 1_000 },
    )
    const cookie = await open()
    const asset = `${mount}assets/app.js`
    expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(200)

    clock += 1_000

    expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(404)
    expect((await request(asset, { method: "HEAD", headers: assetHeaders(cookie) })).status).toBe(
      404,
    )
    expect((await request(`/s/${shareId}`)).status).toBe(404)
  })

  it("opens a password link only for the current password from the share origin", async () => {
    const { request, writeShare } = await startReader({ policyCacheMilliseconds: 0 })
    const { shareId, writePolicy } = await writeShare(
      { "index.html": "root", "assets/app.js": "app()" },
      { password: await hashPublicSharePassword("correct horse battery") },
    )
    const link = `/s/${shareId}`
    const asset = `${mount}assets/app.js`

    const form = await request(link, { headers: { "sec-fetch-dest": "document" } })
    expect(form.status).toBe(200)
    expect(form.body.toString()).toContain(`<form method="post" action="${link}">`)
    // Under no-referrer, browsers post the form with Origin: null, which the origin check refuses.
    expect(form.headers["referrer-policy"]).toBe("same-origin")
    expect(form.headers["set-cookie"]).toBeUndefined()
    const forged = `__Secure-replica-share-${shareId}=open`
    expect((await request(asset, { headers: assetHeaders(forged) })).status).toBe(404)

    // The other allowed hostname is still a different origin for the form.
    for (const crossOrigin of ["https://attacker.example", customOrigin]) {
      const posted = await request(link, {
        method: "POST",
        headers: passwordHeaders({ origin: crossOrigin }),
        body: "password=correct+horse+battery",
      })
      expect(posted.status, crossOrigin).toBe(404)
      expect(posted.headers["set-cookie"]).toBeUndefined()
    }

    const wrong = await request(link, {
      method: "POST",
      headers: passwordHeaders(),
      body: "password=wrong",
    })
    expect(wrong.status).toBe(401)
    expect(wrong.body.toString()).toContain("That password isn't correct.")
    expect(wrong.headers["set-cookie"]).toBeUndefined()
    expect(wrong.headers["referrer-policy"]).toBe("same-origin")

    const correct = await request(link, {
      method: "POST",
      headers: passwordHeaders(),
      body: "password=correct+horse+battery",
    })
    expect(correct.status).toBe(303)
    expect(correct.headers.location).toBe(mount)
    expect(correct.headers["referrer-policy"]).toBe("no-referrer")
    const cookie = openedCookie(correct.headers)
    expect(cookie).not.toBe(forged)
    expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(200)
    expect((await request(link, { headers: documentHeaders(cookie) })).status).toBe(303)
    const onCustomHost = await request(link, {
      method: "POST",
      headers: passwordHeaders({ origin: customOrigin, host: new URL(customOrigin).host }),
      body: "password=correct+horse+battery",
    })
    expect(onCustomHost.status).toBe(303)

    await writePolicy({ password: await hashPublicSharePassword("battery staple horse") })

    expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(404)
    const relocked = await request(link, { headers: documentHeaders(cookie) })
    expect(relocked.status).toBe(200)
    expect(relocked.body.toString()).toContain(`<form method="post" action="${link}">`)
  })

  it("refuses a share without a password unless its policy allows that, then follows each change", async () => {
    const entries: PublicShareAccessLog[] = []
    const { request, writeShare } = await startReader({
      policyCacheMilliseconds: 0,
      log: (entry) => entries.push(entry),
    })
    const { shareId, writePolicy, open } = await writeShare(
      { "index.html": "secret prototype", "assets/app.js": "app()" },
      { password: null },
    )
    const link = `/s/${shareId}`
    // Before passwords were required, a link without one opened with this proof.
    const formerOpenCookie = `__Secure-replica-share-${shareId}=open`

    const opened = await request(link, { headers: { "sec-fetch-dest": "document" } })
    const posted = await request(link, {
      method: "POST",
      headers: passwordHeaders(),
      body: "password=anything+at+all+here",
    })
    for (const response of [opened, posted]) {
      expect(response.status).toBe(403)
      expect(response.body.toString()).toContain("This link needs a password")
      expect(response.body.toString()).toContain("needs a password set by its owner")
      expect(response.body.toString()).not.toContain("secret prototype")
      expect(response.headers["set-cookie"]).toBeUndefined()
    }
    for (const path of [mount, `${mount}assets/app.js`]) {
      const response = await request(path, { headers: documentHeaders(formerOpenCookie) })
      expect(response.status, path).toBe(404)
      expect(response.body.toString()).not.toContain("secret prototype")
    }
    expect(entries.slice(0, 2).map(({ reason }) => reason)).toEqual([
      "password-not-set",
      "password-not-set",
    ])

    // An administrator allows links without a password.
    await writePolicy({ passwordOptional: true })
    const allowed = await request(link, { headers: { "sec-fetch-dest": "document" } })
    expect(allowed.status).toBe(303)
    const openCookie = openedCookie(allowed.headers)
    expect(openCookie).toBe(formerOpenCookie)
    expect((await request(mount, { headers: documentHeaders(openCookie) })).status).toBe(200)

    // Requiring passwords again closes the link at once, even for a browser that opened it.
    await writePolicy({ passwordOptional: undefined })
    const closed = await request(mount, { headers: documentHeaders(openCookie) })
    expect(closed.status).toBe(404)
    expect(closed.body.toString()).not.toContain("secret prototype")
    expect((await request(link, { headers: { "sec-fetch-dest": "document" } })).status).toBe(403)

    await writePolicy({ password: await hashPublicSharePassword("an added long password") })
    const cookie = await open("an added long password")
    const page = await request(mount, { headers: documentHeaders(cookie) })
    expect(page.status).toBe(200)
    expect(page.body.toString()).toBe("secret prototype")
  })

  it("ends password access 30 days after the password was entered, even after revisiting", async () => {
    let clock = Date.parse("2026-11-29T08:00:00.000Z")
    const { request, writeShare } = await startReader({ now: () => clock })
    const { shareId } = await writeShare(
      { "index.html": "root", "assets/app.js": "app()" },
      {
        password: await hashPublicSharePassword("correct horse battery"),
        expiresAt: clock + 60 * 24 * hour,
      },
    )
    const link = `/s/${shareId}`
    const asset = `${mount}assets/app.js`
    const entered = await request(link, {
      method: "POST",
      headers: passwordHeaders(),
      body: "password=correct+horse+battery",
    })
    const cookie = openedCookie(entered.headers)

    clock += 29 * 24 * hour
    const revisited = await request(link, { headers: documentHeaders(cookie) })
    expect(revisited.status).toBe(303)
    expect(openedCookie(revisited.headers)).toBe(cookie)

    clock += 24 * hour
    expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(404)
    const relocked = await request(link, { headers: documentHeaders(cookie) })
    expect(relocked.body.toString()).toContain(`<form method="post" action="${link}">`)
  })

  it("limits one caller to 5 password attempts in 10 minutes, even when they arrive together", async () => {
    let clock = Date.parse("2026-11-29T08:00:00.000Z")
    const { request, writeShare } = await startReader({ now: () => clock })
    const { shareId } = await writeShare(
      { "index.html": "root" },
      { password: await hashPublicSharePassword("correct horse battery"), expiresAt: clock + hour },
    )
    function attempt(password: string, address: string) {
      return request(`/s/${shareId}`, {
        method: "POST",
        headers: passwordHeaders({ "x-forwarded-for": address }),
        body: new URLSearchParams({ password }).toString(),
      })
    }
    async function fail(times: number) {
      for (let failure = 0; failure < times; failure += 1) {
        expect((await attempt("wrong", "203.0.113.1")).status).toBe(401)
      }
    }
    await fail(4)
    // The correct password clears earlier failures.
    expect((await attempt("correct horse battery", "203.0.113.1")).status).toBe(303)
    await fail(4)

    // Three guesses stay below the concurrent check limit, so only the attempt count refuses them.
    let verified = 0
    let refused = 0
    let finishChecks!: () => void
    const checksHeld = new Promise<void>((resolve) => (finishChecks = resolve))
    passwordCheck.after = () => {
      verified += 1
      return checksHeld
    }
    onTestFinished(() => {
      finishChecks()
      passwordCheck.after = null
    })
    const together = Array.from({ length: 3 }, async () => {
      const response = await attempt("wrong", "203.0.113.1")
      if (response.status === 429) refused += 1
      return response
    })
    await vi.waitFor(() => expect(verified + refused).toBe(3))
    finishChecks()
    const togetherStatuses = (await Promise.all(together)).map(({ status }) => status)
    passwordCheck.after = null

    const limited = await attempt("correct horse battery", "203.0.113.1")
    const otherCaller = await attempt("correct horse battery", "203.0.113.2")
    clock += 10 * 60 * 1000
    const afterWindow = await attempt("correct horse battery", "203.0.113.1")

    expect(verified).toBe(1)
    expect(togetherStatuses.sort()).toEqual([401, 429, 429])
    expect(limited.status).toBe(429)
    expect(limited.headers["set-cookie"]).toBeUndefined()
    expect(limited.headers["referrer-policy"]).toBe("same-origin")
    expect(limited.body.toString()).toContain(
      "Too many attempts. Wait 10 minutes and try again, or ask the person who shared it for the password.",
    )
    expect(otherCaller.status).toBe(303)
    expect(afterWindow.status).toBe(303)
  })

  it("does not count a password check that fails to run against the caller", async () => {
    const { request, writeShare } = await startReader()
    const { shareId } = await writeShare(
      { "index.html": "root" },
      { password: await hashPublicSharePassword("correct horse battery") },
    )
    function attempt() {
      return request(`/s/${shareId}`, {
        method: "POST",
        headers: passwordHeaders({ "x-forwarded-for": "203.0.113.1" }),
        body: "password=wrong",
      })
    }
    for (let failure = 0; failure < 4; failure += 1) expect((await attempt()).status).toBe(401)

    passwordCheck.after = () => Promise.reject(new Error("scrypt failed"))
    onTestFinished(() => {
      passwordCheck.after = null
    })
    const failedCheck = await attempt()
    passwordCheck.after = null

    expect(failedCheck.status).toBe(503)
    expect((await attempt()).status).toBe(401)
    expect((await attempt()).status).toBe(429)
  })

  it("asks a visitor to retry while 4 password checks are already running", async () => {
    const { request, writeShare } = await startReader()
    const { shareId } = await writeShare(
      { "index.html": "root" },
      { password: await hashPublicSharePassword("correct horse battery") },
    )
    function attempt(address: string) {
      return request(`/s/${shareId}`, {
        method: "POST",
        headers: passwordHeaders({ "x-forwarded-for": address }),
        body: "password=wrong",
      })
    }
    let running = 0
    let finishChecks!: () => void
    const checksHeld = new Promise<void>((resolve) => (finishChecks = resolve))
    passwordCheck.after = () => {
      running += 1
      return checksHeld
    }
    onTestFinished(() => {
      finishChecks()
      passwordCheck.after = null
    })

    // Each check comes from a different address, so only the concurrency limit applies.
    const held = ["1", "2", "3", "4"].map((host) => attempt(`203.0.113.${host}`))
    await vi.waitFor(() => expect(running).toBe(4))
    const busy = await attempt("203.0.113.5")
    finishChecks()
    passwordCheck.after = null
    const heldStatuses = (await Promise.all(held)).map(({ status }) => status)

    expect(busy.status).toBe(429)
    expect(busy.body.toString()).toContain("This page is busy. Try again in a moment.")
    expect(busy.body.toString()).not.toContain("Too many attempts")
    expect(heldStatuses).toEqual([401, 401, 401, 401])
    expect((await attempt("203.0.113.5")).status).toBe(401)
  })

  it("loads two of the largest manifests at once and refuses a third until one finishes", async () => {
    let holding = true
    const held: (() => void)[] = []
    const { request, writeShare } = await startReader({
      wrapRead: (read) => async (key, maximumBytes, signal) => {
        if (holding && key.endsWith("manifest.json")) {
          await new Promise<void>((resolve) => held.push(resolve))
        }
        return read(key, maximumBytes, signal)
      },
    })
    const shares = [
      await writeShare({ "index.html": "one" }),
      await writeShare({ "index.html": "two" }),
      await writeShare({ "index.html": "three" }),
    ]

    const first = request(`/s/${shares[0]!.shareId}`)
    const second = request(`/s/${shares[1]!.shareId}`)
    await vi.waitFor(() => expect(held).toHaveLength(2))
    const third = await request(`/s/${shares[2]!.shareId}`)
    holding = false
    held.forEach((resolve) => resolve())

    // Each manifest read reserves room for the largest possible manifest, about 16 MiB.
    expect(third.status).toBe(503)
    expect((await first).status).toBe(200)
    expect((await second).status).toBe(200)
    expect((await request(`/s/${shares[2]!.shareId}`)).status).toBe(200)
  })

  it("serves the newest active share of a mount, including a reopened older one", async () => {
    const { request, writeShare } = await startReader({ policyCacheMilliseconds: 0 })
    const shares: { shareId: string; cookie: string; writePolicy: WritePolicy }[] = []
    for (let index = 1; index <= 10; index += 1) {
      const share = await writeShare({ "index.html": `share ${index}` })
      shares.push({ ...share, cookie: await share.open() })
    }
    const [oldest, , , , , , , , newerActive, newest] = shares
    for (const share of shares) {
      if (share !== oldest && share !== newerActive) await share.writePolicy({ state: "revoked" })
    }
    // Browsers list older cookies first and give a deleted then recreated cookie a new age.
    function header(list: typeof shares) {
      return list.map(({ cookie }) => cookie).join("; ")
    }

    const all = await request(mount, { headers: documentHeaders(header(shares)) })
    const revokedOnly = await request(mount, { headers: documentHeaders(newest!.cookie) })
    // The browser sends the link's own cookie, so reopening skips the password.
    const reopened = await request(`/s/${oldest!.shareId}`, {
      headers: { cookie: oldest!.cookie },
    })
    const afterReopen = await request(mount, {
      headers: documentHeaders(header([...shares.slice(1), oldest!])),
    })

    expect(all.status).toBe(200)
    expect(all.body.toString()).toBe("share 9")
    expect(revokedOnly.status).toBe(404)
    expect(reopened.headers["set-cookie"]!.slice(0, 2).map(cookiePair)).toEqual([
      `__Secure-replica-share-${oldest!.shareId}=`,
      oldest!.cookie,
    ])
    expect(afterReopen.status).toBe(200)
    expect(afterReopen.body.toString()).toBe("share 1")
  })

  it("does not let one share's cookie open another share's mount", async () => {
    const { request, writeShare } = await startReader()
    const first = await writeShare({ "index.html": "first share" })
    await writeShare({ "index.html": "second share" }, { mount: "/previews/github/902/1301/" })
    const cookie = await first.open()

    const response = await request("/previews/github/902/1301/", {
      headers: documentHeaders(cookie),
    })

    expect(response.status).toBe(404)
    expect(response.body.toString()).not.toContain("second share")
  })

  it("serves the generated and custom hostnames and refuses other hosts, plain HTTP and service worker requests", async () => {
    const { request, writeShare } = await startReader()
    const { shareId, open } = await writeShare({
      "index.html": "root",
      "assets/sw.js": "self.skip()",
    })
    const cookie = await open()
    const asset = `${mount}assets/sw.js`
    const customHost = { host: new URL(customOrigin).host }
    expect((await request(asset, { headers: assetHeaders(cookie) })).status).toBe(200)
    expect(
      (await request(asset, { headers: { ...assetHeaders(cookie), ...customHost } })).status,
    ).toBe(200)
    expect((await request(`/s/${shareId}`, { headers: customHost })).status).toBe(200)

    for (const headers of [
      { host: "hub.example.com" } as Record<string, string>,
      { host: "other.example.azurecontainerapps.io" },
      { "x-forwarded-proto": "http" },
      { "service-worker": "script" },
      { "sec-fetch-dest": "serviceworker" },
    ]) {
      const response = await request(asset, { headers: { ...assetHeaders(cookie), ...headers } })
      expect(response.status, JSON.stringify(headers)).toBe(404)
    }
  })

  it("reports a stored file whose size differs from its manifest as unavailable", async () => {
    const { request, writeShare } = await startReader()
    const { root, hashes, open } = await writeShare({ "index.html": "root", "assets/app.js": "x" })
    await writeFile(join(root, "files", hashes["assets/app.js"]!), "a much longer replacement")
    const cookie = await open()

    const response = await request(`${mount}assets/app.js`, { headers: assetHeaders(cookie) })

    expect(response.status).toBe(503)
    expect(response.body.toString()).not.toContain("replacement")
  })
})
