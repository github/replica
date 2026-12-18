import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { shouldBuildBranch } from "./index.mjs"

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), "replica-branch-gate-"))
  t.after(() => rm(root, { force: true, recursive: true }))
  const checkout = join(root, ".replica-default-branch")
  const directory = join(checkout, ".github")
  await mkdir(directory, { recursive: true })
  return { root, checkout, path: join(directory, "replica.json") }
}

test("the workflow gate uses literal prefixes from the default branch", async (t) => {
  const { root, path } = await workspace(t)
  await writeFile(path, JSON.stringify({ version: 1, hub: { excludedBranches: ["fix/", "ops"] } }))
  const output = join(root, "output")
  function run(refName, attempt) {
    execFileSync(process.execPath, [fileURLToPath(new URL("./index.mjs", import.meta.url))], {
      env: {
        ...process.env,
        GITHUB_REF_TYPE: "branch",
        GITHUB_REF_NAME: refName,
        GITHUB_WORKSPACE: root,
        GITHUB_OUTPUT: output,
        GITHUB_RUN_ID: "10",
        GITHUB_RUN_ATTEMPT: attempt,
        RUNNER_TEMP: root,
      },
    })
  }
  run("fix/team/nav", "1")
  run("fix-nav", "2")
  run("Ops-nav", "3")
  run("ops-nav", "4")
  assert.equal(await readFile(output, "utf8"), "build=false\nbuild=true\nbuild=true\nbuild=false\n")
  assert.match(await readFile(join(root, "replica-build-excluded-10-4.txt"), "utf8"), /excluded/i)
  await assert.rejects(readFile(join(root, "replica-build-excluded-10-2.txt")), { code: "ENOENT" })
})

test("missing settings allow Builds but invalid prefixes fail the gate", async (t) => {
  const { checkout, path } = await workspace(t)
  assert.equal(await shouldBuildBranch(checkout, "any/branch"), true)
  await writeFile(path, JSON.stringify({ version: 1, hub: { excludedBranches: ["fix/", "fix/"] } }))
  await assert.rejects(shouldBuildBranch(checkout, "any/branch"), /hub\.excludedBranches/)
})
