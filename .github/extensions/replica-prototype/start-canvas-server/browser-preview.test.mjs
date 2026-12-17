import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { createCanvasContext } from "../create-canvas-context/index.mjs"
import { startMissingPrototypeServer } from "../start-missing-prototype-server/index.mjs"
import { withContext } from "../test-support/with-context/index.mjs"
import { startCanvasServer } from "./index.mjs"

function rendererConfig(html) {
  const config = html.match(/window\.__REPLICA_CANVAS__\s*=\s*(\{[^\n]+\});\s*<\/script>/)
  assert.ok(config, "The page includes renderer configuration")
  return JSON.parse(config[1])
}

async function openPreview(canvas, token, body) {
  return fetch(new URL("/api/prototype/open", canvas.url), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "X-Replica-Canvas-Token": token } : {}),
    },
    body: JSON.stringify(body),
  })
}

async function followLaunch(launchUrl) {
  const handoff = await fetch(launchUrl, { redirect: "manual" })
  assert.equal(handoff.status, 200)
  assert.match(handoff.headers.get("content-type") ?? "", /^text\/html\b/)
  assert.match(handoff.headers.get("cache-control") ?? "", /\bno-store\b/)
  assert.equal(handoff.headers.get("location"), null)
  const html = await handoff.text()
  const replace = html.matchAll(/window\.location\.replace\(\s*("(?:[^"\\]|\\.)*")\s*\)/g)
  const calls = [...replace]
  assert.equal(calls.length, 1)
  const relative = JSON.parse(calls[0][1])
  assert.match(relative, /^\/browser\?/)
  return { url: new URL(relative, launchUrl), html }
}

async function withBrowserCanvas(run, launch = () => ({ ok: true })) {
  await withContext(async (context) => {
    const launched = []
    const canvas = await startCanvasServer(
      context,
      { send: assert.fail },
      {
        openBrowser: async (url) => {
          launched.push(url)
          return launch()
        },
      },
    )
    try {
      const { token, previewUrl } = rendererConfig(await (await fetch(canvas.url)).text())
      await run({ context, canvas, launched, token, previewUrl })
    } finally {
      await canvas.close()
    }
  })
}

describe("browser prototype preview", () => {
  it("opens a preview-only browser after a server is selected", async () => {
    await withContext(async (context) => {
      const missingContext = await createCanvasContext({
        repositoryPath: context.repositoryPath,
        sessionWorkspacePath: context.sessionWorkspacePath,
      })
      const candidate = { url: context.normalizedUrl, command: "node", pid: 123 }
      const launched = []
      let canvas
      const serverConnection = await startMissingPrototypeServer({
        discover: async () => ({ servers: [candidate], warnings: [] }),
        connect: async (url) => {
          assert.equal(url, candidate.url)
          await canvas.setContext(context)
          serverConnection.connect(canvas.url)
        },
      })
      try {
        canvas = await startCanvasServer(
          missingContext,
          { send: assert.fail },
          {
            serverConnection,
            openBrowser: async (url) => {
              launched.push(url)
              return { ok: true }
            },
          },
        )
        const shell = await fetch(canvas.url)
        assert.equal(shell.status, 200)
        const { token, prototypeUrl } = rendererConfig(await shell.text())
        assert.ok(token)
        assert.equal(prototypeUrl, null)

        const target = new URL("/next?view=tiles#selected", candidate.url)
        const body = { url: target.href }
        assert.equal((await openPreview(canvas, token, body)).status, 409)
        assert.equal(launched.length, 0)

        const connect = await fetch(new URL("/api/server/connect", canvas.url), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Replica-Canvas-Token": token },
          body: JSON.stringify({ url: candidate.url }),
        })
        assert.equal(connect.status, 200)
        assert.equal((await connect.json()).connected, true)
        const { previewUrl } = rendererConfig(await (await fetch(canvas.url)).text())
        assert.equal((await openPreview(canvas, token, body)).status, 200)
        assert.equal(launched.length, 1)

        const { url, html: handoff } = await followLaunch(launched[0])
        const canvasDocument = new URL(canvas.url).searchParams.get("document")
        const browserDocument = url.searchParams.get("document")
        assert.ok(browserDocument)
        assert.notEqual(browserDocument, canvasDocument)
        const page = await fetch(url)
        assert.equal(page.status, 200)
        const html = await page.text()
        const browser = rendererConfig(html)
        assert.equal(browser.surface, "browser")
        assert.equal(browser.prototypeUrl, target.href)
        assert.equal(new URL(browser.previewUrl).origin, new URL(previewUrl).origin)
        assert.ok(!Object.hasOwn(browser, "token"))
        for (const credential of [token, canvasDocument]) {
          assert.ok(!handoff.includes(credential))
          assert.ok(!html.includes(credential))
        }
        const state = await fetch(new URL("/api/state", url), {
          headers: { "X-Replica-Canvas-Token": browserDocument },
        })
        assert.equal(state.status, 403)
      } finally {
        await Promise.all([canvas?.close(), serverConnection.close()])
      }
    })
  })

  it("uses a short browser launch even when an escaped route and Unicode title reach their limits", async () => {
    await withBrowserCanvas(async ({ context, canvas, launched, token, previewUrl }) => {
      const target = new URL("/settings?layout=compact#details", context.normalizedUrl)
      target.searchParams.set("rc.page.title", JSON.stringify("A & B — 🧪"))
      const payloadSize = 14_000 - target.href.length - "&payload=".length
      const escapedQuery = "%26======"
      const payload =
        escapedQuery.repeat(Math.floor(payloadSize / escapedQuery.length)) +
        "=".repeat(payloadSize % escapedQuery.length)
      target.search += `&payload=${payload}`
      assert.equal(target.href.length, 14_000)
      assert.ok(encodeURIComponent(target.href).length > 32_767)
      const titlePrefix = 'Research &lt; </title></script> "draft" '
      const name = titlePrefix + "🧪".repeat(255 - [...titlePrefix].length)

      assert.equal((await openPreview(canvas, token, { url: target.href, name })).status, 200)
      assert.equal(launched.length, 1)
      assert.ok(launched[0].length < 256)
      const launchUrl = new URL(launched[0])
      assert.equal(launchUrl.origin, new URL(canvas.url).origin)
      assert.equal(launchUrl.pathname, "/browser")
      assert.deepEqual([...launchUrl.searchParams.keys()], ["launch"])
      assert.ok(launchUrl.searchParams.get("launch"))

      const { url } = await followLaunch(launchUrl)
      assert.equal(url.searchParams.get("url"), target.href)
      assert.equal(url.searchParams.get("name"), name)
      assert.ok(url.searchParams.get("document"))
      assert.equal(url.searchParams.has("launch"), false)

      for (let reload = 0; reload < 2; reload++) {
        const page = await fetch(url)
        assert.equal(page.status, 200)
        const html = await page.text()
        const browser = rendererConfig(html)
        assert.equal(browser.surface, "browser")
        assert.equal(browser.name, name)
        assert.doesNotMatch(html, /<\/title><\/script>/)
        const title = html.match(/<title>([^<]*)<\/title>/)?.[1]
        assert.ok(title, "The page title contains escaped text")
        const entities = { amp: "&", lt: "<", gt: ">", quot: '"' }
        assert.equal(
          title.replace(/&(amp|lt|gt|quot);/g, (_, entity) => entities[entity]),
          name,
        )
        assert.equal(browser.prototypeUrl, target.href)
        const proxy = new URL(browser.previewUrl)
        assert.equal(proxy.origin, new URL(previewUrl).origin)
        assert.equal(proxy.pathname, target.pathname)
        assert.equal(proxy.search, target.search)
        assert.equal(proxy.hash, target.hash)
      }
    })
  })

  it("uses the handoff once and reloads a changed same-origin address without canvas authority", async () => {
    await withBrowserCanvas(async ({ context, canvas, launched, token }) => {
      const target = new URL("/settings?view=list#account", context.normalizedUrl)
      const body = { url: target.href.replace(target.origin, target.origin.toUpperCase()) }
      assert.equal((await openPreview(canvas, undefined, body)).status, 403)
      assert.equal(launched.length, 0)
      assert.equal((await openPreview(canvas, token, body)).status, 200)

      const wrongLaunch = new URL(launched[0])
      const launch = wrongLaunch.searchParams.get("launch")
      assert.ok(launch)
      wrongLaunch.searchParams.set("launch", (launch.startsWith("A") ? "B" : "A") + launch.slice(1))
      assert.equal((await fetch(wrongLaunch)).status, 403)
      const { url, html: handoff } = await followLaunch(launched[0])
      assert.equal((await fetch(launched[0])).status, 403)
      assert.equal(url.searchParams.get("url"), target.href)
      assert.equal(url.searchParams.get("name"), "Demo")

      const canvasDocument = new URL(canvas.url).searchParams.get("document")
      const browserDocument = url.searchParams.get("document")
      assert.ok(browserDocument)
      assert.notEqual(browserDocument, token)
      assert.notEqual(browserDocument, canvasDocument)
      assert.ok(!handoff.includes(token))
      assert.ok(!handoff.includes(canvasDocument))

      const wrongDocument = new URL(url)
      wrongDocument.searchParams.set("document", canvasDocument)
      assert.equal((await fetch(wrongDocument)).status, 403)
      const canvasPage = new URL("/", url)
      canvasPage.searchParams.set("document", browserDocument)
      assert.equal((await fetch(canvasPage)).status, 403)

      const changed = new URL("/next?filter=a%20b#selection", target)
      changed.searchParams.set("rc.page.title", JSON.stringify("Edited & saved"))
      url.searchParams.set("url", changed.href)
      for (let reload = 0; reload < 2; reload++) {
        const page = await fetch(url)
        assert.equal(page.status, 200)
        const html = await page.text()
        const browser = rendererConfig(html)
        assert.equal(browser.name, "Demo")
        assert.equal(browser.prototypeUrl, changed.href)
        assert.ok(!Object.hasOwn(browser, "token"))
        assert.ok(!html.includes(token))
        assert.ok(!html.includes(canvasDocument))
      }

      for (const [path, method] of [
        ["/start", "POST"],
        ["/api/prototype/open", "POST"],
        ["/api/publish", "POST"],
        ["/api/hub/status", "GET"],
        ["/api/state", "GET"],
      ]) {
        for (const headers of [{}, { "X-Replica-Canvas-Token": browserDocument }]) {
          const denied = await fetch(new URL(path, url), { method, headers })
          assert.equal(denied.status, 403, `${method} ${path} requires canvas authority`)
        }
      }
      assert.equal(launched.length, 1)
    })
  })

  it("rejects malformed or oversized addresses and titles before launching or rendering", async () => {
    await withBrowserCanvas(async ({ context, canvas, launched, token }) => {
      const url = context.normalizedUrl
      const payload = `${url}?payload=`
      const oversized = payload + "a".repeat(14_001 - payload.length)
      for (const body of [
        { url: "not an address" },
        { url, name: 7 },
        { url, name: "🧪".repeat(256) },
      ]) {
        assert.equal((await openPreview(canvas, token, body)).status, 422)
      }
      const tooLong = await openPreview(canvas, token, { url: oversized })
      assert.equal(tooLong.status, 422)
      assert.match((await tooLong.json()).error, /too long/i)
      assert.equal(launched.length, 0)

      assert.equal((await openPreview(canvas, token, { url })).status, 200)
      const { url: wrapper } = await followLaunch(launched[0])
      for (const target of [
        "http://localhost:3001/",
        "http://someone@localhost:3000/",
        "not an address",
        oversized,
      ]) {
        wrapper.searchParams.set("url", target)
        assert.equal((await fetch(wrapper)).status, 422)
      }
    })
  })

  it("uses the generic browser title when the canvas name is absent or invalid for the browser", async () => {
    await withBrowserCanvas(async ({ context, canvas, launched, token }) => {
      const prototypeUrl = context.normalizedUrl
      const invalidTitle = "Design\tReview"
      for (const name of [undefined, invalidTitle]) {
        const selected = await createCanvasContext({
          prototypeUrl,
          name,
          repositoryPath: context.repositoryPath,
          sessionWorkspacePath: context.sessionWorkspacePath,
        })
        await canvas.setContext(selected)
        if (name) {
          assert.equal(rendererConfig(await (await fetch(canvas.url)).text()).name, name)
          const launchCount = launched.length
          assert.equal((await openPreview(canvas, token, { url: prototypeUrl, name })).status, 422)
          assert.equal(launched.length, launchCount)
        }
        assert.equal((await openPreview(canvas, token, { url: prototypeUrl })).status, 200)
        const { url } = await followLaunch(launched.at(-1))
        const page = await fetch(url)
        assert.equal(page.status, 200)
        assert.match(await page.text(), /<title>Replica prototype<\/title>/)
      }
    })
  })

  it("expires an unused handoff at 60 seconds without expiring an opened page", async (t) => {
    await withBrowserCanvas(async ({ context, canvas, launched, token }) => {
      t.mock.timers.enable({ apis: ["Date"] })
      const body = { url: context.normalizedUrl }
      assert.equal((await openPreview(canvas, token, body)).status, 200)
      assert.equal((await openPreview(canvas, token, body)).status, 200)

      t.mock.timers.tick(59_999)
      const { url } = await followLaunch(launched[0])
      t.mock.timers.tick(1)
      assert.equal((await fetch(launched[1])).status, 403)
      assert.equal((await fetch(url)).status, 200)
    })
  })

  it("limits outstanding launches to 16 and releases completed, failed and expired slots", async (t) => {
    function launchSuccessfully() {
      return { ok: true }
    }
    let launch = launchSuccessfully
    await withBrowserCanvas(
      async ({ context, canvas, launched, token }) => {
        t.mock.timers.enable({ apis: ["Date"] })
        const body = { url: context.normalizedUrl }
        for (let count = 0; count < 15; count++) {
          assert.equal((await openPreview(canvas, token, body)).status, 200)
        }

        for (const fail of [
          () => ({ ok: false, error: "Browser unavailable." }),
          () => {
            throw new Error("Launcher interrupted.")
          },
        ]) {
          launch = fail
          assert.equal((await openPreview(canvas, token, body)).status, 502)
          assert.equal((await fetch(launched.at(-1))).status, 403)
        }

        launch = launchSuccessfully
        assert.equal((await openPreview(canvas, token, body)).status, 200)
        const launchCount = launched.length
        assert.equal((await openPreview(canvas, token, body)).status, 429)
        assert.equal(launched.length, launchCount)
        await followLaunch(launched[0])
        assert.equal((await openPreview(canvas, token, body)).status, 200)
        t.mock.timers.tick(60_000)
        assert.equal((await openPreview(canvas, token, body)).status, 200)
      },
      () => launch(),
    )
  })

  it("invalidates old launches and documents when the panel switches away and back", async () => {
    await withBrowserCanvas(async ({ context, canvas, launched, token }) => {
      const body = { url: context.normalizedUrl }
      assert.equal((await openPreview(canvas, token, body)).status, 200)
      const { url: oldWrapper } = await followLaunch(launched[0])
      assert.equal((await fetch(oldWrapper)).status, 200)
      assert.equal((await openPreview(canvas, token, body)).status, 200)
      const pending = launched[1]

      await canvas.setContext({ ...context, normalizedUrl: "http://localhost:3001/" })
      assert.equal((await fetch(oldWrapper)).status, 403)
      await canvas.setContext(context)
      assert.equal((await fetch(oldWrapper)).status, 403)
      assert.equal((await fetch(pending)).status, 403)
      assert.equal((await openPreview(canvas, token, body)).status, 200)
      const { url: newWrapper } = await followLaunch(launched[2])
      assert.equal((await fetch(newWrapper)).status, 200)
    })
  })
})
