import { execFileSync } from "node:child_process"
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { reviewDiff } from "./index.ts"

const lines = Array.from({ length: 20 }, (_, index) => `line ${index + 1} · café`)
const original = lines.join("\n")
const changed = `${lines
  .filter((_, index) => index !== 9)
  .map((line, index, kept) =>
    index === 1 || index === kept.length - 1 ? line.toUpperCase() : line,
  )
  .join("\n")}\n`
const wholeFile = [{ start: 1, end: Number.MAX_SAFE_INTEGER }]

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

function git(cwd: string, args: string[], input?: string) {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd,
      encoding: "latin1",
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
      ...(input === undefined ? {} : { input: Buffer.from(input) }),
    },
  )
}

// Commits a file set, changes it, and returns the staged change as a latin1 patch, as the reviewer reads it.
async function changeRepository() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "review-diff-")))
  folders.push(directory)
  const write = async (path: string, content: string | Buffer) => {
    await mkdir(dirname(join(directory, path)), { recursive: true })
    await writeFile(join(directory, path), content)
  }
  git(directory, ["init", "-q", "-b", "main"])
  await write("hub/server/kept.ts", original)
  await write("hub/server/removed.ts", "gone\n")
  await write("hub/script/run.sh", "echo hi\n")
  await write("hub/client/utils/prototype-controls/browser.js", "built\n")
  await write("hub/image.png", Buffer.from([0, 1, 2, 3]))
  git(directory, ["add", "-A"])
  git(directory, ["commit", "-qm", "original"])
  await write("hub/server/kept.ts", changed)
  await write("hub/server/added.ts", "new\n")
  await rm(join(directory, "hub/server/removed.ts"))
  await chmod(join(directory, "hub/script/run.sh"), 0o755)
  await write("hub/client/utils/prototype-controls/browser.js", "rebuilt\n")
  await write("hub/image.png", Buffer.from([0, 1, 2, 4]))
  git(directory, ["add", "-A"])
  const patch = git(directory, [
    "diff",
    "--cached",
    "--binary",
    "--no-color",
    "--no-renames",
    "--no-ext-diff",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "HEAD",
  ])
  return { directory, patch }
}

const addedFile = (path: string) =>
  `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+export {}\n`

describe("reviewDiff", () => {
  it("leaves out generated and binary files, and the rest still applies cleanly", async () => {
    const { directory, patch } = await changeRepository()

    const shown = reviewDiff(patch, { hasFile: () => false })

    expect(shown.skipped).toEqual([
      "hub/client/utils/prototype-controls/browser.js",
      "hub/image.png",
    ])
    expect(shown.diff).not.toMatch(/^index /m)
    expect(shown.diff).not.toContain("prototype-controls/browser.js")
    expect(shown.diff).not.toContain("image.png")
    git(directory, ["reset", "-q", "--hard"])
    git(directory, ["apply", "-"], shown.diff)
    expect(await readFile(join(directory, "hub/server/kept.ts"), "utf8")).toBe(changed)
    expect(await readFile(join(directory, "hub/server/added.ts"), "utf8")).toBe("new\n")
    await expect(stat(join(directory, "hub/server/removed.ts"))).rejects.toThrow()
    expect((await stat(join(directory, "hub/script/run.sh"))).mode & 0o777).toBe(0o755)
  })

  it("numbers changed lines as they are in the head commit", async () => {
    const { patch } = await changeRepository()

    const { files } = reviewDiff(patch, { hasFile: () => false })

    expect(Object.fromEntries(files.map((file) => [file.path, file.changed]))).toEqual({
      "hub/script/run.sh": wholeFile,
      "hub/server/added.ts": [{ start: 1, end: 1 }],
      "hub/server/kept.ts": [
        { start: 2, end: 2 },
        { start: 9, end: 10 },
        { start: 19, end: 19 },
      ],
      "hub/server/removed.ts": wholeFile,
    })
  })

  it("numbers the lines each hunk shows, context included, as they are in the head commit", async () => {
    const { patch } = await changeRepository()

    const { files } = reviewDiff(patch, { hasFile: () => false })

    expect(Object.fromEntries(files.map((file) => [file.path, file.hunks]))).toEqual({
      "hub/script/run.sh": wholeFile,
      "hub/server/added.ts": [{ start: 1, end: 1 }],
      "hub/server/kept.ts": [
        { start: 1, end: 5 },
        { start: 7, end: 12 },
        { start: 16, end: 19 },
      ],
      "hub/server/removed.ts": wholeFile,
    })
  })

  it("shows the lines on either side of a hunk that only removes lines", () => {
    const patch = [
      "diff --git a/hub/a.ts b/hub/a.ts",
      "--- a/hub/a.ts",
      "+++ b/hub/a.ts",
      "@@ -3 +3 @@",
      "-old",
      "+new",
      "@@ -10,2 +9,0 @@",
      "-gone",
      "-also gone",
      "",
    ].join("\n")

    const { files } = reviewDiff(patch, { hasFile: () => false })

    expect(files.map((file) => file.hunks)).toEqual([
      [
        { start: 3, end: 3 },
        { start: 9, end: 10 },
      ],
    ])
  })

  it("leaves out a compiled extension module only when its source is in the commit", () => {
    const extension = ".github/extensions/replica-prototype"
    const sources = new Set([`${extension}/canvas.mts`, "hub/tools/run.mts"])
    const patch = [
      `${extension}/canvas.mts`,
      `${extension}/canvas.mjs`,
      `${extension}/helper.mjs`,
      "hub/tools/run.mjs",
    ]
      .map(addedFile)
      .join("")

    const shown = reviewDiff(patch, { hasFile: (path) => sources.has(path) })

    expect(shown.skipped).toEqual([`${extension}/canvas.mjs`])
    expect(shown.files.map((file) => file.path)).toEqual([
      `${extension}/canvas.mts`,
      `${extension}/helper.mjs`,
      "hub/tools/run.mjs",
    ])
  })

  it("leaves out the extension's copied skill but shows the skills written for it", () => {
    const skills = ".github/extensions/replica-prototype/skills"
    const copied = `${skills}/review-hub-feedback/SKILL.md`
    const written = `${skills}/replica-publish-prototype/SKILL.md`

    const shown = reviewDiff([copied, written].map(addedFile).join(""), { hasFile: () => false })

    expect(shown.skipped).toEqual([copied])
    expect(shown.files.map((file) => file.path)).toEqual([written])
  })
})
