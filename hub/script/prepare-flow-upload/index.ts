import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { lstat, open, readFile, readdir, realpath, rename, unlink } from "node:fs/promises"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { z } from "zod"

import { flowJourneySchema, flowRunSchema } from "../../test/flows/schemas.ts"
import { readVideoUploadLimit } from "../read-video-upload-limit/index.ts"

// Rename replaces an output symlink itself instead of opening its target.
async function writeOutput(path: string, contents: string) {
  const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
  let temporaryCreated = false
  try {
    const handle = await open(
      temporaryPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    )
    temporaryCreated = true
    try {
      await handle.writeFile(contents)
    } finally {
      await handle.close()
    }
    await rename(temporaryPath, path)
    temporaryCreated = false
  } catch (error) {
    if (temporaryCreated) {
      try {
        await unlink(temporaryPath)
      } catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code !== "ENOENT") {
          throw new AggregateError(
            [error, cleanupError],
            "Failed to write flow upload output and remove its temporary file.",
            { cause: cleanupError },
          )
        }
      }
    }
    throw error
  }
}

export async function prepareFlowUpload(
  pr: string,
  directory: string,
  options: { expectedHead?: string } = {},
) {
  const target = new URL(pr)
  const match = /^\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/.exec(target.pathname)
  if (
    target.origin !== "https://github.com" ||
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    !match
  ) {
    throw new Error("Provide a canonical https://github.com/owner/repository/pull/number URL.")
  }
  const repository = match[1]!
  let head = options.expectedHead
  if (head === undefined) {
    const execute = promisify(execFile)
    const { stdout } = await execute("gh", ["pr", "view", pr, "--json", "state,headRefOid"], {
      timeout: 15_000,
    })
    head = z
      .object({ state: z.literal("OPEN"), headRefOid: z.string() })
      .parse(JSON.parse(stdout)).headRefOid
  }
  const limit =
    options.expectedHead === undefined
      ? await readVideoUploadLimit(repository)
      : { bytes: 10_000_000, reason: "Automatic PR Artifacts use a 10 MB limit per file." }
  const root = await realpath(resolve(directory))
  const run = flowRunSchema.parse(JSON.parse(await readFile(join(root, "run.json"), "utf8")))
  if (run.status !== "passed" || !run.stable || !run.after || !run.finishedAt) {
    throw new Error("Only completed successful runs from a stable checkout can be prepared.")
  }
  if (
    options.expectedHead !== undefined &&
    (run.head !== head ||
      run.before.commit !== head ||
      run.after.commit !== head ||
      run.before.dirty ||
      run.after.dirty ||
      run.before.fingerprint !== run.after.fingerprint)
  ) {
    throw new Error("Automatic evidence must match the exact clean PR head.")
  }
  const entries = (await readdir(root, { withFileTypes: true })).filter((entry) =>
    entry.isDirectory(),
  )
  if (!entries.length) throw new Error("The run has no recorded journeys.")
  const attachments: string[] = []
  const header = [
    "## Recorded Hub flows",
    "",
    `Recorded commit: \`${run.before.commit}\`. Uncommitted changes: **${run.before.dirty ? "yes" : "no"}**.`,
    ...(run.base ? [`Comparison base: \`${run.base}\`.`] : []),
    ...(run.head ? [`Requested PR head: \`${run.head}\`.`] : []),
    ...(run.before.commit !== head || run.before.dirty
      ? ["This recording is tooling verification, not evidence for this PR's exact head revision."]
      : []),
    "",
    "Real local Hub with disposable synthetic data. Hosted sign-in and Copilot execution are not covered.",
    "Videos follow the screenshots in the same journey order.",
  ]
  const body = [...header]
  const journeys: { id: string; bodyFile: string; attachments: string[] }[] = []
  function markdown(text: string) {
    return text.replace(/[\r\n]/g, " ").replace(/[\\`*_[\]<>]/g, "\\$&")
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const journeyRoot = join(root, entry.name)
    const journey = flowJourneySchema.parse(
      JSON.parse(await readFile(join(journeyRoot, "journey.json"), "utf8")),
    )
    if (
      entry.name !== journey.id ||
      journey.status !== "passed" ||
      !journey.video ||
      !journey.duration ||
      !journey.screenshots.length
    ) {
      throw new Error(`Journey ${entry.name} is incomplete or failed.`)
    }
    const journeyAttachments: string[] = []
    const heading = [
      "",
      `### ${markdown(journey.title)}`,
      "",
      `${journey.viewport.width} × ${journey.viewport.height}, ${journey.theme} theme.`,
    ]
    body.push(...heading)
    const journeyBody = [...header, ...heading]
    const files = [
      ...journey.screenshots.map((screenshot) => ({ ...screenshot, extension: "png" })),
      { file: journey.video, label: "", extension: "mp4" },
    ]
    for (const file of files) {
      if (!new RegExp(`^media/[a-z0-9-]+\\.${file.extension}$`).test(file.file)) {
        throw new Error(`Invalid evidence path in journey ${entry.name}.`)
      }
      const filename = join(journeyRoot, file.file)
      const resolved = await realpath(filename)
      const rel = relative(root, resolved)
      const stat = await lstat(filename)
      if (rel.startsWith(`..${sep}`) || rel === ".." || !stat.isFile() || stat.isSymbolicLink()) {
        throw new Error("Evidence must be regular files inside the selected run.")
      }
      const maximum = file.extension === "mp4" ? limit.bytes : 10_000_000
      if (stat.size === 0 || stat.size > maximum) {
        throw new Error(
          `${entry.name}/${file.file} is ${stat.size} bytes; limit ${maximum}. ${limit.reason}`,
        )
      }
      if (options.expectedHead !== undefined) {
        const handle = await open(filename, "r")
        try {
          const signature = Buffer.alloc(12)
          const { bytesRead } = await handle.read(signature, 0, signature.length, 0)
          const valid =
            file.extension === "png"
              ? bytesRead >= 8 &&
                signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
              : bytesRead >= 12 && signature.toString("ascii", 4, 8) === "ftyp"
          if (!valid)
            throw new Error(`Invalid ${file.extension.toUpperCase()} media: ${file.file}.`)
        } finally {
          await handle.close()
        }
      }
      if (attachments.includes(filename)) throw new Error("Evidence files must not be repeated.")
      attachments.push(filename)
      journeyAttachments.push(filename)
      if (file.extension === "png") {
        const image = `![${markdown(file.label)}](./${entry.name}/${file.file})`
        body.push("", image)
        journeyBody.push("", image)
      }
    }
    if (options.expectedHead !== undefined) {
      if (journeyAttachments.length > 50) {
        throw new Error("GitHub accepts at most 50 attachments per PR Artifact.")
      }
      const journeyBodyFile = join(root, `comment-${journey.id}.md`)
      await writeOutput(journeyBodyFile, journeyBody.join("\n") + "\n")
      journeys.push({ id: journey.id, bodyFile: journeyBodyFile, attachments: journeyAttachments })
    }
  }
  if (options.expectedHead === undefined && attachments.length > 50) {
    throw new Error("GitHub accepts at most 50 attachments per comment.")
  }
  const bodyFile = join(root, "comment.md")
  await writeOutput(bodyFile, body.join("\n") + "\n")
  await writeOutput(
    join(root, "upload.json"),
    JSON.stringify({ pr, bodyFile, attachments, limit }, null, 2),
  )
  return { pr, bodyFile, attachments, journeys, limit }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [pr, directory, ...extra] = process.argv.slice(2)
  if (!pr || !directory || extra.length) {
    throw new Error("Usage: npm run flows:prepare-upload -- PR_URL RUN_DIRECTORY")
  }
  console.log(JSON.stringify(await prepareFlowUpload(pr, directory), null, 2))
}
