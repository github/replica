import { execFile } from "node:child_process"
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, test } from "node:test"
import assert from "node:assert/strict"
import { promisify } from "node:util"

import { LaunchError, defaultSystem, launchAgent } from "../lib/launch.mjs"

const PROMPT = `It's a "quoted" prompt with $HOME, \`ticks\`, and
a second line.`
const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function temporaryDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "replica-welcome-test-"))
  temporaryDirectories.push(directory)
  return directory
}

function fakeSystem(overrides = {}) {
  const runs = []
  const detachedRuns = []
  return {
    runs,
    detachedRuns,
    system: {
      ...defaultSystem,
      platform: "darwin",
      home: "/nonexistent-home",
      env: { PATH: "" },
      run: async (command, args) => {
        runs.push([command, ...args])
      },
      runDetached: async (command, args) => {
        detachedRuns.push([command, ...args])
      },
      ...overrides,
    },
  }
}

test("Copilot CLI receives the prompt verbatim in the checkout through the terminal script", async () => {
  const bin = await temporaryDirectory()
  const repoRoot = await temporaryDirectory()
  const received = path.join(bin, "received.json")
  await writeFile(
    path.join(bin, "copilot"),
    `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(received)}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }))\n`,
  )
  await chmod(path.join(bin, "copilot"), 0o755)
  const { runs, system } = fakeSystem({ env: { PATH: bin } })

  await launchAgent({ agent: "copilot-cli", prompt: PROMPT, repoRoot }, system)

  const [command, ...args] = runs[0]
  assert.deepEqual([command, args[0], args[1]], ["open", "-a", "Terminal"])
  const script = args[2]
  temporaryDirectories.push(path.dirname(script))
  await promisify(execFile)("bash", [script], { env: { PATH: `${bin}:/usr/bin:/bin` } })

  const { cwd, args: copilotArgs } = JSON.parse(await readFile(received, "utf8"))
  assert.equal(await realpath(cwd), await realpath(repoRoot))
  assert.deepEqual(copilotArgs, ["-i", PROMPT])
  await assert.rejects(stat(path.dirname(script)), { code: "ENOENT" })
})

test("Copilot app opens the documented session link and offers the web launcher when it can't", async () => {
  const { runs, system } = fakeSystem({
    run: async (...call) => {
      runs.push(call)
      throw new Error("No application knows how to open ghapp://")
    },
  })

  const error = await launchAgent(
    { agent: "copilot-app", prompt: PROMPT, repoRoot: "/repo" },
    system,
  ).catch((e) => e)

  assert.ok(error instanceof LaunchError)
  const [[command, [appLink]]] = runs
  assert.equal(command, "open")
  const link = new URL(appLink)
  assert.equal(`${link.protocol}//${link.host}${link.pathname}`, "ghapp://session/new")
  assert.equal(link.searchParams.get("prompt"), PROMPT)
  const launcher = new URL(error.fallbackUrl)
  assert.equal(launcher.origin + launcher.pathname, "https://github.com/copilot/app/launch")
  assert.equal(launcher.searchParams.get("open"), appLink)
})

test("VS Code opens the checkout before sending the prompt to agent chat", async () => {
  const bin = await temporaryDirectory()
  await writeFile(path.join(bin, "code"), "")
  const { runs, system } = fakeSystem({ env: { PATH: bin } })

  await launchAgent({ agent: "vscode", prompt: PROMPT, repoRoot: "/repo" }, system)

  const code = path.join(bin, "code")
  assert.deepEqual(runs, [
    [code, "/repo"],
    [code, "chat", "--reuse-window", "--mode", "agent", PROMPT],
  ])
})

test("Linux Copilot CLI launches xterm through the detached terminal path", async () => {
  for (const terminal of ["x-terminal-emulator", "xterm"]) {
    const bin = await temporaryDirectory()
    await writeFile(path.join(bin, "copilot"), "")
    const executable = path.join(bin, terminal)
    await writeFile(executable, "")
    const { runs, detachedRuns, system } = fakeSystem({
      platform: "linux",
      env: { PATH: bin },
    })

    await launchAgent({ agent: "copilot-cli", prompt: PROMPT, repoRoot: "/repo" }, system)

    assert.deepEqual(runs, [])
    assert.equal(detachedRuns.length, 1)
    assert.equal(detachedRuns[0][0], executable)
    assert.equal(detachedRuns[0][1], "-e")
    temporaryDirectories.push(path.dirname(detachedRuns[0][2]))
  }
})

test("detached commands resolve while the spawned process is still running", async () => {
  const directory = await temporaryDirectory()
  const marker = path.join(directory, "pid")
  const child = [
    `require("node:fs").writeFileSync(${JSON.stringify(marker)}, String(process.pid))`,
    "setTimeout(() => process.exit(0), 5000)",
    "setInterval(() => {}, 1000)",
  ].join("; ")
  let pid

  try {
    await defaultSystem.runDetached(process.execPath, ["-e", child])
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        pid = Number(await readFile(marker, "utf8"))
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }

    assert.ok(pid)
    assert.equal(process.kill(pid, 0), true)
  } finally {
    if (pid) {
      try {
        process.kill(pid, "SIGTERM")
      } catch {}
    }
  }
})
