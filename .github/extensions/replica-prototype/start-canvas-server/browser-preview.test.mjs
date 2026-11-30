import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { describe, it } from "node:test"

import { MAX_BROWSER_PREVIEW_URL_LENGTH } from "../agent-commands/index.mjs"
import { createCanvasContext, currentCanvasContext } from "../create-canvas-context/index.mjs"
import { startCanvasServer } from "./index.mjs"
import { withContext } from "../test-support/with-context/index.mjs"

function config(html) {
  return JSON.parse(html.match(/window\.__REPLICA_CANVAS__ = ([^;]+);/)[1])
}

function title(html) {
  const text = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
  assert.notEqual(text, undefined, "The page has a title")
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi,
    (_reference, decimal, hex, name) =>
      decimal
        ? String.fromCodePoint(Number(decimal))
        : hex
          ? String.fromCodePoint(Number.parseInt(hex, 16))
          : named[name.toLowerCase()],
  )
}

describe("browser prototype preview", () => {
  it("opens the requested route and settings in a wrapper without granting canvas authority", async () => {
    await withContext(async (context) => {
      const launched = []
      const canvas = await startCanvasServer(
        context,
        { send: assert.fail },
        {
          openBrowser: async (url) => {
            launched.push(url)
            return { ok: true }
          },
        },
      )
      try {
        const canvasHtml = await (await fetch(canvas.url)).text()
        const canvasConfig = config(canvasHtml)
        const target = new URL("/settings?view=compact#details", context.normalizedUrl)
        target.searchParams.set("rc.page.title", JSON.stringify("A & B"))
        const response = await fetch(new URL("/api/prototype/open", canvas.url), {
          method: "POST",
          headers: { "X-Replica-Canvas-Token": canvasConfig.token },
          body: JSON.stringify({ url: target.href }),
        })
        assert.equal(response.status, 200)
        assert.equal(launched.length, 1)
        const wrapper = new URL(launched[0])
        assert.equal(wrapper.origin, new URL(canvas.url).origin)
        assert.equal(wrapper.pathname, "/browser")
        assert.equal(wrapper.searchParams.get("url"), target.href)
        const document = wrapper.searchParams.get("document")
        assert.ok(document)
        assert.notEqual(document, canvasConfig.token)
        assert.notEqual(document, new URL(canvas.url).searchParams.get("document"))
        const page = await fetch(wrapper)
        assert.equal(page.status, 200)
        const html = await page.text()
        const browserConfig = config(html)
        assert.equal(browserConfig.surface, "browser")
        assert.equal(browserConfig.prototypeUrl, target.href)
        assert.equal(browserConfig.name, context.name)
        assert.equal("token" in browserConfig, false)
        assert.equal(html.includes(canvasConfig.token), false)
        const preview = new URL(browserConfig.previewUrl)
        assert.notEqual(preview.origin, target.origin)

        const canvasDocument = new URL("/", canvas.url)
        canvasDocument.searchParams.set("document", document)
        assert.equal((await fetch(canvasDocument)).status, 403)
        for (const [route, method] of [
          ["/api/prototype/open", "POST"],
          ["/api/publish/prepare", "POST"],
          ["/api/improvement-notes", "GET"],
          ["/api/agent/next", "GET"],
        ]) {
          for (const headers of [{}, { "X-Replica-Canvas-Token": document }]) {
            const denied = await fetch(new URL(route, wrapper), {
              method,
              headers,
              ...(method === "POST" ? { body: JSON.stringify({ url: target.href }) } : {}),
            })
            assert.equal(denied.status, 403, `${method} ${route} requires canvas authority`)
          }
        }
        assert.equal(launched.length, 1)
        assert.equal((await fetch(canvas.url)).status, 200)
        assert.equal(title(canvasHtml), "Demo · Replica")
        assert.equal(title(html), "Demo")
      } finally {
        await canvas.close()
      }
    })
  })

  it("keeps each launched Hub name through reloads and option edits", async () => {
    await withContext(async (context) => {
      const launched = []
      const canvas = await startCanvasServer(
        context,
        { send: assert.fail },
        {
          openBrowser: async (url) => {
            launched.push(url)
            return { ok: true }
          },
        },
      )
      try {
        const { token } = config(await (await fetch(canvas.url)).text())
        async function open(name) {
          const response = await fetch(new URL("/api/prototype/open", canvas.url), {
            method: "POST",
            headers: { "X-Replica-Canvas-Token": token },
            body: JSON.stringify({ url: context.normalizedUrl, name }),
          })
          assert.equal(response.status, 200)
          return new URL(launched.at(-1))
        }

        const first = await open("Hub prototype")
        const firstPage = await fetch(first)
        assert.equal(firstPage.status, 200)
        const firstHtml = await firstPage.text()
        assert.equal(title(firstHtml), "Hub prototype")
        assert.equal(firstHtml.includes(token), false)
        assert.equal("token" in config(firstHtml), false)

        const second = await open("Renamed Hub prototype")
        assert.equal(title(await (await fetch(second)).text()), "Renamed Hub prototype")

        const updated = new URL("/next?view=list#item", context.normalizedUrl)
        updated.searchParams.set("rc.page.title", JSON.stringify("Edited & saved"))
        first.searchParams.set("url", updated.href)
        for (let reload = 0; reload < 2; reload++) {
          const response = await fetch(first)
          assert.equal(response.status, 200)
          const html = await response.text()
          assert.equal(title(html), "Hub prototype")
          assert.equal(config(html).prototypeUrl, updated.href)
        }
      } finally {
        await canvas.close()
      }
    })
  })

  for (const source of ["Hub", "canvas"]) {
    it(`renders a ${source} name with HTML metacharacters safely as the browser title`, async () => {
      await withContext(async (fixture) => {
        const name = `R&D </title></script><script>window.compromised=true</script> "quoted" and 'saved'`
        const context =
          source === "canvas"
            ? await createCanvasContext({
                prototypeUrl: fixture.normalizedUrl,
                name,
                sessionWorkspacePath: fixture.sessionWorkspacePath,
                repositoryPath: fixture.repositoryPath,
              })
            : fixture
        let launched
        const canvas = await startCanvasServer(
          context,
          { send: assert.fail },
          {
            openBrowser: async (url) => {
              launched = url
              return { ok: true }
            },
          },
        )
        try {
          const { token } = config(await (await fetch(canvas.url)).text())
          const response = await fetch(new URL("/api/prototype/open", canvas.url), {
            method: "POST",
            headers: { "X-Replica-Canvas-Token": token },
            body: JSON.stringify({
              url: context.normalizedUrl,
              ...(source === "Hub" ? { name } : {}),
            }),
          })
          assert.equal(response.status, 200)
          const page = await fetch(launched)
          assert.equal(page.status, 200)
          const html = await page.text()
          assert.equal(title(html), name)
          assert.equal(html.includes("<script>window.compromised=true</script>"), false)
        } finally {
          await canvas.close()
        }
      })
    })
  }

  it("opens and reloads a maximum-length address with a 255-character Unicode Hub name", async () => {
    await withContext(async (context) => {
      let launched
      const canvas = await startCanvasServer(
        context,
        { send: assert.fail },
        {
          openBrowser: async (url) => {
            launched = url
            return { ok: true }
          },
        },
      )
      try {
        const { token } = config(await (await fetch(canvas.url)).text())
        const name = "🧪".repeat(255)
        const target = new URL("/settings?view=compact#details", context.normalizedUrl)
        target.searchParams.set("rc.page.title", JSON.stringify("A"))
        target.searchParams.set("padding", "")
        target.searchParams.set(
          "padding",
          "x".repeat(MAX_BROWSER_PREVIEW_URL_LENGTH - target.href.length),
        )
        assert.equal(target.href.length, MAX_BROWSER_PREVIEW_URL_LENGTH)
        const response = await fetch(new URL("/api/prototype/open", canvas.url), {
          method: "POST",
          headers: { "X-Replica-Canvas-Token": token },
          body: JSON.stringify({ url: target.href, name }),
        })
        assert.equal(response.status, 200)
        const wrapper = new URL(launched)
        const page = await fetch(wrapper)
        assert.equal(page.status, 200)
        assert.equal(title(await page.text()), name)

        target.searchParams.set("rc.page.title", JSON.stringify("B"))
        wrapper.searchParams.set("url", target.href)
        const reload = await fetch(wrapper)
        assert.equal(reload.status, 200)
        const html = await reload.text()
        assert.equal(title(html), name)
        assert.equal(config(html).prototypeUrl, target.href)
        assert.equal(html.includes(token), false)
      } finally {
        await canvas.close()
      }
    })
  })

  it("rejects oversized or malformed names without granting browser-only launch access", async () => {
    await withContext(async (context) => {
      const launched = []
      const canvas = await startCanvasServer(
        context,
        { send: assert.fail },
        {
          openBrowser: async (url) => {
            launched.push(url)
            return { ok: true }
          },
        },
      )
      try {
        const { token } = config(await (await fetch(canvas.url)).text())
        const endpoint = new URL("/api/prototype/open", canvas.url)
        function open(capability, name) {
          return fetch(endpoint, {
            method: "POST",
            headers: { "X-Replica-Canvas-Token": capability },
            body: JSON.stringify({ url: context.normalizedUrl, name }),
          })
        }
        assert.equal((await open(token, "Saved Hub name")).status, 200)
        const browserCapability = new URL(launched[0]).searchParams.get("document")
        assert.ok(browserCapability)
        for (const [label, name] of [
          ["too many characters", "🧪".repeat(256)],
          ["non-string input", { text: "not a name" }],
          ["unpaired high surrogate", "\ud800"],
          ["unpaired low surrogate", "\udc00"],
        ]) {
          assert.equal((await open(browserCapability, name)).status, 403, label)
          assert.equal((await open(token, name)).status, 422, label)
        }
        assert.equal(launched.length, 1)
      } finally {
        await canvas.close()
      }
    })
  })

  for (const [scenario, prototypeUrl, name, expected] of [
    ["an unnamed IPv6 host", "http://[::1]:3000/", undefined, "Replica prototype"],
    ["an unnamed localhost host", "http://localhost:3000/", undefined, "Replica prototype"],
    ["an explicit name equal to the host", "http://localhost:3000/", "localhost", "localhost"],
  ]) {
    it(`uses the correct title for ${scenario}, including after a checkout change`, async () => {
      await withContext(async (fixture) => {
        const context = await createCanvasContext({
          prototypeUrl,
          ...(name === undefined ? {} : { name }),
          sessionWorkspacePath: fixture.sessionWorkspacePath,
          repositoryPath: fixture.repositoryPath,
        })
        let launched
        const canvas = await startCanvasServer(
          context,
          { send: assert.fail },
          {
            openBrowser: async (url) => {
              launched = url
              return { ok: true }
            },
          },
        )
        try {
          const { token } = config(await (await fetch(canvas.url)).text())
          async function openTitle() {
            const response = await fetch(new URL("/api/prototype/open", canvas.url), {
              method: "POST",
              headers: { "X-Replica-Canvas-Token": token },
              body: JSON.stringify({ url: prototypeUrl }),
            })
            assert.equal(response.status, 200)
            const page = await fetch(launched)
            assert.equal(page.status, 200)
            return title(await page.text())
          }

          assert.equal(await openTitle(), expected)
          execFileSync("git", ["checkout", "-qb", "feature/another"], {
            cwd: fixture.repositoryPath,
          })
          await canvas.setContext(await currentCanvasContext(context))
          assert.equal(await openTitle(), expected)
        } finally {
          await canvas.close()
        }
      })
    })
  }

  it("rejects missing or wrong browser capabilities and targets outside the original origin", async () => {
    await withContext(async (context) => {
      let launched
      const canvas = await startCanvasServer(
        context,
        { send: assert.fail },
        {
          openBrowser: async (url) => {
            launched = url
            return { ok: true }
          },
        },
      )
      try {
        const { token } = config(await (await fetch(canvas.url)).text())
        await fetch(new URL("/api/prototype/open", canvas.url), {
          method: "POST",
          headers: { "X-Replica-Canvas-Token": token },
          body: JSON.stringify({ url: context.normalizedUrl }),
        })
        const wrapper = new URL(launched)
        for (const document of [
          null,
          "wrong",
          token,
          new URL(canvas.url).searchParams.get("document"),
        ]) {
          const request = new URL(wrapper)
          if (document === null) request.searchParams.delete("document")
          else request.searchParams.set("document", document)
          assert.equal((await fetch(request)).status, 403)
        }
        const duplicateDocument = new URL(wrapper)
        duplicateDocument.searchParams.append("document", wrapper.searchParams.get("document"))
        assert.equal((await fetch(duplicateDocument)).status, 403)
        const duplicateTarget = new URL(wrapper)
        duplicateTarget.searchParams.append("url", context.normalizedUrl)
        assert.equal((await fetch(duplicateTarget)).status, 422)
        for (const target of [
          "https://elsewhere.example/settings",
          new URL("/settings", config(await (await fetch(canvas.url)).text()).previewUrl).href,
          "http://someone:password@localhost:3000/settings",
          "javascript:alert(1)",
        ]) {
          const request = new URL(wrapper)
          request.searchParams.set("url", target)
          assert.equal((await fetch(request)).status, 422, target)
        }
        const missingTarget = new URL(wrapper)
        missingTarget.searchParams.delete("url")
        assert.equal((await fetch(missingTarget)).status, 422)
      } finally {
        await canvas.close()
      }
    })
  })

  it("opens and reloads a long saved-options target through the real HTTP request boundary", async () => {
    await withContext(async (context) => {
      const launched = []
      const prototype = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        response.end("<!doctype html><title>Prototype</title>")
      })
      await new Promise((resolve) => prototype.listen(0, "127.0.0.1", resolve))
      const prototypeUrl = `http://127.0.0.1:${prototype.address().port}/`
      const canvas = await startCanvasServer(
        context,
        { send: assert.fail },
        {
          openBrowser: async (url) => {
            launched.push(url)
            return { ok: true }
          },
        },
      )
      try {
        await canvas.setContext({ ...context, normalizedUrl: prototypeUrl })
        const { token } = config(await (await fetch(canvas.url)).text())
        function open(url) {
          return fetch(new URL("/api/prototype/open", canvas.url), {
            method: "POST",
            headers: { "X-Replica-Canvas-Token": token },
            body: JSON.stringify({ url }),
          })
        }
        assert.equal((await open(prototypeUrl)).status, 200)
        const target = new URL("/items#selected", prototypeUrl)
        target.searchParams.set("search", "x".repeat(7000))
        const controls = new URLSearchParams({
          "rc.page.title": JSON.stringify("&".repeat(2000)),
        })
        target.searchParams.set("rc.page.title", controls.get("rc.page.title"))
        target.searchParams.set("padding", "")
        target.searchParams.set(
          "padding",
          "x".repeat(MAX_BROWSER_PREVIEW_URL_LENGTH - target.href.length),
        )
        assert.equal(target.href.length, MAX_BROWSER_PREVIEW_URL_LENGTH)
        const oversizedTarget = new URL(prototypeUrl)
        oversizedTarget.searchParams.set("padding", "")
        oversizedTarget.searchParams.set(
          "padding",
          "x".repeat(MAX_BROWSER_PREVIEW_URL_LENGTH - oversizedTarget.href.length + 1),
        )
        assert.equal(oversizedTarget.href.length, MAX_BROWSER_PREVIEW_URL_LENGTH + 1)
        assert.equal((await open(oversizedTarget.href)).status, 422)
        const currentWrapper = new URL(launched[0])
        currentWrapper.searchParams.set("url", target.href)
        assert.ok(Buffer.byteLength(currentWrapper.pathname + currentWrapper.search) > 16384)

        const launch = await open(target.href)
        const reload = await fetch(currentWrapper)
        assert.deepEqual(
          { launch: launch.status, reload: reload.status },
          { launch: 200, reload: 200 },
        )
        const launchedWrapper = new URL(launched.at(-1))
        assert.equal(launchedWrapper.searchParams.get("url"), target.href)
        const browserConfig = config(await reload.text())
        assert.equal(browserConfig.prototypeUrl, target.href)
        const iframeUrl = new URL(`${target.pathname}${target.search}`, browserConfig.previewUrl)
        const iframe = await fetch(iframeUrl)
        assert.equal(iframe.status, 200)
        assert.match(await iframe.text(), /<title>Prototype<\/title>/)
        const reopened = await fetch(launchedWrapper)
        assert.equal(reopened.status, 200)
        assert.equal(config(await reopened.text()).prototypeUrl, target.href)
      } finally {
        await canvas.close()
        await new Promise((resolve) => prototype.close(resolve))
      }
    })
  })

  it("restores settings from the current wrapper target and invalidates it when upstream changes", async () => {
    await withContext(async (context) => {
      let launched
      let closed = false
      const canvas = await startCanvasServer(
        context,
        { send: assert.fail },
        {
          openBrowser: async (url) => {
            launched = url
            return { ok: true }
          },
        },
      )
      try {
        const { token } = config(await (await fetch(canvas.url)).text())
        await fetch(new URL("/api/prototype/open", canvas.url), {
          method: "POST",
          headers: { "X-Replica-Canvas-Token": token },
          body: JSON.stringify({ url: context.normalizedUrl }),
        })
        const wrapper = new URL(launched)
        const updated = new URL("/next?view=list#item", context.normalizedUrl)
        updated.searchParams.set("rc.page.title", JSON.stringify("Edited"))
        wrapper.searchParams.set("url", updated.href)
        for (let reload = 0; reload < 2; reload++) {
          const response = await fetch(wrapper)
          assert.equal(response.status, 200)
          assert.equal(config(await response.text()).prototypeUrl, updated.href)
        }
        await canvas.setContext({ ...context, normalizedUrl: "http://localhost:3001/" })
        assert.equal((await fetch(wrapper)).status, 422)
        await canvas.close()
        closed = true
        await assert.rejects(fetch(wrapper))
      } finally {
        if (!closed) await canvas.close()
      }
    })
  })
})
