import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { readInstructions } from "./index.ts"

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

async function folderWith(files: Record<string, string>) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "read-instructions-")))
  folders.push(base)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(base, path)), { recursive: true })
    await writeFile(join(base, path), text)
  }
  return base
}

const blocks = (instructions: string) =>
  [...instructions.matchAll(/<custom_instruction>\n([\s\S]*?)\n<\/custom_instruction>/g)].map(
    (match) => match[1],
  )

describe("readInstructions", () => {
  it("reads the root guide and the guides of folders above each changed file, root first", async () => {
    const directory = await folderWith({
      "AGENTS.md": "Marker: ROOT",
      "hub/AGENTS.md": "Marker: HUB",
      "hub/server/api/AGENTS.md": "Marker: API",
      "hub/server/api/deep/AGENTS.md": "Marker: DESCENDANT",
      "hub/client/AGENTS.md": "Marker: SIBLING",
      "docs/AGENTS.md": "Marker: UNRELATED",
    })

    const instructions = await readInstructions(directory, ["hub/server/api/x.ts", "README.md"])

    const found = blocks(instructions)
    expect(found).toHaveLength(3)
    expect(found[0]).toContain("Marker: ROOT")
    expect(found[1]).toMatch(/hub\/AGENTS\.md[\s\S]*Marker: HUB/)
    expect(found[2]).toMatch(/hub\/server\/api\/AGENTS\.md[\s\S]*Marker: API/)
    expect(instructions).not.toMatch(/DESCENDANT|SIBLING|UNRELATED/)
  })

  it("never reads a guide from outside the trusted copy", async () => {
    const base = await folderWith({
      "AGENTS.md": "Marker: PARENT",
      "outside/AGENTS.md": "Marker: OUTSIDE",
      "trusted/AGENTS.md": "Marker: ROOT",
    })

    const instructions = await readInstructions(join(base, "trusted"), [
      "../outside/x.ts",
      "hub/../../outside/x.ts",
      join(base, "outside/x.ts"),
    ])

    const found = blocks(instructions)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain("Marker: ROOT")
    expect(instructions).not.toMatch(/PARENT|OUTSIDE/)
  })

  it("reads past a folder of the change that is a file in the trusted copy", async () => {
    const directory = await folderWith({ "AGENTS.md": "Marker: ROOT", "feature.ts": "" })

    const instructions = await readInstructions(directory, ["feature.ts/index.ts"])

    expect(blocks(instructions)).toEqual([expect.stringContaining("Marker: ROOT")])
  })

  it("fails when a guide in the trusted copy can't be read", async () => {
    const directory = await folderWith({ "AGENTS.md": "Marker: ROOT", "hub/AGENTS.md/x.md": "" })

    await expect(readInstructions(directory, ["hub/x.ts"])).rejects.toThrow()
  })
})
