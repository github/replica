import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"

import { chromium } from "../../../actions/build/node_modules/playwright/index.mjs"
import { startCanvasServer } from "../../../.github/extensions/replica-prototype/start-canvas-server/index.mjs"
import { createCanvasContext } from "../../../.github/extensions/replica-prototype/create-canvas-context/index.mjs"

function normalizePrototypeFiles(files) {
  if (!files || typeof files !== "object" || Array.isArray(files))
    throw new Error("Canvas prototype files must be provided as a path-to-content object.")
  const entries = Object.entries(files)
  if (
    !entries.length ||
    entries.some(([name, contents]) => {
      const normalized = path.posix.normalize(name)
      return (
        typeof contents !== "string" ||
        !name ||
        name.includes("\\") ||
        path.posix.isAbsolute(name) ||
        normalized !== name ||
        normalized === "." ||
        normalized === ".." ||
        normalized.startsWith("../")
      )
    })
  )
    throw new Error("Canvas prototype files must use safe, normalized relative paths.")
  return new Map(entries)
}

async function writePrototypeFiles(workspace, files) {
  for (const [name, contents] of files) {
    const file = path.join(workspace, ...name.split("/"))
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, contents)
  }
}

async function withRepository(run, prototypeFiles) {
  const workspace = await realpath(await mkdtemp(path.join(tmpdir(), "replica-canvas-e2e-")))
  try {
    if (prototypeFiles) await writePrototypeFiles(workspace, prototypeFiles)
    execFileSync("git", ["init", "-q", "-b", "prototype"], { cwd: workspace })
    execFileSync("git", ["add", "--all"], { cwd: workspace })
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-qm",
        "Fixture",
      ],
      { cwd: workspace },
    )
    await run(workspace)
  } finally {
    // Source capture can still be finishing writes after the Canvas server closes.
    await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function sanitize(message) {
  return String(message).replace(/https?:\/\/\S+/g, "[local resource]")
}

export async function launchChromium() {
  const options = {
    executablePath: process.env.REPLICA_CHROMIUM_PATH || undefined,
    chromiumSandbox: process.env.REPLICA_CHROMIUM_NO_SANDBOX !== "1",
  }
  try {
    return await chromium.launch(options)
  } catch (error) {
    if (
      !options.chromiumSandbox ||
      process.platform !== "linux" ||
      process.env.REPLICA_CHROMIUM_ALLOW_UNSANDBOXED_FALLBACK !== "1" ||
      !(error instanceof Error) ||
      !/No usable sandbox!|Failed to move to new namespace:[^\r\n]*Operation not permitted/.test(
        error.message,
      )
    )
      throw error
    console.warn(
      "Chromium sandbox unavailable on the hosted runner. Retrying the isolated Canvas browser test without it.",
    )
    return chromium.launch({ ...options, chromiumSandbox: false })
  }
}

export async function withCanvasServer(
  { name, prototypeHtml, prototypeFiles, controls, route = "/", checkout, creationOnly = false },
  run,
) {
  const files = prototypeFiles ? normalizePrototypeFiles(prototypeFiles) : null
  if ((typeof prototypeHtml === "string") === Boolean(files))
    throw new Error("Provide either prototypeHtml or prototypeFiles.")

  async function serve(workspace) {
    if (checkout && files) await writePrototypeFiles(workspace, files)
    const prototype = createServer((request, response) => {
      if (request.url === "/controls.replica.json") {
        if (controls) {
          response.writeHead(200, { "Content-Type": "application/json" })
          response.end(JSON.stringify(controls))
          return
        }
        response.writeHead(404).end()
        return
      }
      if (!files) {
        response.writeHead(200, { "Content-Type": "text/html" })
        response.end(prototypeHtml)
        return
      }

      let requestedPath
      try {
        requestedPath = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname)
      } catch {
        response.writeHead(400).end()
        return
      }
      const relativePath = requestedPath.replace(/^\/+/, "") || "index.html"
      const normalizedPath = path.posix.normalize(relativePath)
      if (
        relativePath.includes("\\") ||
        normalizedPath.startsWith("../") ||
        normalizedPath === ".." ||
        !files.has(normalizedPath)
      ) {
        response.writeHead(404).end()
        return
      }
      const file = path.join(workspace, ...normalizedPath.split("/"))
      void readFile(file).then(
        (contents) => {
          const type =
            path.extname(file) === ".html"
              ? "text/html"
              : path.extname(file) === ".css"
                ? "text/css"
                : path.extname(file) === ".js"
                  ? "text/javascript"
                  : path.extname(file) === ".json"
                    ? "application/json"
                    : "application/octet-stream"
          response.writeHead(200, { "Content-Type": type })
          response.end(contents)
        },
        (error) => {
          console.error("Could not read a Canvas prototype fixture file.", error)
          response.writeHead(500).end("Prototype fixture unavailable.")
        },
      )
    })
    try {
      await new Promise((resolve) => prototype.listen(0, "127.0.0.1", resolve))
      const address = prototype.address()
      assert.ok(address && typeof address === "object")
      const context = await createCanvasContext({
        prototypeUrl: `http://127.0.0.1:${address.port}${route}`,
        name,
        sessionId: name.toLowerCase().replaceAll(" ", "-"),
        repository: checkout?.repository ?? "github/replica",
        repositoryPath: workspace,
        sessionWorkspacePath: checkout?.sessionDirectory ?? workspace,
      })
      const dispatched = []
      const session = {
        send(message) {
          dispatched.push(message)
          if (checkout && !creationOnly)
            throw new Error("The local Hub canvas must not dispatch to Copilot.")
          return Promise.resolve(String(dispatched.length))
        },
      }
      const directory = path.join(context.sessionWorkspacePath, "notes")
      const canvas = await startCanvasServer(context, session, {
        improvementNotesDirectory: directory,
        hubOptions: {
          directory: path.join(context.sessionWorkspacePath, "credentials"),
          origin: checkout?.hubOrigin,
        },
        ...(checkout && { openBrowser: async () => ({ ok: true }) }),
      })
      try {
        await run({
          canvas,
          context,
          session,
          dispatched,
          directory,
          workspace,
          showCreation: async () => {
            assert.ok(creationOnly, "Only the creation recording may reset its preview.")
            await canvas.setContext({ ...context, normalizedUrl: null, urlHost: null })
          },
        })
        if (checkout && !creationOnly)
          assert.deepEqual(dispatched, [], "The canvas dispatched to Copilot.")
      } finally {
        await canvas.close()
      }
    } finally {
      if (prototype.listening)
        await new Promise((resolve, reject) =>
          prototype.close((error) => (error ? reject(error) : resolve())),
        )
    }
  }
  if (checkout) await serve(checkout.workspace)
  else await withRepository(serve, files)
}

