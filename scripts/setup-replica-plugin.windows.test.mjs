import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"

const setupScript = new URL("../starters/shared/scripts/setup-replica-plugin.mjs", import.meta.url)

for (const { name, ciStatus, npmOverride } of [
  {
    name: "Startup uses bundled npm to install dependencies even if CLI setup fails",
    ciStatus: 0,
  },
  {
    name: "Startup uses npm_execpath and preserves a dependency install failure",
    ciStatus: 23,
    npmOverride: true,
  },
]) {
  test(name, { skip: process.platform !== "win32" }, (t) => {
    const root = mkdtempSync(join(tmpdir(), "replica-startup-"))
    t.after(() => rmSync(root, { force: true, recursive: true }))
    const prototype = join(root, "copied prototype")
    const script = join("scripts", "setup-replica-plugin.mjs")
    const tools = join(root, "Node & npm")
    const node = join(tools, "node.exe")
    const entrypoint = npmOverride
      ? join(tools, "npm-cli.js")
      : join(tools, "node_modules", "npm", "bin", "npm-cli.js")
    const calls = join(root, "npm-calls.jsonl")

    mkdirSync(dirname(join(prototype, script)), { recursive: true })
    copyFileSync(setupScript, join(prototype, script))
    mkdirSync(dirname(entrypoint), { recursive: true })
    copyFileSync(process.execPath, node)
    writeFileSync(
      entrypoint,
      `const { appendFileSync } = require("node:fs")
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, cwd: process.cwd() }) + "\\n")
if (args[0] === "prefix") {
  console.log(${JSON.stringify(join(root, "global prefix"))})
} else if (args[0] === "install") {
  console.error("Global CLI installation denied")
  process.exitCode = 1
} else if (args[0] === "ci") {
  console.log("Dependency installer ran")
  if (${ciStatus}) console.error("Dependency installation denied")
  process.exitCode = ${ciStatus}
}
`,
    )

    const cmd = join(process.env.SystemRoot, "System32", "cmd.exe")
    const result = spawnSync(cmd, ["/d", "/c", `node ${script} --startup`], {
      cwd: prototype,
      encoding: "utf8",
      env: {
        SystemRoot: process.env.SystemRoot,
        Path: tools,
        ...(npmOverride ? { npm_execpath: entrypoint } : {}),
      },
      timeout: 30_000,
    })

    assert.ifError(result.error)
    assert.equal(result.status, ciStatus, result.stderr)
    assert.match(result.stderr, /Global CLI installation denied/)
    assert.match(result.stdout, /Dependency installer ran/)
    assert.match(result.stdout, /Replica canvas: unavailable/)
    assert.match(result.stdout, ciStatus ? /App dependencies: failed/ : /App dependencies: installed/)
    if (ciStatus) assert.match(result.stderr, /Dependency installation denied/)
    assert.deepEqual(
      readFileSync(calls, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
      [
        { args: ["prefix", "--global"], cwd: prototype },
        { args: ["install", "-g", "@github/copilot"], cwd: prototype },
        { args: ["ci"], cwd: prototype },
      ],
    )
  })
}
