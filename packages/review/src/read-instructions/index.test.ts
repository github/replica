import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { readGuides, readInstructions } from "./index.ts"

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

// The guides Replica's code review skill tells a reviewer to read.
const skillGuides = [
  "AGENTS.md",
  "CONTRIBUTING.md",
  "docs/README.md",
  "docs/coding-conventions.md",
  "docs/documentation-conventions.md",
  "docs/testing-and-review.md",
  ".github/extensions/replica-prototype/README.md",
  "hub/docs/prototype-canvas.md",
]

const sortedPaths = (guides: { path: string }[]) => guides.map(({ path }) => path).sort()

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

describe("readGuides", () => {
  it("reads the guides the code review skill names, but instructs only with AGENTS.md", async () => {
    const named = Object.fromEntries(skillGuides.map((path) => [path, `Marker: ${path}`]))
    const directory = await folderWith({ ...named, "docs/unlinked.md": "Marker: UNLINKED" })

    const guides = await readGuides(directory, ["README.md"])

    expect(Object.fromEntries(guides.files.map(({ path, text }) => [path, text]))).toEqual(named)
    expect(guides.absent).toEqual([])
    expect(blocks(guides.instructions)).toEqual(["Marker: AGENTS.md"])
  })

  it("follows links from guide to guide, however deep, and lists linked guides the folder lacks", async () => {
    const directory = await folderWith({
      "AGENTS.md": [
        "Read [the basics](docs/basics.md), [the setup](</docs/first setup.md>),",
        '[the API](docs/api.md#errors "Errors"), [queries](docs/queries.md?plain=1),',
        "[the notes](docs/release%20notes.md) and [the plan](docs/missing.md).",
        "",
        "[style]: docs/style.md#top",
      ].join("\n"),
      "hub/AGENTS.md": "See [the architecture](docs/architecture.md).",
      "docs/basics.md": "Then read [the details](details/deep.md).",
      "docs/details/deep.md":
        "Back to [the basics](../basics.md), [the root](../../AGENTS.md), [the end](/guides/last.md).",
      "docs/first setup.md": "",
      "docs/api.md": "",
      "docs/queries.md": "",
      "docs/release notes.md": "",
      "docs/style.md": "",
      "hub/docs/architecture.md": "",
      "guides/last.md": "",
    })

    const guides = await readGuides(directory, ["hub/server/x.ts"])

    expect(sortedPaths(guides.files)).toEqual([
      "AGENTS.md",
      "docs/api.md",
      "docs/basics.md",
      "docs/details/deep.md",
      "docs/first setup.md",
      "docs/queries.md",
      "docs/release notes.md",
      "docs/style.md",
      "guides/last.md",
      "hub/AGENTS.md",
      "hub/docs/architecture.md",
    ])
    expect([...guides.absent].sort()).toEqual(
      [...skillGuides.slice(1), "docs/missing.md", "hub/server/AGENTS.md"].sort(),
    )
  })

  it("follows no links to web pages, anchors, other files or places outside the repository", async () => {
    const base = await folderWith({
      "outside.md": "Marker: OUTSIDE",
      "trusted/AGENTS.md": [
        "[web](https://example.com/guide.md) [anchor](#guide.md) [code](hub/server/app.ts)",
        "[up](../outside.md) [root up](/../outside.md) [encoded up](%2E%2E/outside.md)",
      ].join("\n"),
    })

    const guides = await readGuides(join(base, "trusted"), ["README.md"])

    expect([...sortedPaths(guides.files), ...guides.absent].sort()).toEqual([...skillGuides].sort())
  })

  it("fails when the guides folder isn't a folder", async () => {
    const base = await folderWith({ "AGENTS.md": "Marker: ROOT" })

    await expect(readGuides(join(base, "missing"), ["README.md"])).rejects.toThrow(/isn't a folder/)
    await expect(readGuides(join(base, "AGENTS.md"), ["README.md"])).rejects.toThrow(
      /isn't a folder/,
    )
  })
})
