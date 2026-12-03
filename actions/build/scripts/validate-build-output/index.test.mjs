import assert from "node:assert/strict"
import { mkdir, readdir, symlink, truncate, writeFile } from "node:fs/promises"
import path from "node:path"
import { describe, it } from "node:test"

import { buildRoot } from "../../test/build-root/index.mjs"
import { temporaryDirectory } from "../../test/temporary-directory/index.mjs"

import { validateBuildOutput } from "./index.mjs"

describe("validateBuildOutput()", () => {
  it("validates the retained Controls asset without trusting source definitions", async () => {
    const root = await buildRoot()
    const file = path.join(root, "dist", "controls.replica.json")
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        scope: "page",
        controls: [
          {
            id: "title",
            label: "Title",
            type: "text",
            default: "Default",
            binding: { type: "field", selector: "#title" },
          },
        ],
      }),
    )
    assert.ok(
      (await validateBuildOutput(root)).files.some(
        (entry) => entry.path === "controls.replica.json",
      ),
    )
    await writeFile(file, '{"version":99}')
    await assert.rejects(validateBuildOutput(root), /controls\.replica\.json/)
    await writeFile(file, " ".repeat(256_001))
    await assert.rejects(validateBuildOutput(root), /controls\.replica\.json/)
  })
  it("returns sorted files and byte counts", async () => {
    const root = await buildRoot()
    await writeFile(path.join(root, "dist", "assets", "z.js"), "z")
    await writeFile(path.join(root, "dist", ".headers"), "headers")

    assert.deepEqual(await validateBuildOutput(root), {
      bytes: 23,
      files: [
        { path: ".headers", bytes: 7 },
        { path: "assets/z.js", bytes: 1 },
        { path: "index.html", bytes: 15 },
      ],
    })
  })

  it("accepts a 100 MiB index and rejects one additional byte", async () => {
    const root = await buildRoot()
    const index = path.join(root, "dist", "index.html")
    const maximumBytes = 100 * 1024 * 1024
    await truncate(index, maximumBytes)

    assert.deepEqual(await validateBuildOutput(root), {
      bytes: maximumBytes,
      files: [{ path: "index.html", bytes: maximumBytes }],
    })

    await truncate(index, maximumBytes + 1)

    await assert.rejects(
      validateBuildOutput(root),
      new Error(
        "Build output file index.html is 100.1 MiB, more than the 100 MiB Hub accepts for one file. Compress or split it, or load it from another host.",
      ),
    )
  })

  it("accepts 200 MiB of output and explains one additional byte", async () => {
    const root = await buildRoot()
    await writeFile(path.join(root, "dist", "index.html"), "hi")
    await writeFile(path.join(root, "dist", "assets", "app.js.map"), "")
    await truncate(path.join(root, "dist", "assets", "app.js.map"), 100 * 1024 * 1024)
    await writeFile(path.join(root, "dist", "video.mp4"), "")
    await truncate(path.join(root, "dist", "video.mp4"), 100 * 1024 * 1024 - 2)

    assert.equal((await validateBuildOutput(root)).bytes, 200 * 1024 * 1024)

    await truncate(path.join(root, "dist", "video.mp4"), 100 * 1024 * 1024 - 1)
    await assert.rejects(
      validateBuildOutput(root),
      new Error(
        [
          'Build output in "dist" is 200.1 MiB, more than the 200 MiB Hub accepts.',
          "Largest files:",
          "     100 MiB  assets/app.js.map",
          "     100 MiB  video.mp4",
          "     2 bytes  index.html",
          "Largest folders:",
          "     100 MiB  assets/",
          "To reduce it:",
          "  - Turn off source maps (*.map, 100 MiB) for prototype builds.",
          "  - Compress or resize large images and video, or load them from another host.",
          '  - Check that "dist" contains only the built app, not dependencies or source files.',
          "Remove at least 1 byte to fit the 200 MiB limit; the output is 200.1 MiB.",
        ].join("\n"),
      ),
    )
  })

  it("lists only the ten largest files in a size explanation", async () => {
    const root = await buildRoot()
    for (let index = 0; index < 12; index += 1) {
      await writeFile(
        path.join(root, "dist", "assets", `chunk-${index}.js`),
        "x".repeat(index + 100),
      )
    }

    const error = await validateBuildOutput(root, { maxTotalBytes: 10 }).catch((value) => value)

    const listed = error.message.split("\n").filter((line) => line.includes("chunk-"))
    assert.equal(listed.length, 10)
    assert.match(listed[0], /111 bytes {2}assets\/chunk-11\.js$/)
    assert.match(listed[9], /102 bytes {2}assets\/chunk-2\.js$/)
  })

  it("rejects symbolic links", async () => {
    const root = await buildRoot()
    await symlink("index.html", path.join(root, "dist", "linked.html"))

    await assert.rejects(
      validateBuildOutput(root),
      new Error(
        "Build output may contain only files and directories. Remove this unsupported entry: linked.html",
      ),
    )
  })

  it("rejects a symbolic link used as dist", async () => {
    const root = await temporaryDirectory()
    const target = await buildRoot()
    await symlink(path.join(target, "dist"), path.join(root, "dist"))

    await assert.rejects(
      validateBuildOutput(root),
      new Error("Build dist/ must be a directory. Symbolic links and files are not allowed."),
    )
  })

  it("rejects paths that differ only by case", async (context) => {
    const root = await buildRoot()
    await writeFile(path.join(root, "dist", "logo.svg"), "first")
    await writeFile(path.join(root, "dist", "Logo.svg"), "second")

    const entries = await readdir(path.join(root, "dist"))
    if (!entries.includes("logo.svg") || !entries.includes("Logo.svg")) {
      context.skip("The filesystem cannot create paths that differ only by case.")
      return
    }

    await assert.rejects(
      validateBuildOutput(root),
      /Build output paths differ only by letter case and cannot both be packaged:/,
    )
  })

  it("rejects unsupported path names", async () => {
    const root = await buildRoot()
    await writeFile(path.join(root, "dist", "CON"), "reserved")

    await assert.rejects(
      validateBuildOutput(root),
      new Error(
        "Build output path must use printable ASCII names that work on Windows and Unix: CON",
      ),
    )
  })

  it("rejects the path name Hub reserves", async () => {
    const root = await buildRoot()
    await mkdir(path.join(root, "dist", "assets", ".replica-internal"))
    await writeFile(path.join(root, "dist", "assets", ".replica-internal", "app.js"), "app")

    await assert.rejects(
      validateBuildOutput(root),
      new Error(
        "Build output path must not use .replica-internal, which Hub reserves: assets/.replica-internal",
      ),
    )
  })

  it("enforces all configured build output limits", async () => {
    const entryRoot = await buildRoot()
    await writeFile(path.join(entryRoot, "dist", "extra.txt"), "x")
    await assert.rejects(
      validateBuildOutput(entryRoot, { maxEntries: 2 }),
      /Build output in "dist" has more than 2 files and folders\.\nFolders with the most files counted so far:\n.*\(top level\)\nCheck that "dist" contains only the built app/,
    )

    const depthRoot = await buildRoot()
    await writeFile(path.join(depthRoot, "dist", "assets", "z.js"), "z")
    await assert.rejects(
      validateBuildOutput(depthRoot, { maxPathDepth: 1 }),
      new Error("Build output path exceeds the maximum depth of 1: assets/z.js"),
    )

    const fileRoot = await buildRoot()
    await assert.rejects(
      validateBuildOutput(fileRoot, { maxFileBytes: 14 }),
      new Error(
        "Build output file index.html is 15 bytes, more than the 14 bytes Hub accepts for one file. Compress or split it, or load it from another host.",
      ),
    )

    const totalRoot = await buildRoot()
    await writeFile(path.join(totalRoot, "dist", "extra.txt"), "x")
    await assert.rejects(
      validateBuildOutput(totalRoot, { maxTotalBytes: 15 }),
      /Build output in "dist" is 16 bytes, more than the 15 bytes Hub accepts\./,
    )
  })

  it("rejects non-ASCII output paths", async () => {
    const root = await buildRoot()
    await writeFile(path.join(root, "dist", "ſ.txt"), "ambiguous")

    await assert.rejects(
      validateBuildOutput(root),
      new Error(
        "Build output path must use printable ASCII names that work on Windows and Unix: ſ.txt",
      ),
    )
  })
})
