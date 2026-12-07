import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdir, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { describe, it } from "node:test"

import { readBuildWorkflows } from "./index.mjs"

const replica = ".github/workflows/replica.yml"
const publish = ".github/workflows/publish-proto.yml"

async function withWorkspace(test) {
  const workspace = path.join(process.cwd(), "storage/replica-extension-tests", randomUUID())
  await mkdir(path.join(workspace, ".github/workflows"), { recursive: true })
  try {
    await test(workspace)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}

describe("readBuildWorkflows()", () => {
  it("keeps replica.yml as the default workflow", async () => {
    await withWorkspace(async (workspace) => {
      assert.deepEqual(await readBuildWorkflows(workspace), {
        configured: [replica],
        present: [],
        error: null,
      })
      await writeFile(path.join(workspace, replica), "name: Replica\n")
      await writeFile(
        path.join(workspace, ".github/replica.json"),
        JSON.stringify({
          version: 1,
          hub: { origin: "https://hub.example.com" },
          builds: {},
        }),
      )
      assert.deepEqual(await readBuildWorkflows(workspace), {
        configured: [replica],
        present: [replica],
        error: null,
      })
    })
  })

  it("selects the configured workflows instead of the default", async () => {
    await withWorkspace(async (workspace) => {
      await writeFile(path.join(workspace, replica), "name: Replica\n")
      await writeFile(path.join(workspace, publish), "name: Publish\n")
      await writeFile(
        path.join(workspace, ".github/replica.json"),
        JSON.stringify({
          version: 1,
          builds: { workflows: [publish, ".github/workflows/missing.yaml"] },
        }),
      )
      assert.deepEqual(await readBuildWorkflows(workspace), {
        configured: [publish, ".github/workflows/missing.yaml"],
        present: [publish],
        error: null,
      })
    })
  })

  it("falls back to the default and reports invalid configuration", async () => {
    await withWorkspace(async (workspace) => {
      await writeFile(path.join(workspace, replica), "name: Replica\n")
      for (const [configuration, error] of [
        ["{", /correctly formatted JSON/],
        [[], /version 1 configuration/],
        [{ version: 2, builds: { workflows: [publish] } }, /version 1 configuration/],
        [{ version: 1, extra: true }, /version 1 configuration/],
        [{ version: 1, builds: { workflows: [] } }, /version 1 configuration/],
        [{ version: 1, builds: { workflows: ["publish-proto.yml"] } }, /version 1 configuration/],
        [{ version: 1, builds: { workflows: [".github/workflows/a/b.yml"] } }, /version 1/],
        [{ version: 1, builds: { workflows: [publish, publish] } }, /duplicate paths/],
      ]) {
        await writeFile(
          path.join(workspace, ".github/replica.json"),
          typeof configuration === "string" ? configuration : JSON.stringify(configuration),
        )
        const workflows = await readBuildWorkflows(workspace)
        assert.deepEqual(workflows.configured, [replica])
        assert.deepEqual(workflows.present, [replica])
        assert.match(workflows.error, error)
      }

      await rm(path.join(workspace, ".github/replica.json"))
      await writeFile(
        path.join(workspace, "linked.json"),
        JSON.stringify({ version: 1, builds: { workflows: [publish] } }),
      )
      await symlink(
        path.join(workspace, "linked.json"),
        path.join(workspace, ".github/replica.json"),
      )
      const linked = await readBuildWorkflows(workspace)
      assert.deepEqual(linked.configured, [replica])
      assert.match(linked.error, /without symbolic links/)
    })
  })
})
