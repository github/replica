import { createHash, randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { createLaunchProof } from "../../domains/private-preview/create-launch-proof"
import { maximumResumeTokenLength } from "../../domains/private-preview/types"
import { privatePreviewAddress } from "../../utils/private-preview-address"
import { createPrivatePreviewReader } from "."

const address = privatePreviewAddress("901", "1201")!
const settings = {
  hubOrigin: "https://hub.example.com",
  readerOrigin: "https://preview.hub.example.com",
  readerSecret: randomBytes(32).toString("base64url"),
  inline: false,
}
const proof = createLaunchProof(settings)
const buildId = randomUUID()
const formHeaders = {
  origin: settings.hubOrigin,
  "content-type": "application/x-www-form-urlencoded",
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

function cookiePair(header: string) {
  return header.split(";")[0]!
}

// Joins Set-Cookie headers into one Cookie request header.
function pairs(...headers: string[]) {
  return headers.map(cookiePair).join("; ")
}

function cookieValue(header: string) {
  const pair = cookiePair(header)
  return pair.slice(pair.indexOf("=") + 1)
}

function navigationHeaders(...cookies: string[]) {
  return {
    cookie: cookies.map(cookiePair).join("; "),
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "same-origin",
  }
}

// A navigation the Hub launch shell starts in its reader frame, including the exchange's redirect.
const shellNavigationHeaders = {
  "sec-fetch-dest": "iframe",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "same-site",
}

function reuseState() {
  return proof.startReuse(address, buildId, digest("session"), "/checkout?step=2")!
}

function formValue(body: string, action: string, field: string) {
  expect(body).toContain(`<form method="post" action="${action}">`)
  return body.match(new RegExp(`name="${field}" value="([^"]+)"`))?.[1]
}
const assetPath = `${address.mount}style.css`
const fixtureBytes = Buffer.from("body { color: black; }")
const asset = {
  storageKey: "synthetic-css",
  byteLength: fixtureBytes.length,
  path: "dist/style.css",
}

async function startReader(startPage = "/", inline = false) {
  type ReaderOptions = Parameters<typeof createPrivatePreviewReader>[0]
  const access = randomBytes(32).toString("base64url")
  const exchange = vi
    .fn<ReaderOptions["exchange"]>()
    .mockResolvedValue({ access, startPage, buildId })
  const authorizeFile = vi.fn<ReaderOptions["authorizeFile"]>().mockResolvedValue(asset)
  const reuse = vi.fn<ReaderOptions["reuse"]>().mockResolvedValue(null)
  const readArtifact = vi
    .fn<ReaderOptions["readArtifact"]>()
    .mockResolvedValue({ status: "ok", bytes: fixtureBytes })
  const app = createPrivatePreviewReader({
    settings: { ...settings, inline },
    trustedProxyHops: 1,
    exchange,
    reuse,
    authorizeFile,
    readArtifact,
  })
  const server = createServer(app).listen(0, "127.0.0.1")
  await once(server, "listening")
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { port } = server.address() as AddressInfo

  function request(
    path: string,
    options: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ) {
    return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>(
      (resolve, reject) => {
        const outgoing = httpRequest(
          {
            host: "127.0.0.1",
            port,
            path,
            method: options.method,
            headers: {
              host: new URL(settings.readerOrigin).host,
              "x-forwarded-proto": "https",
              ...options.headers,
            },
          },
          (response) => {
            response.setEncoding("utf8")
            let body = ""
            response.on("data", (chunk: string) => {
              body += chunk
            })
            response.on("error", reject)
            response.on("end", () =>
              resolve({ status: response.statusCode!, headers: response.headers, body }),
            )
          },
        )
        outgoing.on("error", reject)
        outgoing.end(options.body)
      },
    )
  }

  async function begin(
    intent = proof.start(address, buildId, digest("session"), new Date()),
    target = address,
    headers: Record<string, string> = {},
  ) {
    return request(target.begin, {
      method: "POST",
      headers: { ...formHeaders, ...headers },
      body: new URLSearchParams({ intent }).toString(),
    })
  }

  // A renewal's signed state returns from Hub beside its grant.
  function exchangeTicket(ticket: string, cookie?: string, target = address, resume?: string) {
    return request(target.exchange, {
      method: "POST",
      headers: { ...formHeaders, ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams({ grant: ticket, ...(resume ? { resume } : {}) }).toString(),
    })
  }

  async function signIn(target = address) {
    const begun = await begin(proof.start(target, buildId, digest("session"), new Date()), target)
    expect(begun.status).toBe(200)
    const challenge = begun.headers["set-cookie"]![0]!
    const continuation = formValue(
      begun.body,
      `${settings.hubOrigin}${target.launchReturn}`,
      "continuation",
    )!
    const { id } = proof.read(continuation, target)!
    const grant = randomBytes(32).toString("base64url")
    const exchanged = await exchangeTicket(`${id}.${grant}`, cookiePair(challenge), target)
    expect(exchanged.status).toBe(303)
    const cookies = exchanged.headers["set-cookie"]!
    const cookie = cookies.find((value) =>
      value.startsWith(`__Secure-replica-preview-${target.repositoryId}-${target.runId}=`),
    )!
    const marker = cookies.find((value) => value.startsWith("__Secure-replica-preview-build-"))!
    const browser = cookies.find((value) => value.startsWith("__Host-replica-preview-browser="))!
    return { begun, challenge, continuation, id, grant, exchanged, cookie, marker, browser }
  }

  return {
    request,
    begin,
    exchangeTicket,
    signIn,
    access,
    exchange,
    reuse,
    authorizeFile,
    readArtifact,
  }
}

describe("createPrivatePreviewReader()", () => {
  it("binds the handoff and checks each document and asset once before its bounded read", async () => {
    const { request, signIn, access, exchange, authorizeFile, readArtifact } = await startReader()
    const { challenge, continuation, id, grant, exchanged, cookie, marker, browser } =
      await signIn()
    const challengeDigest = digest(cookieValue(challenge))
    expect(proof.read(continuation, address)?.challenge).toBe(challengeDigest)
    expect(exchange).toHaveBeenCalledWith(grant, address, challengeDigest)
    expect(challenge).toMatch(new RegExp(`^__Host-replica-preview-challenge-${id}=`))
    expect(challenge).toMatch(/;\s*SameSite=Lax\b/i)
    expect(exchanged.headers.location).toBe(address.mount)
    expect(exchanged.headers["set-cookie"]).toContainEqual(
      expect.stringMatching(new RegExp(`^__Host-replica-preview-challenge-${id}=;.*Expires=`)),
    )
    expect(cookie).toMatch(/;\s*Max-Age=28800\b/i)
    expect(cookie).toMatch(/;\s*SameSite=Lax\b/i)
    expect(marker).toMatch(/;\s*Max-Age=86400\b/i)
    expect(challenge).toMatch(/;\s*Path=\/(?:;|$)/i)
    expect(cookie).toMatch(/;\s*Path=\/previews\/github\/901\/1201\/(?:;|$)/i)
    expect(marker).toMatch(/;\s*Path=\/previews\/github\/901\/1201\/(?:;|$)/i)
    expect(cookieValue(cookie)).not.toBe(access)
    expect(browser).toMatch(/;\s*Path=\/(?:;|$)/i)
    for (const header of [challenge, cookie, marker, browser]) {
      expect(header).toMatch(/;\s*HttpOnly\b/i)
      expect(header).toMatch(/;\s*Secure\b/i)
      expect(header).toMatch(/;\s*SameSite=Lax\b/i)
      expect(header).not.toMatch(/;\s*Domain=/i)
    }
    const accessCookie = pairs(cookie, browser)

    const html = Buffer.from("<!doctype html><title>Synthetic preview</title>")
    const files = [
      {
        url: address.mount,
        destination: "document",
        path: "dist/index.html",
        storageKey: "synthetic-html",
        bytes: html,
        type: /^text\/html\b/,
      },
      {
        url: assetPath,
        destination: "style",
        path: asset.path,
        storageKey: asset.storageKey,
        bytes: fixtureBytes,
        type: /^text\/css\b/,
      },
    ]
    for (const { url, destination, path, storageKey, bytes, type } of files) {
      const calls: string[] = []
      authorizeFile.mockImplementation(() => {
        calls.push("authorize")
        return Promise.resolve({ storageKey, path, byteLength: bytes.length })
      })
      readArtifact.mockImplementation(() => {
        calls.push("read")
        return Promise.resolve({ status: "ok", bytes })
      })

      const response = await request(url, {
        headers: { cookie: accessCookie, "sec-fetch-dest": destination },
      })

      expect(response.status).toBe(200)
      expect(response.headers["content-type"]).toMatch(type)
      expect(response.headers["cache-control"]).toContain("no-store")
      expect(response.body).toBe(bytes.toString())
      if (destination === "document") {
        const directives = String(response.headers["content-security-policy"])
          .split(";")
          .map((directive) => directive.trim())
        expect(directives.filter((directive) => directive.startsWith("worker-src "))).toEqual([
          "worker-src blob:",
        ])
        expect(directives).toContain("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'")
        expect(directives).toContain("connect-src 'self' data: blob:")
        expect(directives.filter((directive) => directive.startsWith("base-uri "))).toEqual([
          "base-uri 'none'",
        ])
      }
      expect(calls).toEqual(["authorize", "read"])
      expect(authorizeFile).toHaveBeenLastCalledWith(
        access,
        address,
        path,
        destination === "document",
      )
      expect(readArtifact).toHaveBeenLastCalledWith(
        storageKey,
        bytes.length,
        expect.any(AbortSignal),
      )
    }
  })

  it("scopes each Build's playback cookies to its own mount across many Builds", async () => {
    const { request, signIn, authorizeFile } = await startReader()
    const addresses = Array.from({ length: 20 }, (_, index) =>
      privatePreviewAddress("901", String(2001 + index))!,
    )
    const sessions = []
    for (const target of addresses) sessions.push({ target, ...(await signIn(target)) })

    for (const { target, cookie, marker } of sessions) {
      for (const header of [cookie, marker]) {
        expect(header).toContain(`; Path=${target.mount}`)
        expect(header).not.toMatch(/;\s*Domain=/i)
      }
    }
    const [first] = sessions
    for (const { target, cookie, browser } of sessions.slice(0, 3)) {
      authorizeFile.mockClear()
      const served = await request(`${target.mount}style.css`, {
        headers: { cookie: pairs(cookie, browser) },
      })
      expect(served.status).toBe(200)
      expect(authorizeFile).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        target,
        asset.path,
        false,
      )
    }
    authorizeFile.mockClear()

    // A cookie for one Build cannot open another Build or repository, even at that path.
    const otherRepository = privatePreviewAddress("902", first!.target.runId)!
    for (const target of [sessions[1]!.target, otherRepository]) {
      const crossed = await request(`${target.mount}style.css`, {
        headers: {
          cookie: `${cookiePair(first!.cookie).replace(
            `-${first!.target.repositoryId}-${first!.target.runId}=`,
            `-${target.repositoryId}-${target.runId}=`,
          )}; ${cookiePair(first!.browser)}`,
        },
      })
      expect(crossed.status).toBe(404)
    }
    expect(authorizeFile).not.toHaveBeenCalled()

    // Another host on the site can add a same-named cookie, but it cannot shadow the signed one.
    const shadowed = await request(`${first!.target.mount}style.css`, {
      headers: {
        cookie: `${cookiePair(first!.cookie).split("=")[0]}=${randomBytes(32).toString("base64url")}; ${pairs(first!.cookie, first!.browser)}`,
      },
    })
    expect(shadowed.status).toBe(200)
    expect(authorizeFile).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      first!.target,
      asset.path,
      false,
    )
  })

  it("does not let another browser's genuine playback cookie select its session", async () => {
    const { request, signIn, exchange, authorizeFile } = await startReader()
    const other = await signIn()
    const otherAccess = randomBytes(32).toString("base64url")
    exchange.mockResolvedValueOnce({ access: otherAccess, startPage: "/", buildId })
    const own = await signIn()
    expect(cookieValue(own.browser)).not.toBe(cookieValue(other.browser))
    authorizeFile.mockClear()

    // A parent-domain copy of the other browser's cookie arrives first, but does not verify here.
    const response = await request(assetPath, {
      headers: { cookie: pairs(other.cookie, own.cookie, own.browser) },
    })
    expect(response.status).toBe(200)
    expect(authorizeFile).toHaveBeenCalledExactlyOnceWith(otherAccess, address, asset.path, false)
    authorizeFile.mockClear()

    const foreignOnly = await request(assetPath, {
      headers: { cookie: pairs(other.cookie, own.browser) },
    })
    const noBrowser = await request(assetPath, { headers: { cookie: pairs(own.cookie) } })
    expect([foreignOnly.status, noBrowser.status]).toEqual([404, 404])
    expect(authorizeFile).not.toHaveBeenCalled()
  })

  it("keeps reader documents unframeable unless inline playback is enabled", async () => {
    const { request, begin, signIn } = await startReader()
    const { cookie, browser } = await signIn()
    const framedBegin = await begin(undefined, address, { "sec-fetch-dest": "iframe" })
    expect(framedBegin.status).toBe(404)
    expect(framedBegin.headers["set-cookie"]).toBeUndefined()

    const page = await request(address.mount, {
      headers: { cookie: pairs(cookie, browser), "sec-fetch-dest": "iframe" },
    })

    expect(page.headers["x-frame-options"]).toBe("DENY")
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'")
  })

  it("lets only the Hub launch shell frame inline playback and hands it each signed state", async () => {
    const { request, begin, exchangeTicket, exchange, authorizeFile, readArtifact } =
      await startReader("/", true)
    const html = Buffer.from("<!doctype html><title>Synthetic preview</title>")
    authorizeFile.mockResolvedValue({
      path: "dist/index.html",
      storageKey: "synthetic-html",
      byteLength: html.length,
    })
    readArtifact.mockResolvedValue({ status: "ok", bytes: html })
    function framedMessage(body: string, name: string) {
      const message = body.match(/parent\.postMessage\((\{[^)]*\}), "([^"]+)"\)/)
      expect(message?.[2]).toBe(settings.hubOrigin)
      return (JSON.parse(message![1]!) as Record<string, string>)[name]!
    }
    function expectHubFrameOnly(response: { headers: IncomingHttpHeaders }) {
      expect(response.headers["x-frame-options"]).toBeUndefined()
      const directives = String(response.headers["content-security-policy"])
        .split(";")
        .map((directive) => directive.trim())
      expect(directives.filter((directive) => directive.startsWith("frame-ancestors"))).toEqual([
        `frame-ancestors ${settings.hubOrigin}`,
      ])
    }

    const begun = await begin(undefined, address, { "sec-fetch-dest": "iframe" })
    expect(begun.status).toBe(200)
    expect(begun.body).not.toContain("<form")
    expectHubFrameOnly(begun)
    const { id } = proof.read(framedMessage(begun.body, "continuation"), address)!
    const exchanged = await exchangeTicket(
      `${id}.${randomBytes(32).toString("base64url")}`,
      cookiePair(begun.headers["set-cookie"]![0]!),
    )
    expect(exchanged.status).toBe(303)
    expect(exchange).toHaveBeenCalledOnce()
    const cookies = exchanged.headers["set-cookie"]!
    const cookie = cookies.find((value) => value.startsWith("__Secure-replica-preview-901-"))!
    const marker = cookies.find((value) => value.startsWith("__Secure-replica-preview-build-"))!
    const browser = cookies.find((value) => value.startsWith("__Host-replica-preview-browser="))!

    const page = await request(address.mount, {
      headers: { cookie: pairs(cookie, browser), "sec-fetch-dest": "iframe" },
    })
    expect(page.status).toBe(200)
    // Inline documents load the review bridge with this exact Build's mount.
    expect(page.body).toBe(
      html
        .toString()
        .replace(
          "<!doctype html>",
          `<!doctype html><script src="/__replica/bridge/v3.js" data-replica-preview-mount="${address.mount}"></script>`,
        ),
    )
    expect(Number(page.headers["content-length"])).toBe(Buffer.byteLength(page.body))
    expectHubFrameOnly(page)

    const renewal = await request(`${address.mount}checkout`, {
      headers: { ...navigationHeaders(marker, browser), "sec-fetch-dest": "iframe" },
    })
    expect(renewal.status).toBe(200)
    expect(renewal.body).not.toContain("<form")
    expectHubFrameOnly(renewal)
    expect(proof.readResume(framedMessage(renewal.body, "resume"), address)).toMatchObject({
      buildId,
      page: "/checkout",
    })

    const topLevel = await request(address.mount, {
      headers: { cookie: pairs(cookie, browser), "sec-fetch-dest": "document" },
    })
    expect(topLevel.body).toBe(html.toString())
    expect(topLevel.headers["x-frame-options"]).toBe("DENY")
    expect(topLevel.headers["content-security-policy"]).toContain("frame-ancestors 'none'")
  })

  it("serves the Build's page to the launch shell's direct navigation with a valid reader session", async () => {
    const { request, signIn, authorizeFile, readArtifact } = await startReader("/", true)
    const { cookie, browser } = await signIn()
    const html = Buffer.from("<!doctype html><title>Synthetic preview</title>")
    authorizeFile.mockResolvedValue({
      path: "dist/checkout/index.html",
      storageKey: "synthetic-html",
      byteLength: html.length,
    })
    readArtifact.mockResolvedValue({ status: "ok", bytes: html })

    const page = await request(`${address.mount}checkout/`, {
      headers: { cookie: pairs(cookie, browser), ...shellNavigationHeaders },
    })

    expect(page.status).toBe(200)
    expect(page.body).toContain("<title>Synthetic preview</title>")
    expect(page.body).not.toContain('"launch"')
    expect(authorizeFile).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      address,
      "dist/checkout/index.html",
      true,
    )
  })

  it.each([
    { reason: "has no reader session", access: false, authorized: undefined },
    { reason: "has a reader session whose Hub session ended", authorized: "session-ended" },
    // Hub withholds the page when the run now has another Build or the repository is hidden.
    { reason: "is withheld by Hub", authorized: null },
  ] as const)(
    "asks the launch shell for a full launch when its direct navigation $reason",
    async ({ access = true, authorized }) => {
      const { request, signIn, authorizeFile, readArtifact } = await startReader("/", true)
      const { cookie, marker, browser } = await signIn()
      if (authorized !== undefined) authorizeFile.mockResolvedValueOnce(authorized)

      const response = await request(`${address.mount}checkout`, {
        headers: {
          cookie: access ? pairs(cookie, marker, browser) : pairs(marker, browser),
          ...shellNavigationHeaders,
        },
      })

      expect(response.status).toBe(200)
      expect(response.body).not.toContain("<form")
      expect(response.body).toContain(
        `parent.postMessage({"launch":"required"}, "${settings.hubOrigin}")`,
      )
      expect(response.body).not.toContain(fixtureBytes.toString())
      expect(response.headers["set-cookie"]).toBeUndefined()
      expect(response.headers["x-frame-options"]).toBeUndefined()
      expect(response.headers["content-security-policy"]).toContain(
        `frame-ancestors ${settings.hubOrigin}`,
      )
      expect(authorizeFile).toHaveBeenCalledTimes(access ? 1 : 0)
      expect(readArtifact).not.toHaveBeenCalled()
    },
  )

  it("opens the page Hub confirms for a reused reader session, which still authorizes each file", async () => {
    const { request, signIn, access, reuse, authorizeFile, readArtifact } = await startReader(
      "/",
      true,
    )
    const { cookie, browser } = await signIn()
    const state = reuseState()
    reuse.mockResolvedValue("/checkout?step=2")
    const headers = { cookie: pairs(cookie, browser), ...shellNavigationHeaders }

    const reused = await request(`${address.reuse}?state=${state}`, { headers })

    expect(reused.status).toBe(303)
    expect(reused.headers.location).toBe(`${address.mount}checkout?step=2`)
    expect(reuse).toHaveBeenCalledExactlyOnceWith(access, address, state)
    expect(authorizeFile).not.toHaveBeenCalled()

    // The redirect keeps the shell's same-site navigation, so a withheld page asks for a launch.
    authorizeFile.mockResolvedValueOnce(null)
    const page = await request(reused.headers.location!, { headers })
    expect(authorizeFile).toHaveBeenCalledExactlyOnceWith(access, address, "dist/checkout", true)
    expect(page.body).toContain(`parent.postMessage({"launch":"required"}`)
    expect(readArtifact).not.toHaveBeenCalled()
  })

  it.each([
    { reason: "is missing", access: false, reply: "/checkout" },
    { reason: "is not confirmed by Hub", reply: null },
    { reason: "cannot be checked", reply: new Error("synthetic authority outage") },
    { reason: "is confirmed for a page outside the mount", reply: "/../admin" },
  ])(
    "asks the launch shell for a full launch when the reader session to reuse $reason",
    async ({ access = true, reply }) => {
      const { request, signIn, reuse, authorizeFile } = await startReader("/", true)
      const { cookie, marker, browser } = await signIn()
      if (reply instanceof Error) reuse.mockRejectedValue(reply)
      else reuse.mockResolvedValue(reply)

      const response = await request(`${address.reuse}?state=${reuseState()}`, {
        headers: {
          cookie: access ? pairs(cookie, marker, browser) : pairs(marker, browser),
          ...shellNavigationHeaders,
        },
      })

      expect(response.status).toBe(200)
      expect(response.headers.location).toBeUndefined()
      expect(response.body).toContain(
        `parent.postMessage({"launch":"required"}, "${settings.hubOrigin}")`,
      )
      expect(reuse).toHaveBeenCalledTimes(access ? 1 : 0)
      expect(authorizeFile).not.toHaveBeenCalled()
    },
  )

  it.each([
    { reason: "a prototype's own navigation", headers: { "sec-fetch-site": "same-origin" } },
    { reason: "a top-level navigation", headers: { "sec-fetch-dest": "document" } },
    { reason: "a cross-site frame", headers: { "sec-fetch-site": "cross-site" } },
    {
      reason: "a frame request that is not a navigation",
      headers: { "sec-fetch-mode": "no-cors" },
    },
    { reason: "a reader without inline playback", inline: false },
    { reason: "a missing state", state: "" },
    { reason: "a malformed state", state: "?state=not-a-state" },
    {
      reason: "an oversized state",
      state: `?state=${"A".repeat(maximumResumeTokenLength)}.${"B".repeat(43)}`,
    },
  ])(
    "does not reuse a reader session for $reason",
    async ({ headers = {}, inline = true, state = `?state=${reuseState()}` }) => {
      const { request, signIn, reuse, authorizeFile } = await startReader("/", inline)
      const { cookie, marker, browser } = await signIn()
      reuse.mockResolvedValue("/checkout")

      const response = await request(`${address.reuse}${state}`, {
        headers: {
          cookie: pairs(cookie, marker, browser),
          ...shellNavigationHeaders,
          ...headers,
        },
      })

      expect(response.status).toBe(404)
      expect(response.headers.location).toBeUndefined()
      expect(response.body).not.toContain(settings.hubOrigin)
      expect(reuse).not.toHaveBeenCalled()
      expect(authorizeFile).not.toHaveBeenCalled()
    },
  )

  it("serves the inline review bridge only for inline playback and only to the exact Hub origin", async () => {
    const { request: framedReader } = await startReader("/", true)
    const bridge = await framedReader("/__replica/bridge/v3.js")
    expect(bridge.status).toBe(200)
    expect(bridge.headers["content-type"]).toMatch(/^text\/javascript/)
    expect(bridge.body).toContain(`const HUB_ORIGIN = ${JSON.stringify(settings.hubOrigin)}`)
    expect(bridge.body).not.toContain("__REPLICA_HUB_ORIGIN__")
    expect(bridge.body).not.toContain("__REPLICA_REVIEW_ENABLED__")
    expect(bridge.headers["content-security-policy"]).toContain("frame-ancestors 'none'")
    expect(bridge.headers["content-security-policy"]).not.toContain("wasm-unsafe-eval")

    const { request: tabReader } = await startReader()
    expect((await tabReader("/__replica/bridge/v3.js")).status).toBe(404)
  })

  it("does not accept an unrelated Hub cookie or read an anonymous asset", async () => {
    const { request, authorizeFile, readArtifact } = await startReader()

    const response = await request(assetPath, { headers: { cookie: "hub_session=synthetic" } })

    expect(response.status).toBe(404)
    expect(response.body).not.toContain(fixtureBytes.toString())
    expect(authorizeFile).not.toHaveBeenCalled()
    expect(readArtifact).not.toHaveBeenCalled()
  })

  it("redirects a reloaded mount root without its slash to the served mount before any lookup", async () => {
    const { request, signIn, authorizeFile, readArtifact } = await startReader()
    const { cookie, browser } = await signIn()
    const reload = {
      cookie: pairs(browser),
      "sec-fetch-dest": "document",
      "sec-fetch-site": "none",
    }
    const query = "?variant=kawaii-landing--original&a=%2F"

    for (const target of [address, privatePreviewAddress("902", "1202")!]) {
      const response = await request(`${target.mount.slice(0, -1)}${query}`, { headers: reload })
      expect(response.status).toBe(308)
      expect(response.headers.location).toBe(`${target.mount}${query}`)
      expect(response.headers["set-cookie"]).toBeUndefined()
    }
    expect(authorizeFile).not.toHaveBeenCalled()

    const bytes = Buffer.from("<!doctype html><title>Synthetic entry point</title>")
    authorizeFile.mockResolvedValue({
      path: "dist/index.html",
      storageKey: "synthetic-entry",
      byteLength: bytes.length,
    })
    readArtifact.mockResolvedValue({ status: "ok", bytes })
    const served = await request(`${address.mount}${query}`, {
      headers: { ...reload, cookie: pairs(cookie, browser) },
    })
    expect(served.status).toBe(200)
    expect(served.body).toBe(bytes.toString())
    expect(authorizeFile).toHaveBeenCalledOnce()
    expect(readArtifact).toHaveBeenCalledOnce()

    for (const malformed of [
      "/previews/github/901",
      "/previews/github/0901/1201",
      "/previews/github/901/run",
      "/previews/github/901/1201%2F",
      "/previews/github/901%2F1201",
    ]) {
      const response = await request(`${malformed}${query}`, { headers: reload })
      expect(response.status, malformed).toBe(404)
      expect(response.headers.location, malformed).toBeUndefined()
    }
  })

  it("renews a reloaded slashless root after its session expired, keeping the query", async () => {
    const { request, signIn, authorizeFile } = await startReader()
    const { marker, browser } = await signIn()
    const reload = { ...navigationHeaders(marker, browser), "sec-fetch-site": "none" }
    const query = "?variant=kawaii-landing--original"

    const redirected = await request(`${address.mount.slice(0, -1)}${query}`, { headers: reload })
    expect(redirected.status).toBe(308)
    const navigation = await request(redirected.headers.location!, { headers: reload })

    expect(navigation.status).toBe(200)
    const token = formValue(
      navigation.body,
      `${settings.hubOrigin}${address.launchReturn}`,
      "resume",
    )!
    expect(proof.readResume(token, address)).toMatchObject({ buildId, page: `/${query}` })
    expect(authorizeFile).not.toHaveBeenCalled()
  })

  it.each([
    { startPage: "/docs", candidate: "dist/docs" },
    { startPage: "/docs/", candidate: "dist/docs/index.html" },
  ])(
    "allows the entry point when the $startPage start document is absent",
    async ({ startPage, candidate }) => {
      const { request, signIn, access, authorizeFile, readArtifact } = await startReader(startPage)
      const { exchanged, cookie, browser } = await signIn()
      const bytes = Buffer.from("<!doctype html><title>Synthetic entry point</title>")
      authorizeFile.mockResolvedValue({
        path: "dist/index.html",
        storageKey: "synthetic-entry",
        byteLength: bytes.length,
      })
      readArtifact.mockResolvedValue({ status: "ok", bytes })
      expect(exchanged.headers.location).toBe(`${address.mount}${startPage.slice(1)}`)

      const response = await request(exchanged.headers.location!, {
        headers: { cookie: pairs(cookie, browser), "sec-fetch-dest": "document" },
      })

      expect(response.status).toBe(200)
      expect(response.body).toBe(bytes.toString())
      expect(authorizeFile.mock.calls).toEqual([[access, address, candidate, true]])
    },
  )

  it("does not treat a missing explicit HTML file as a document route", async () => {
    const { request, signIn, access, authorizeFile, readArtifact } = await startReader()
    const { cookie, browser } = await signIn()
    authorizeFile.mockResolvedValue(null)

    const response = await request(`${address.mount}docs/index.html`, {
      headers: { cookie: pairs(cookie, browser), "sec-fetch-dest": "document" },
    })

    expect(response.status).toBe(404)
    expect(authorizeFile).toHaveBeenCalledExactlyOnceWith(
      access,
      address,
      "dist/docs/index.html",
      false,
    )
    expect(readArtifact).not.toHaveBeenCalled()
  })

  it("opens a launch at Hub's requested route but never redirects a renewal elsewhere", async () => {
    const { request, begin, exchange } = await startReader()
    async function launch(page: string) {
      const begun = await begin()
      const continuation = formValue(
        begun.body,
        `${settings.hubOrigin}${address.launchReturn}`,
        "continuation",
      )!
      const { id } = proof.read(continuation, address)!
      return request(address.exchange, {
        method: "POST",
        headers: { ...formHeaders, cookie: pairs(begun.headers["set-cookie"]![0]!) },
        body: new URLSearchParams({
          grant: `${id}.${randomBytes(32).toString("base64url")}`,
          page,
        }).toString(),
      })
    }

    const deepLink = await launch("/checkout?step=2")
    expect(deepLink.status).toBe(303)
    expect(deepLink.headers.location).toBe(`${address.mount}checkout?step=2`)
    exchange.mockClear()
    const traversal = await launch("/../admin")
    expect(traversal.status).toBe(404)
    expect(exchange).not.toHaveBeenCalled()
  })

  it("does not exchange a grant without the challenge cookie for that launch", async () => {
    const { begin, exchangeTicket, exchange } = await startReader()
    const first = await begin()
    const second = await begin()
    const secondId = proof.read(
      formValue(second.body, `${settings.hubOrigin}${address.launchReturn}`, "continuation")!,
      address,
    )!.id
    const grant = randomBytes(32).toString("base64url")

    for (const [ticket, cookie] of [
      [`${secondId}.${grant}`, undefined],
      [`${secondId}.${grant}`, cookiePair(first.headers["set-cookie"]![0]!)],
      [grant, cookiePair(second.headers["set-cookie"]![0]!)],
    ] as const) {
      const response = await exchangeTicket(ticket, cookie)
      expect(response.status).toBe(404)
      expect(response.headers["set-cookie"]).toBeUndefined()
    }
    expect(exchange).not.toHaveBeenCalled()
  })

  it("limits pending launches in one browser", async () => {
    const { request } = await startReader()
    const pending = Array.from(
      { length: 12 },
      () =>
        `__Host-replica-preview-challenge-${randomUUID()}=${randomBytes(32).toString("base64url")}`,
    ).join("; ")

    const response = await request(address.begin, {
      method: "POST",
      headers: { ...formHeaders, cookie: pending },
      body: new URLSearchParams({
        intent: proof.start(address, buildId, digest("session"), new Date()),
      }).toString(),
    })

    expect(response.status).toBe(429)
    expect(response.headers["set-cookie"]).toBeUndefined()
  })

  it.each([
    {
      source: "a prototype navigation",
      site: "same-origin",
      reason: "access cookie is missing",
      ended: false,
    },
    {
      source: "a prototype navigation",
      site: "same-origin",
      reason: "Hub reports the session ended",
      ended: true,
    },
    {
      source: "a reload, typed address or bookmark",
      site: "none",
      reason: "access cookie is missing",
      ended: false,
    },
    {
      source: "a reload, typed address or bookmark",
      site: "none",
      reason: "Hub reports the session ended",
      ended: true,
    },
  ])("silently renews $source to its route and query when the $reason", async ({ site, ended }) => {
    const { request, exchangeTicket, signIn, exchange, authorizeFile } = await startReader()
    const { cookie, marker, browser } = await signIn()
    if (ended) authorizeFile.mockResolvedValueOnce("session-ended")
    const page = "/checkout/?step=2"

    const navigation = await request(`${address.mount}${page.slice(1)}`, {
      headers: {
        cookie: ended ? pairs(cookie, marker, browser) : pairs(marker, browser),
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": site,
      },
    })

    expect(navigation.status).toBe(200)
    const token = formValue(
      navigation.body,
      `${settings.hubOrigin}${address.launchReturn}`,
      "resume",
    )!
    const resume = proof.readResume(token, address)!
    expect(resume).toMatchObject({ buildId, page })
    const resumeCookie = navigation.headers["set-cookie"]![0]!
    expect(resumeCookie).toMatch(new RegExp(`^__Host-replica-preview-resume-${resume.id}=`))
    expect(resumeCookie).toMatch(/;\s*SameSite=Lax\b/i)
    expect(resume.challenge).toBe(digest(cookieValue(resumeCookie).split(".")[0]!))

    const grant = randomBytes(32).toString("base64url")
    const renewed = await exchangeTicket(
      `${resume.id}.${grant}`,
      cookiePair(resumeCookie),
      address,
      token,
    )

    expect(renewed.status).toBe(303)
    expect(renewed.headers.location).toBe(`${address.mount}${page.slice(1)}`)
    expect(exchange).toHaveBeenLastCalledWith(grant, address, resume.challenge)
  })

  it("renews a long route whose query a start page would refuse, keeping it out of the cookie", async () => {
    const { request, exchangeTicket, signIn } = await startReader()
    const { marker, browser } = await signIn()
    const page = `/search/${"p".repeat(1500)}?q=C%3A%5CUsers&note=a%0Ab&controls=${"x".repeat(1900)}`

    const navigation = await request(`${address.mount}${page.slice(1)}`, {
      headers: { ...navigationHeaders(marker, browser), "sec-fetch-site": "none" },
    })

    expect(navigation.status).toBe(200)
    const token = formValue(
      navigation.body,
      `${settings.hubOrigin}${address.launchReturn}`,
      "resume",
    )!
    const resume = proof.readResume(token, address)!
    expect(resume.page).toBe(page)
    const resumeCookie = navigation.headers["set-cookie"]![0]!
    expect(cookieValue(resumeCookie)).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const renewed = await exchangeTicket(
      `${resume.id}.${randomBytes(32).toString("base64url")}`,
      cookiePair(resumeCookie),
      address,
      token,
    )
    expect(renewed.status).toBe(303)
    expect(renewed.headers.location).toBe(`${address.mount}${page.slice(1)}`)
  })

  it("does not exchange a renewal without its own signed state from Hub", async () => {
    const { request, exchangeTicket, signIn, exchange } = await startReader()
    const { marker, browser } = await signIn()
    async function renewal() {
      const navigation = await request(address.mount, {
        headers: navigationHeaders(marker, browser),
      })
      const token = formValue(
        navigation.body,
        `${settings.hubOrigin}${address.launchReturn}`,
        "resume",
      )!
      return { token, cookie: cookiePair(navigation.headers["set-cookie"]![0]!) }
    }
    const first = await renewal()
    const second = await renewal()
    const { id } = proof.readResume(first.token, address)!
    const ticket = `${id}.${randomBytes(32).toString("base64url")}`
    exchange.mockClear()

    for (const resume of [undefined, second.token])
      expect((await exchangeTicket(ticket, first.cookie, address, resume)).status).toBe(404)
    expect(exchange).not.toHaveBeenCalled()
  })

  it("does not accept a launch route on a renewal", async () => {
    const { request, signIn, exchange } = await startReader()
    const { marker, browser } = await signIn()
    const navigation = await request(address.mount, { headers: navigationHeaders(marker, browser) })
    const token = formValue(
      navigation.body,
      `${settings.hubOrigin}${address.launchReturn}`,
      "resume",
    )!
    const { id } = proof.readResume(token, address)!
    exchange.mockClear()

    const renewed = await request(address.exchange, {
      method: "POST",
      headers: {
        ...formHeaders,
        cookie: pairs(navigation.headers["set-cookie"]![0]!, browser),
      },
      body: new URLSearchParams({
        grant: `${id}.${randomBytes(32).toString("base64url")}`,
        page: "/elsewhere",
        resume: token,
      }).toString(),
    })

    expect(renewed.status).toBe(404)
    expect(exchange).not.toHaveBeenCalled()
  })

  it("does not exchange a renewal after its signed Reader deadline", async () => {
    const { request, exchangeTicket, signIn, exchange } = await startReader()
    const { marker, browser } = await signIn()
    const navigation = await request(address.mount, {
      headers: {
        cookie: pairs(marker, browser),
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": "same-origin",
      },
    })
    const token = formValue(
      navigation.body,
      `${settings.hubOrigin}${address.launchReturn}`,
      "resume",
    )!
    const { id, expiresAt } = proof.readResume(token, address)!
    exchange.mockClear()
    vi.spyOn(Date, "now").mockReturnValue(expiresAt.getTime())

    const renewed = await exchangeTicket(
      `${id}.${randomBytes(32).toString("base64url")}`,
      cookiePair(navigation.headers["set-cookie"]![0]!),
      address,
      token,
    )

    expect(renewed.status).toBe(404)
    expect(exchange).not.toHaveBeenCalled()
  })

  it("does not open a renewal whose signed state expires while Hub exchanges it", async () => {
    const { request, exchangeTicket, signIn, exchange, access } = await startReader()
    const { marker, browser } = await signIn()
    const navigation = await request(address.mount, { headers: navigationHeaders(marker, browser) })
    const token = formValue(
      navigation.body,
      `${settings.hubOrigin}${address.launchReturn}`,
      "resume",
    )!
    const { id, expiresAt } = proof.readResume(token, address)!
    exchange.mockImplementationOnce(() => {
      vi.spyOn(Date, "now").mockReturnValue(expiresAt.getTime())
      return Promise.resolve({ access, startPage: "/", buildId })
    })

    const renewed = await exchangeTicket(
      `${id}.${randomBytes(32).toString("base64url")}`,
      cookiePair(navigation.headers["set-cookie"]![0]!),
      address,
      token,
    )

    expect(exchange).toHaveBeenCalled()
    expect(renewed.status).toBe(404)
    expect(renewed.headers["set-cookie"]).toBeUndefined()
  })

  it("limits pending renewals in one browser", async () => {
    const { request, signIn } = await startReader()
    const { marker, browser } = await signIn()
    const pending = [randomUUID(), randomUUID()].map(
      (id) => `__Host-replica-preview-resume-${id}=pending`,
    )

    const response = await request(address.mount, {
      headers: {
        ...navigationHeaders(marker, browser),
        cookie: [pairs(marker, browser), ...pending].join("; "),
      },
    })

    expect(response.status).toBe(404)
    expect(response.headers["set-cookie"]).toBeUndefined()
  })

  it("does not renew into a different Build than the one this browser opened", async () => {
    const { request, exchangeTicket, signIn, exchange } = await startReader()
    const { marker, browser } = await signIn()
    const navigation = await request(address.mount, {
      headers: {
        cookie: pairs(marker, browser),
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": "same-origin",
      },
    })
    const token = formValue(
      navigation.body,
      `${settings.hubOrigin}${address.launchReturn}`,
      "resume",
    )!
    const { id } = proof.readResume(token, address)!
    exchange.mockResolvedValueOnce({
      access: randomBytes(32).toString("base64url"),
      startPage: "/",
      buildId: randomUUID(),
    })

    const renewed = await exchangeTicket(
      `${id}.${randomBytes(32).toString("base64url")}`,
      cookiePair(navigation.headers["set-cookie"]![0]!),
      address,
      token,
    )

    expect(renewed.status).toBe(404)
    expect(renewed.headers["set-cookie"]).toBeUndefined()
  })

  it.each([
    { reason: "an outside navigation", site: "cross-site", destination: "document" },
    { reason: "a same-site navigation", site: "same-site", destination: "document" },
    { reason: "a navigation without Fetch Metadata", site: undefined, destination: "document" },
    { reason: "a request without its destination", site: "none", destination: undefined },
    { reason: "an asset request", site: "same-origin", destination: "style" },
    { reason: "a user-initiated asset request", site: "none", destination: "style" },
    { reason: "a user-initiated frame", site: "none", destination: "iframe", inline: true },
    { reason: "a frame outside inline playback", site: "same-origin", destination: "iframe" },
    {
      reason: "a same-site top-level navigation during inline playback",
      site: "same-site",
      destination: "document",
      inline: true,
    },
    { reason: "a cross-site frame", site: "cross-site", destination: "iframe", inline: true },
    {
      reason: "a same-site frame request that is not a navigation",
      site: "same-site",
      destination: "iframe",
      inline: true,
      mode: "no-cors",
    },
    {
      reason: "a same-site frame HEAD request",
      site: "same-site",
      destination: "iframe",
      inline: true,
      method: "HEAD",
    },
    {
      reason: "a same-site frame outside inline playback",
      site: "same-site",
      destination: "iframe",
    },
    {
      reason: "a user-initiated HEAD request",
      site: "none",
      destination: "document",
      method: "HEAD",
    },
    {
      reason: "a Build this browser never opened",
      site: "none",
      destination: "document",
      marker: false,
    },
  ])(
    "does not renew or show an interstitial for $reason",
    async ({ site, destination, marker = true, inline = false, method, mode = "navigate" }) => {
      const { request, signIn, authorizeFile } = await startReader("/", inline)
      const { marker: markerCookie, browser } = await signIn()

      const response = await request(address.mount, {
        method,
        headers: {
          ...(marker ? { cookie: pairs(markerCookie, browser) } : {}),
          ...(destination ? { "sec-fetch-dest": destination } : {}),
          "sec-fetch-mode": mode,
          ...(site ? { "sec-fetch-site": site } : {}),
        },
      })

      expect(response.status).toBe(404)
      expect(response.body).not.toContain("<form")
      expect(response.body).not.toContain(settings.hubOrigin)
      expect(response.headers["set-cookie"]).toBeUndefined()
      expect(authorizeFile).not.toHaveBeenCalled()
    },
  )

  it.each([
    { condition: "access is revoked", unavailable: false, status: 404 },
    { condition: "the authority fails", unavailable: true, status: 503 },
  ])("returns no preview bytes or 304 when $condition", async ({ unavailable, status }) => {
    const { request, signIn, authorizeFile, readArtifact } = await startReader()
    const { cookie, browser } = await signIn()
    if (unavailable) authorizeFile.mockRejectedValueOnce(new Error("synthetic authority outage"))
    else authorizeFile.mockResolvedValueOnce(null)

    const response = await request(assetPath, {
      headers: { cookie: pairs(cookie, browser), "if-none-match": "*" },
    })

    expect(response.status).toBe(status)
    expect(response.headers["cache-control"]).toContain("no-store")
    expect(response.body).not.toContain(fixtureBytes.toString())
    expect(readArtifact).not.toHaveBeenCalled()
    expect(authorizeFile).toHaveBeenCalledOnce()
  })

  it("only begins handoff on the configured HTTPS Reader host", async () => {
    const { request } = await startReader()

    for (const [name, value] of [
      ["x-forwarded-proto", "http"],
      ["host", new URL(settings.hubOrigin).host],
    ] as const) {
      const response = await request(address.begin, {
        method: "POST",
        headers: { ...formHeaders, [name]: value },
        body: new URLSearchParams({
          intent: proof.start(address, buildId, digest("session"), new Date()),
        }).toString(),
      })

      expect(response.status).toBe(404)
      expect(response.headers.location).toBeUndefined()
      expect(response.headers["set-cookie"]).toBeUndefined()
    }
  })
})
