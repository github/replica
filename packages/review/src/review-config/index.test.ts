import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { loadReviewConfig, renderPrompt } from "./index.ts"

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

// A folder with a prompt and a method file. `write` saves a config that uses them.
async function configFile() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "review-config-")))
  folders.push(directory)
  await writeFile(join(directory, "prompt.md"), "{{diff}}")
  await writeFile(join(directory, "method.md"), "method")
  const file = join(directory, "config.json")
  const write = (settings: { removeSections?: string[]; reviewers?: string[]; panel?: string[] }) =>
    writeFile(
      file,
      JSON.stringify({
        model: "model",
        removeSections: settings.removeSections,
        concurrency: 1,
        timeoutMinutes: 1,
        prompt: "prompt.md",
        reviewers: (settings.reviewers ?? ["reviewer"]).map((name) => ({
          name,
          method: ["method.md"],
        })),
        panel: settings.panel,
      }),
    )
  return { file, write }
}

describe("renderPrompt", () => {
  it("puts the diff in verbatim, after the other placeholders", () => {
    const diff = '+const text = "$& $1 $$ {{root}} {{skipped}} {{diff}}"'

    expect(
      renderPrompt("{{root}} skips {{skipped}}.\n{{diff}}", { root: "/tmp/r", skipped: [], diff }),
    ).toBe(`/tmp/r skips none.\n${diff}`)
    expect(
      renderPrompt("{{skipped}}", { root: "/tmp/r", skipped: ["a.js", "b.png"], diff: "" }),
    ).toBe("`a.js`, `b.png`")
  })
})

describe("loadReviewConfig", () => {
  it("removes only sections the runtime's system prompt has", async () => {
    const { file, write } = await configFile()

    await write({ removeSections: ["tone", "tool_efficiency"] })
    expect((await loadReviewConfig(file)).removeSections).toEqual(["tone", "tool_efficiency"])
    await write({ removeSections: ["tone", "brevity"] })
    await expect(loadReviewConfig(file)).rejects.toThrow(/brevity/)
  })

  it("rejects a panel that names a reviewer the config doesn't have", async () => {
    const { file, write } = await configFile()

    await write({ reviewers: ["replica", "codex", "pstack"], panel: ["replica", "codex"] })
    expect((await loadReviewConfig(file)).panel).toEqual(["replica", "codex"])
    await write({ reviewers: ["replica", "codex", "pstack"], panel: ["replica", "codx"] })
    await expect(loadReviewConfig(file)).rejects.toThrow(/codx/)
  })

  // Catches a shipped config the runtime no longer accepts, such as after an SDK upgrade.
  it("loads the shipped panel with a method for each reviewer and a prompt that gets the diff", async () => {
    const settings = await loadReviewConfig()

    for (const name of settings.panel) {
      const reviewer = settings.reviewers.find((candidate) => candidate.name === name)
      expect(reviewer?.method.trim()).toBeTruthy()
    }
    expect(settings.prompt).toContain("{{diff}}")
  })
})
