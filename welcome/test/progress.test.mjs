import { execFile, execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { readProgress, setStepDone } from "../lib/progress.mjs"

const ids = ["create-prototype", "launch-hub"]
const temporaryDirectories = []
const tempFile = async () => {
  const directory = await mkdtemp(
    path.join(path.dirname(fileURLToPath(import.meta.url)), ".progress-test-"),
  )
  temporaryDirectories.push(directory)
  return path.join(directory, "progress.json")
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

test("evidence marks a step done once and keeps it done after the evidence goes away", async () => {
  const file = await tempFile()
  let hubRunning = true
  const detectors = { "launch-hub": async () => hubRunning }

  assert.deepEqual(await readProgress(file, ids, detectors), {
    "create-prototype": false,
    "launch-hub": true,
  })
  hubRunning = false
  assert.equal((await readProgress(file, ids, detectors))["launch-hub"], true)
})

test("marking a step not done overrides evidence", async () => {
  const file = await tempFile()
  await setStepDone(file, "launch-hub", false)
  const done = await readProgress(file, ids, { "launch-hub": async () => true })
  assert.equal(done["launch-hub"], false)
})

test("overlapping progress writes from the server and another process preserve every mark", async () => {
  const file = await tempFile()
  const localIds = Array.from({ length: 12 }, (_, index) => `page-${index}`)
  const script = `import { setStepDone } from ${JSON.stringify(new URL("../lib/progress.mjs", import.meta.url).href)}; await setStepDone(process.argv[1], process.argv[2], true)`
  const run = promisify(execFile)

  await Promise.all([
    ...localIds.map((id) => setStepDone(file, id, true)),
    ...Array.from({ length: 6 }, (_, index) =>
      run(process.execPath, ["--input-type=module", "-e", script, file, `agent-${index}`]),
    ),
  ])

  assert.deepEqual(
    Object.keys(JSON.parse(await readFile(file, "utf8"))).sort(),
    [...localIds, ...Array.from({ length: 6 }, (_, index) => `agent-${index}`)].sort(),
  )
})

test("mark-done.mjs records an agent's report and rejects unknown steps", async () => {
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "mark-done.mjs")
  assert.throws(() => execFileSync("node", [script, "not-a-step"], { stdio: "ignore" }))
  // The script writes to this checkout's ignored progress file, so check it without keeping changes.
  const file = path.resolve(path.dirname(script), ".local", "progress.json")
  const before = await readFile(file, "utf8").catch(() => null)
  try {
    execFileSync("node", [script, "deploy-hub"], { stdio: "ignore" })
    assert.equal(JSON.parse(await readFile(file, "utf8"))["deploy-hub"], true)
  } finally {
    if (before === null) execFileSync("node", [script, "deploy-hub", "--undo"], { stdio: "ignore" })
    else await import("node:fs/promises").then(({ writeFile }) => writeFile(file, before))
  }
})
