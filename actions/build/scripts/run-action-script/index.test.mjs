import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { describe, it } from "node:test"
import { promisify } from "node:util"

import { temporaryDirectory } from "../../test/temporary-directory/index.mjs"

import { runActionScript } from "./index.mjs"

const execute = promisify(execFile)
const validateScript = path.resolve(import.meta.dirname, "../validate-build-output/index.mjs")

async function runValidation(root, env = {}) {
  return execute(process.execPath, [validateScript, "--root", root], {
    env: { ...process.env, GITHUB_ACTIONS: "true", RUNNER_DEBUG: "", ...env },
  }).catch((error) => error)
}

describe("runActionScript()", () => {
  it("reports a failed check as one error annotation without a stack trace", async () => {
    const root = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))

    const result = await runValidation(root)

    assert.equal(result.code, 1)
    assert.match(
      result.stdout,
      /^::error title=Replica build action::Build must contain dist\/index\.html\.$/m,
    )
    assert.equal(result.stdout.trim().split("\n").length, 1)
    assert.doesNotMatch(result.stderr, /\n\s+at /)
  })

  it("prints the stack trace when debug logging is on", async () => {
    const root = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))

    const result = await runValidation(root, { RUNNER_DEBUG: "1" })

    assert.equal(result.code, 1)
    assert.match(result.stderr, /\n\s+at /)
  })

  it("prints plain text without an annotation outside GitHub Actions", async () => {
    const root = await temporaryDirectory()
    await mkdir(path.join(root, "dist"))

    const result = await runValidation(root, { GITHUB_ACTIONS: "" })

    assert.equal(result.code, 1)
    assert.equal(result.stdout, "")
    assert.equal(result.stderr, "Build must contain dist/index.html.\n")
  })

  it("escapes multi-line messages so the annotation keeps every line", async (context) => {
    const log = context.mock.method(console, "log", () => {})
    const actions = process.env.GITHUB_ACTIONS
    process.env.GITHUB_ACTIONS = "true"
    context.after(() => {
      process.exitCode = undefined
      if (actions === undefined) delete process.env.GITHUB_ACTIONS
      else process.env.GITHUB_ACTIONS = actions
    })

    await runActionScript(async () => {
      throw new Error("First line\nSecond line at 100%")
    })

    assert.equal(process.exitCode, 1)
    assert.deepEqual(log.mock.calls[0].arguments, [
      "::error title=Replica build action::First line%0ASecond line at 100%25",
    ])
  })

  it("keeps the stack trace for programming errors", async (context) => {
    const error = context.mock.method(console, "error", () => {})
    const log = context.mock.method(console, "log", () => {})
    context.after(() => {
      process.exitCode = undefined
    })

    await runActionScript(async () => {
      throw new TypeError("undefined is not a function")
    })

    assert.equal(process.exitCode, 1)
    assert.equal(log.mock.callCount(), 0)
    assert.ok(error.mock.calls[0].arguments[0] instanceof TypeError)
  })
})