/**
 * Runs the real packaged Canvas server against a static prototype page in Chromium.
 * Diagnostics are sanitized because Playwright errors can include capability URLs.
 */
export async function withCanvasBrowser({ label, ...options }, run) {
  let browser
  let phase = "startup"
  const errors = []
  const failedAssets = []
  try {
    browser = await launchChromium()
    await withCanvasServer(options, async (fixture) => {
      const pages = []
      async function openPage() {
        const page = await browser.newPage()
        pages.push(page)
        page.on("pageerror", (error) => errors.push(sanitize(error.message)))
        page.on("response", (response) => {
          const url = new URL(response.url())
          if (url.pathname.startsWith("/assets/") && response.status() !== 200)
            failedAssets.push({ asset: path.basename(url.pathname), status: response.status() })
        })
        page.on("requestfailed", (request) => {
          const url = new URL(request.url())
          if (url.pathname.startsWith("/assets/"))
            failedAssets.push({ asset: path.basename(url.pathname), error: "request failed" })
        })
        return page
      }
      try {
        await run({
          ...fixture,
          openPage,
          setPhase: (next) => (phase = next),
        })
        assert.deepEqual(errors, [])
        assert.deepEqual(failedAssets, [])
      } finally {
        for (const page of pages) await page.close()
      }
    })
  } catch (error) {
    console.error(
      JSON.stringify({
        phase,
        reason: sanitize(String(error?.message).split("\n")[0]),
        source: error?.stack?.match(
          /(?:check-prototype-canvas-\w+\.mjs|[\w-]+\.e2e\.mjs):\d+:\d+/,
        )?.[0],
        runtimeErrors: errors,
        failedAssets,
      }),
    )
    // eslint-disable-next-line preserve-caught-error -- Playwright errors may include private capability URLs.
    throw new Error(`${label} failed; see sanitized diagnostics above.`)
  } finally {
    await browser?.close()
  }
}
