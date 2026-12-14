import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

import axe from "axe-core"

import { closeServer } from "../../actions/build/scripts/close-server/index.mjs"
import { createStaticServer } from "../../actions/build/scripts/create-static-server/index.mjs"
import { listenOnLoopback } from "../../actions/build/scripts/listen-on-loopback/index.mjs"
import { validateBuildOutput } from "../../actions/build/scripts/validate-build-output/index.mjs"

const requireBuild = createRequire(new URL("../../actions/build/package.json", import.meta.url))
const { chromium } = requireBuild("playwright")

export async function checkStarterAccessibility(root, configPath) {
  const config = JSON.parse(await readFile(configPath, "utf8"))
  assert(config.routes?.length, "Accessibility inventory must include at least one route.")
  for (const route of config.routes) {
    assert(
      typeof route.path === "string" &&
        route.path.startsWith("/") &&
        !route.path.startsWith("//") &&
        typeof route.heading === "string" &&
        route.heading.trim(),
      "Each accessibility route needs a local path and an expected level-1 heading.",
    )
  }
  const exceptions = config.exceptions ?? []
  for (const exception of exceptions) {
    assert(
      [exception.rule, exception.selector, exception.reason].every(
        (value) => typeof value === "string" && value.trim(),
      ),
      "Each accessibility exception needs a rule, an exact-node selector and a reason.",
    )
  }
  await validateBuildOutput(root)
  const server = createStaticServer(path.join(root, "dist"))
  const port = await listenOnLoopback(server)
  const origin = `http://127.0.0.1:${port}`
  const failures = []
  let browser
  try {
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    })
    for (const route of config.routes) {
      for (const viewport of [
        { name: "desktop", width: 1440, height: 900 },
        { name: "narrow", width: 390, height: 844 },
      ]) {
        const context = await browser.newContext({ viewport })
        try {
          await context.route("**/*", (request) =>
            new URL(request.request().url()).origin === origin
              ? request.continue()
              : request.abort("blockedbyclient"),
          )
          const page = await context.newPage()
          page.setDefaultTimeout(15_000)
          const errors = []
          page.on("pageerror", (error) => errors.push(error.message))
          const response = await page.goto(`${origin}${route.path}`, { waitUntil: "networkidle" })
          assert(response?.ok(), `Navigation returned HTTP ${response?.status() ?? "no response"}.`)
          assert.equal(new URL(page.url()).origin, origin, "Navigation left the built starter.")
          await page.getByRole("heading", { level: 1, name: route.heading }).waitFor()
          await page.evaluate(() => document.fonts.ready)
          assert.equal(errors.length, 0, `Page errors: ${errors.join("; ")}`)
          await page.addScriptTag({ content: axe.source })
          const results = await page.evaluate(async (exceptions) => {
            const results = await window.axe.run(document, {
              runOnly: {
                type: "tag",
                values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
              },
              // Axe disables these by default: label-content-name-mismatch (WCAG 2.5.3) is
              // experimental, and target-size (WCAG 2.5.8) is opt-in.
              rules: {
                "label-content-name-mismatch": { enabled: true },
                "target-size": { enabled: true },
              },
            })
            let excepted = 0
            for (const violation of results.violations) {
              violation.nodes = violation.nodes.filter((node) => {
                const element =
                  node.target.length === 1 && typeof node.target[0] === "string"
                    ? document.querySelector(node.target[0])
                    : null
                const matches = exceptions.some(
                  (exception) =>
                    violation.id === exception.rule && element?.matches(exception.selector),
                )
                if (matches) excepted++
                return !matches
              })
            }
            return {
              violations: results.violations.filter((violation) => violation.nodes.length),
              excepted,
            }
          }, exceptions)
          assert.equal(errors.length, 0, `Page errors: ${errors.join("; ")}`)
          for (const violation of results.violations) {
            for (const node of violation.nodes) {
              failures.push(
                `${route.path} (${viewport.name}): ${violation.id} ${node.target.join(", ")}\n${node.failureSummary}\n${violation.helpUrl}`,
              )
            }
          }
          console.log(
            `${route.path} (${viewport.name}): ${results.violations.length} accessibility violations, ${results.excepted} excepted nodes`,
          )
        } catch (error) {
          throw new Error(`${route.path} (${viewport.name}): ${error.message}`, { cause: error })
        } finally {
          await context.close()
        }
      }
    }
    assert.equal(failures.length, 0, `Starter accessibility violations:\n${failures.join("\n\n")}`)
  } finally {
    await browser?.close()
    await closeServer(server)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [root, configPath] = process.argv.slice(2)
  assert(root && configPath, "Usage: node index.mjs <built-root> <accessibility-inventory>")
  await checkStarterAccessibility(path.resolve(root), path.resolve(configPath))
}
