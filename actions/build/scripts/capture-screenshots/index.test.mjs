import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import path from "node:path"
import { describe, it } from "node:test"

import pngjs from "pngjs"

import { temporaryDirectory } from "../../test/temporary-directory/index.mjs"

import { createPackage } from "../create-package/index.mjs"
import { MAX_SCREENSHOT_HEIGHT } from "../constants.mjs"

import { captureScreenshots } from "./index.mjs"

describe("captureScreenshots()", () => {
  it("blocks prototype WebSocket connections during capture", async () => {
    let connected = false
    const socketServer = createServer((socket) => {
      connected = true
      socket.destroy()
    })
    socketServer.listen(0, "127.0.0.1")
    await new Promise((resolve) => socketServer.once("listening", resolve))
    const address = socketServer.address()
    if (!address || typeof address === "string") throw new Error("Expected a TCP listener.")
    try {
      const root = await temporaryDirectory()
      const screenshots = await temporaryDirectory()
      await mkdir(path.join(root, "dist"))
      await writeFile(
        path.join(root, "dist/index.html"),
        '<!doctype html><body><script>new Worker("/worker.js")</script></body>',
      )
      await writeFile(
        path.join(root, "dist/worker.js"),
        `new WebSocket("ws://127.0.0.1:${address.port}")`,
      )

      await captureScreenshots(root, screenshots)

      assert.equal(connected, false)
    } finally {
      await new Promise((resolve, reject) =>
        socketServer.close((error) => (error ? reject(error) : resolve())),
      )
    }
  })

  it("captures and packages both color schemes at both widths for the root and templates", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    const output = path.join(await temporaryDirectory(), "package")
    await mkdir(path.join(root, "dist"))
    await mkdir(path.join(root, ".github"))
    await writeFile(
      path.join(root, "dist/index.html"),
      '<!doctype html><html><head><style>html,body{margin:0;background:white}main{height:1000px}@media(prefers-color-scheme:dark){html,body{background:black}main{height:1200px}}</style></head><body><main></main><script>if(location.pathname==="/settings")document.body.style.background=matchMedia("(prefers-color-scheme:dark)").matches?"blue":"red"</script></body></html>',
    )
    await writeFile(
      path.join(root, ".github/replica.json"),
      JSON.stringify({
        version: 1,
        templates: [
          {
            id: "settings",
            name: "Settings",
            category: "Configuration",
            description: "Edit settings.",
            path: "/settings",
          },
        ],
      }),
    )

    await captureScreenshots(root, screenshots)
    await createPackage(root, screenshots, output)

    for (const directory of ["", "templates/settings"]) {
      for (const [name, width] of [
        ["desktop", 1440],
        ["narrow", 390],
      ]) {
        for (const [suffix, height, color] of [
          ["", 1000, [255, 255, 255]],
          ["-dark", 1200, [0, 0, 0]],
        ]) {
          const filename = path.join(directory, `${name}${suffix}.png`)
          const captured = await readFile(path.join(screenshots, filename))
          const packaged = await readFile(path.join(output, "screenshots", filename))
          assert.deepEqual(packaged, captured)
          const image = pngjs.PNG.sync.read(packaged)
          assert.deepEqual([image.width, image.height], [width, height])
          const expectedColor = directory ? (suffix ? [0, 0, 255] : [255, 0, 0]) : color
          assert.deepEqual([...image.data.subarray(0, 3)], expectedColor)
        }
      }
    }
  })

  it("captures a mounted template route with Controls defaults under a same-origin script policy", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    const mount = "/previews/github/2001/4001/"
    await mkdir(path.join(root, "dist"))
    await mkdir(path.join(root, ".github"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="script-src 'self'"></head><body style="margin:0;background:blue"><input id="accent" type="color" value="#0000ff"><script src="${mount}app.js"></script></body></html>`,
    )
    await writeFile(
      path.join(root, "dist", "app.js"),
      `document.querySelector("input").addEventListener("input", (event) => {
        document.body.style.background = location.pathname === "${mount}settings/v2.0"
          ? event.target.value : "green"
      })`,
    )
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "accent",
            label: "Accent",
            type: "color",
            default: "#ff0000",
            binding: { type: "field", selector: "#accent" },
          },
        ],
      }),
    )
    await writeFile(
      path.join(root, ".github/replica.json"),
      JSON.stringify({
        version: 1,
        templates: [
          {
            id: "settings",
            name: "Settings",
            category: "Configuration",
            description: "Edit settings.",
            path: "/settings/v2.0",
          },
        ],
      }),
    )
    await captureScreenshots(root, screenshots, root, ".github/replica.json", mount)
    for (const name of ["desktop", "narrow", "desktop-dark", "narrow-dark"]) {
      const image = pngjs.PNG.sync.read(
        await readFile(path.join(screenshots, "templates/settings", `${name}.png`)),
      )
      const bottom = (image.height - 1) * image.width * 4
      assert.deepEqual([...image.data.subarray(bottom, bottom + 3)], [255, 0, 0])
    }
  })
  it("applies Controls defaults on a page whose policy allows only its inline script hash", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    const script =
      'document.querySelector("input").addEventListener("input", (event) => { document.body.style.background = event.target.value })'
    const hash = createHash("sha256").update(script).digest("base64")
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'"></head><body style="margin:0;background:blue"><input id="accent" type="color" value="#0000ff"><script>${script}</script></body></html>`,
    )
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "accent",
            label: "Accent",
            type: "color",
            default: "#ff0000",
            binding: { type: "field", selector: "#accent" },
          },
        ],
      }),
    )

    await captureScreenshots(root, screenshots)

    for (const name of ["desktop", "narrow", "desktop-dark", "narrow-dark"]) {
      const image = pngjs.PNG.sync.read(await readFile(path.join(screenshots, `${name}.png`)))
      const bottom = (image.height - 1) * image.width * 4
      assert.deepEqual([...image.data.subarray(bottom, bottom + 3)], [255, 0, 0])
    }
  })

  it("captures without Controls and warns once per route when the adapter cannot load", async (t) => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><body style="margin:0;background:blue"><script>HTMLHeadElement.prototype.appendChild = () => { throw new Error("Blocked") }</script></body>',
    )
    const messages = []
    t.mock.method(console, "log", (message) => messages.push(message))
    t.mock.method(console, "warn", (message) => messages.push(message))

    await captureScreenshots(root, screenshots)

    assert.equal(messages.length, 1)
    assert.match(messages[0], /Screenshot route \/ was captured without Controls because .*Blocked/)
    for (const name of ["desktop", "narrow", "desktop-dark", "narrow-dark"]) {
      const image = pngjs.PNG.sync.read(await readFile(path.join(screenshots, `${name}.png`)))
      assert.deepEqual([...image.data.subarray(0, 3)], [0, 0, 255])
    }
  })

  it("rejects a capture whose declared Controls defaults cannot load", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><body><input id="accent"><script>HTMLHeadElement.prototype.appendChild = () => { throw new Error("Blocked") }</script></body>',
    )
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "accent",
            label: "Accent",
            type: "text",
            default: "Default",
            binding: { type: "field", selector: "#accent" },
          },
        ],
      }),
    )

    await assert.rejects(
      captureScreenshots(root, screenshots),
      /Screenshot route \/ needs the defaults in controls.replica.json, but the Controls adapter could not load: .*Blocked/,
    )
    await assert.rejects(readFile(path.join(screenshots, "desktop.png")), { code: "ENOENT" })
  })

  it("captures a direct app-owned route without writing the declared Controls default", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await mkdir(path.join(root, ".github"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><body><script src="/app.js"></script></body>',
    )
    await writeFile(
      path.join(root, "dist", "app.js"),
      `let page = location.pathname === "/enterprise" ? "Enterprise" : "Personal"
      document.body.style.background = page === "Enterprise" ? "blue" : "green"
      window.pageOptions = {
        read: () => page,
        write(value) {
          page = value
          document.body.style.background = "red"
        },
      }`,
    )
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "navigation",
        controls: [
          {
            id: "page",
            label: "Page",
            type: "text",
            default: "Organization",
            binding: {
              type: "api",
              object: "pageOptions",
              read: "read",
              write: "write",
              pollMs: 250,
              initial: "app",
            },
          },
        ],
      }),
    )
    await writeFile(
      path.join(root, ".github", "replica.json"),
      JSON.stringify({
        version: 1,
        templates: [
          {
            id: "enterprise",
            name: "Enterprise",
            category: "Navigation",
            description: "Open Enterprise directly.",
            path: "/enterprise",
          },
        ],
      }),
    )

    await captureScreenshots(root, screenshots)

    const image = pngjs.PNG.sync.read(
      await readFile(path.join(screenshots, "templates", "enterprise", "desktop.png")),
    )
    assert.deepEqual([...image.data.subarray(0, 3)], [0, 0, 255])
  })

  it("fills both viewports for short root and template pages without Controls under a same-origin script policy", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await mkdir(path.join(root, ".github"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="script-src \'self\'"><title>Fixture</title><style>html,body{margin:0;height:100px}</style></head><body><main><h1>Replica</h1></main></body></html>',
    )
    await writeFile(
      path.join(root, ".github/replica.json"),
      JSON.stringify({
        version: 1,
        templates: [
          {
            id: "settings",
            name: "Settings",
            category: "Configuration",
            description: "Edit settings.",
            path: "/settings",
          },
        ],
      }),
    )

    await captureScreenshots(root, screenshots)

    for (const directory of ["", "templates/settings"]) {
      for (const [name, width, height] of [
        ["desktop", 1440, 900],
        ["narrow", 390, 844],
      ]) {
        for (const suffix of ["", "-dark"]) {
          const filename = path.join(directory, `${name}${suffix}.png`)
          const image = pngjs.PNG.sync.read(await readFile(path.join(screenshots, filename)))
          assert.deepEqual([image.width, image.height], [width, height], filename)
        }
      }
    }
  })

  it("navigates before capture when app boot reads a URL-bound default", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><body style="margin:0"><script>document.body.style.background=new URLSearchParams(location.search).get("view")==="red"?"red":"blue"</script></body>',
    )
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "view",
            label: "View",
            type: "select",
            default: "red",
            options: ["red", "blue"],
            binding: { type: "query", key: "view", mode: "navigate" },
          },
        ],
      }),
    )
    await captureScreenshots(root, screenshots)
    for (const name of ["desktop", "narrow", "desktop-dark", "narrow-dark"]) {
      const image = pngjs.PNG.sync.read(await readFile(path.join(screenshots, `${name}.png`)))
      const bottom = (image.height - 1) * image.width * 4
      assert.deepEqual([...image.data.subarray(bottom, bottom + 3)], [255, 0, 0])
    }
  })

  it("reloads before capture when app boot reads a hash navigation default", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><body style="margin:0"><script>document.body.style.background=location.hash==="#red"?"red":"blue"</script></body>',
    )
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "view",
            label: "View",
            type: "select",
            default: "red",
            options: ["red", "blue"],
            binding: { type: "hash", mode: "navigate" },
          },
        ],
      }),
    )
    await captureScreenshots(root, screenshots)
    for (const name of ["desktop", "narrow", "desktop-dark", "narrow-dark"]) {
      const image = pngjs.PNG.sync.read(await readFile(path.join(screenshots, `${name}.png`)))
      const bottom = (image.height - 1) * image.width * 4
      assert.deepEqual([...image.data.subarray(bottom, bottom + 3)], [255, 0, 0])
    }
  })

  it("captures an offscreen action without running it", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><body style="margin:0;background:red"><button id="action" style="position:absolute;top:2000px" onclick="document.body.style.background=\'blue\'">Change color</button></body>',
    )
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "action",
            label: "Change color",
            type: "button",
            binding: { type: "button", selector: "#action" },
          },
        ],
      }),
    )
    await captureScreenshots(root, screenshots)
    for (const name of ["desktop", "narrow"]) {
      const image = pngjs.PNG.sync.read(await readFile(path.join(screenshots, `${name}.png`)))
      assert.deepEqual([...image.data.subarray(0, 3)], [255, 0, 0])
    }
  })

  it("rejects a value default that cannot reach its app target", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(path.join(root, "dist", "index.html"), "<!doctype html><body>App</body>")
    await writeFile(
      path.join(root, "dist", "controls.replica.json"),
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "title",
            label: "Title",
            type: "text",
            default: "Default",
            binding: { type: "field", selector: "#missing" },
          },
        ],
      }),
    )
    await assert.rejects(
      captureScreenshots(root, screenshots),
      /Controls defaults could not be applied: page.title: The binding target is missing/,
    )
    await assert.rejects(readFile(path.join(screenshots, "desktop.png")), { code: "ENOENT" })
  })

  it("captures the bottom of a tall, wide page at both widths and packages the results", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    const output = path.join(await temporaryDirectory(), "package")
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><html lang="en"><head><title>Fixture</title><style>html,body{margin:0}main{width:2200px;height:1800px;background:white}footer{height:100px;background:red}</style></head><body><main>Start</main><footer>End</footer></body></html>',
    )

    await captureScreenshots(root, screenshots)
    await createPackage(root, screenshots, output)

    for (const [name, width] of [
      ["desktop", 1440],
      ["narrow", 390],
    ]) {
      const screenshot = pngjs.PNG.sync.read(
        await readFile(path.join(output, "screenshots", `${name}.png`)),
      )
      assert.deepEqual([screenshot.width, screenshot.height], [width, 1900])
      const bottom = (screenshot.height - 1) * screenshot.width * 4
      assert.deepEqual([...screenshot.data.subarray(bottom, bottom + 3)], [255, 0, 0])
    }
  })

  it("rejects a dark page taller than the package limit even when its light capture fits", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist/index.html"),
      `<!doctype html><html><head><style>body{margin:0}main{height:1000px}@media(prefers-color-scheme:dark){main{height:${MAX_SCREENSHOT_HEIGHT + 1}px}}</style></head><body><main></main></body></html>`,
    )

    await assert.rejects(
      captureScreenshots(root, screenshots),
      new Error(
        `Screenshot desktop-dark.png exceeds the maximum height of ${MAX_SCREENSHOT_HEIGHT} pixels; found ${MAX_SCREENSHOT_HEIGHT + 1}.`,
      ),
    )
    assert.equal((await readFile(path.join(screenshots, "desktop.png"))).readUInt32BE(20), 1000)
    await assert.rejects(readFile(path.join(screenshots, "desktop-dark.png")), { code: "ENOENT" })
  })

  it("rejects a page taller than the package limit before capturing it", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      `<!doctype html><html lang="en"><head><title>Fixture</title><style>body{margin:0}main{height:${MAX_SCREENSHOT_HEIGHT + 1}px}</style></head><body><main>Too tall</main></body></html>`,
    )

    await assert.rejects(
      captureScreenshots(root, screenshots),
      new Error(
        `Screenshot desktop.png exceeds the maximum height of ${MAX_SCREENSHOT_HEIGHT} pixels; found ${MAX_SCREENSHOT_HEIGHT + 1}.`,
      ),
    )
    await assert.rejects(readFile(path.join(screenshots, "desktop.png")), { code: "ENOENT" })
  })

  it("preserves the full height of a declared template at both widths through packaging", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    const output = path.join(await temporaryDirectory(), "package")
    await mkdir(path.join(root, "dist"))
    await mkdir(path.join(root, ".github"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><html lang="en"><head><title>Template</title><style>html,body{margin:0}main{width:2200px;background:white}footer{height:100px;background:red}</style></head><body><main>Start</main><footer>End</footer><script>document.querySelector("main").style.height=location.pathname==="/journal"&&location.search==="?issue=latest"&&location.hash==="#archive"?"1800px":"100px"</script></body></html>',
    )
    await writeFile(
      path.join(root, ".github/replica.json"),
      JSON.stringify({
        version: 1,
        templates: [
          {
            id: "journal",
            name: "Journal",
            category: "Editorial",
            description: "Read the latest issue.",
            path: "/journal?issue=latest#archive",
          },
        ],
      }),
    )

    await captureScreenshots(root, screenshots)
    await createPackage(root, screenshots, output)

    for (const [name, width, rootHeight] of [
      ["desktop", 1440, 900],
      ["narrow", 390, 844],
    ]) {
      const captured = await readFile(path.join(screenshots, "templates/journal", `${name}.png`))
      const packaged = await readFile(
        path.join(output, "screenshots/templates/journal", `${name}.png`),
      )
      assert.deepEqual(packaged, captured)
      const screenshot = pngjs.PNG.sync.read(packaged)
      assert.deepEqual([screenshot.width, screenshot.height], [width, 1900])
      const bottom = (screenshot.height - 1) * screenshot.width * 4
      assert.deepEqual([...screenshot.data.subarray(bottom, bottom + 3)], [255, 0, 0])
      const rootScreenshot = pngjs.PNG.sync.read(
        await readFile(path.join(output, "screenshots", `${name}.png`)),
      )
      assert.deepEqual([rootScreenshot.width, rootScreenshot.height], [width, rootHeight])
    }
  })

  it("captures hash, pathname, dotted, and directory routes with matching metadata", async () => {
    const root = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    const output = path.join(await temporaryDirectory(), "package")
    await mkdir(path.join(root, "dist"))
    await mkdir(path.join(root, "dist/assets"))
    await mkdir(path.join(root, ".github"))
    await writeFile(
      path.join(root, "dist", "index.html"),
      '<!doctype html><html lang="en"><head><title>Templates</title><style>html,body{margin:0;height:100%;background:white}</style></head><body><script>document.body.style.background=location.hash==="#/settings"?"red":location.pathname==="/issues"&&location.search==="?state=open"?"blue":location.pathname==="/release/v2.0"?"yellow":location.pathname==="/assets"?"green":"white"</script></body></html>',
    )
    const templates = [
      {
        id: "settings",
        name: "Settings",
        category: "Configuration",
        description: "Edit account settings.",
        path: "/#/settings",
      },
      {
        id: "issues",
        name: "Issues",
        category: "Work management",
        description: "Browse open issues.",
        path: "/issues?state=open",
      },
      {
        id: "release",
        name: "Release",
        category: "Development",
        description: "Review a release.",
        path: "/release/v2.0",
      },
      {
        id: "assets",
        name: "Assets",
        category: "Development",
        description: "Browse project assets.",
        path: "/assets",
      },
    ]
    await writeFile(
      path.join(root, ".github/replica.json"),
      JSON.stringify({ version: 1, hub: { origin: "https://example.com" }, templates }),
    )

    await captureScreenshots(root, screenshots)
    await createPackage(root, screenshots, output)

    assert.deepEqual(JSON.parse(await readFile(path.join(output, "templates.json"), "utf8")), {
      version: 1,
      templates,
    })
    for (const [id, color] of [
      ["settings", [255, 0, 0]],
      ["issues", [0, 0, 255]],
      ["release", [255, 255, 0]],
      ["assets", [0, 128, 0]],
    ]) {
      for (const [name, width, height] of [
        ["desktop", 1440, 900],
        ["narrow", 390, 844],
      ]) {
        const screenshot = pngjs.PNG.sync.read(
          await readFile(path.join(output, "screenshots/templates", id, `${name}.png`)),
        )
        assert.deepEqual([screenshot.width, screenshot.height], [width, height])
        assert.deepEqual([...screenshot.data.subarray(0, 3)], color)
      }
    }
  })

  it("can read configuration from the source while capturing only the checked copied dist", async () => {
    const root = await temporaryDirectory()
    const configRoot = await temporaryDirectory()
    const screenshots = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))
    await writeFile(path.join(root, "dist/index.html"), "<!doctype html><body>Build</body>")
    await mkdir(path.join(configRoot, ".github"))
    await writeFile(path.join(configRoot, ".github/replica.json"), '{"version":1,"templates":[]}')
    await captureScreenshots(root, screenshots, configRoot)
    assert.deepEqual(JSON.parse(await readFile(path.join(screenshots, "templates.json"), "utf8")), {
      version: 1,
      templates: [],
    })
  })
})
