import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { test } from "node:test"

const setupScript = new URL("../starters/shared/scripts/setup-replica-plugin.mjs", import.meta.url)
const windowsOnly = { skip: process.platform !== "win32" }

function runStartup(t, { nativeStatus, wrapperStatus = 0, pluginEnabled = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "replica-startup-"))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const prototype = join(root, "copied & prototype")
  const script = join("scripts", "setup-replica-plugin.mjs")
  const shims = join(root, "npm & shims")
  const bin = join(root, "bin")
  const node = join(bin, "node.exe")
  const calls = join(root, "npm-calls.jsonl")

  mkdirSync(dirname(join(prototype, script)), { recursive: true })
  mkdirSync(shims)
  mkdirSync(bin)
  copyFileSync(setupScript, join(prototype, script))
  copyFileSync(process.execPath, node)
  writeFileSync(calls, "")

  const npm = `const { appendFileSync } = require("node:fs")
const { basename } = require("node:path")
const native = basename(process.execPath).toLowerCase() === "npm.exe"
const executable = native ? "npm.exe" : "npm.cmd"
const args = process.argv.slice(2)
if (native) args.unshift(basename(process.argv[1]))
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ executable, args, cwd: process.cwd() }) + "\\n")
if (args[0] === "ci") {
  const status = native ? ${nativeStatus ?? 0} : ${wrapperStatus}
  console.log("Dependency installer ran")
  if (status) console.error("Dependency installation denied")
  process.exitCode = status
} else {
  console.error("Unexpected npm call: " + args.join(" "))
  process.exitCode = 1
}
`
  writeFileSync(join(shims, "npm.cjs"), npm)
  writeFileSync(
    join(shims, "npm.cmd"),
    '@echo off\r\n"%~dp0..\\bin\\node.exe" "%~dp0npm.cjs" %*\r\nexit /b %errorlevel%\r\n',
  )
  // The renamed Node executables run the fixture named by their first argument.
  if (nativeStatus !== undefined) {
    copyFileSync(node, join(bin, "npm.exe"))
    writeFileSync(join(prototype, "ci"), npm)
  }
  if (pluginEnabled) {
    copyFileSync(node, join(bin, "copilot.exe"))
    writeFileSync(
      join(prototype, "plugin"),
      `const assert = require("node:assert/strict")
assert.deepEqual(process.argv.slice(2), ["list", "--json"])
console.log(JSON.stringify([{
  name: "replica-prototype",
  marketplace: "replica",
  source: "installed",
  enabled: true,
}]))
`,
    )
  }

  const cmd = join(process.env.SystemRoot, "System32", "cmd.exe")
  const result = spawnSync(cmd, ["/d", "/c", `node ${script} --startup`], {
    cwd: prototype,
    encoding: "utf8",
    env: {
      SystemRoot: process.env.SystemRoot,
      ComSpec: cmd,
      Path: [shims, bin].join(delimiter),
      PATHEXT: ".EXE;.CMD",
    },
    timeout: 30_000,
  })
  assert.ifError(result.error)
  const npmCalls = readFileSync(calls, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  return { result, npmCalls, prototype }
}

test(
  "Startup installs dependencies through npm.cmd without using it for CLI setup",
  windowsOnly,
  (t) => {
    const { result, npmCalls, prototype } = runStartup(t)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(npmCalls, [{ executable: "npm.cmd", args: ["ci"], cwd: prototype }])
    assert.match(result.stdout, /Dependency installer ran/)
    assert.match(result.stdout, /App dependencies: installed/)
    assert.match(result.stdout, /Replica canvas: unavailable/)
    assert.match(result.stderr, /Copilot CLI installation failed/)
  },
)

test("Startup uses npm.exe even when npm.cmd comes first on PATH", windowsOnly, (t) => {
  const { result, npmCalls, prototype } = runStartup(t, { nativeStatus: 0, pluginEnabled: true })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(npmCalls, [{ executable: "npm.exe", args: ["ci"], cwd: prototype }])
  assert.match(result.stdout, /App dependencies: installed/)
  assert.match(result.stdout, /Replica plugin: installed and enabled/)
})

test("Startup does not retry a failed npm.exe through npm.cmd", windowsOnly, (t) => {
  const { result, npmCalls, prototype } = runStartup(t, { nativeStatus: 23, pluginEnabled: true })
  assert.equal(result.status, 23, result.stderr)
  assert.deepEqual(npmCalls, [{ executable: "npm.exe", args: ["ci"], cwd: prototype }])
  assert.match(result.stderr, /Dependency installation denied/)
  assert.match(result.stdout, /Dependency installer ran/)
  assert.match(result.stdout, /App dependencies: failed/)
  assert.match(result.stdout, /Replica plugin: installed and enabled/)
})

test("Startup preserves output and exit status when npm.cmd ci fails", windowsOnly, (t) => {
  const { result, npmCalls, prototype } = runStartup(t, { wrapperStatus: 27, pluginEnabled: true })
  assert.equal(result.status, 27, result.stderr)
  assert.deepEqual(npmCalls, [{ executable: "npm.cmd", args: ["ci"], cwd: prototype }])
  assert.match(result.stdout, /Dependency installer ran/)
  assert.match(result.stderr, /Dependency installation denied/)
  assert.match(result.stdout, /App dependencies: failed/)
  assert.match(result.stdout, /Replica plugin: installed and enabled/)
})
