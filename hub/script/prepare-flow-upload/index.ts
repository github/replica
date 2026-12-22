import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { constants, type Dirent } from "node:fs"
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
} from "node:fs/promises"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { z } from "zod"

import { flowJourneySchema, flowRunSchema } from "../../test/flows/schemas.ts"
import { readVideoUploadLimit } from "../read-video-upload-limit/index.ts"
import { baseDirectory, flowNotesSchema, pngSignature, sha } from "./constants.ts"
import type { FlowNotes } from "./types.ts"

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

async function checkMedia(
  root: string,
  filename: string,
  extension: string,
  maximum: number,
  reason: string,
  verifySignature: boolean,
) {
  const resolved = await realpath(filename)
  const rel = relative(root, resolved)
  const stat = await lstat(filename)
  if (rel.startsWith(`..${sep}`) || rel === ".." || !stat.isFile() || stat.isSymbolicLink()) {
    throw new Error("Evidence must be regular files inside the selected run.")
  }
  if (stat.size === 0 || stat.size > maximum) {
    throw new Error(`${rel} is ${stat.size} bytes; limit ${maximum}. ${reason}`)
  }
  if (!verifySignature) return
  const handle = await open(filename, "r")
  try {
    const signature = Buffer.alloc(12)
    const { bytesRead } = await handle.read(signature, 0, signature.length, 0)
    const valid =
      extension === "png"
        ? bytesRead >= 8 && signature.subarray(0, 8).equals(pngSignature)
        : bytesRead >= 12 && signature.toString("ascii", 4, 8) === "ftyp"
    if (!valid) throw new Error(`Invalid ${extension.toUpperCase()} media: ${rel}.`)
  } finally {
    await handle.close()
  }
}

function isExactCleanRun(run: z.infer<typeof flowRunSchema>, commit: string) {
  return (
    run.status === "passed" &&
    run.stable === true &&
    run.finishedAt !== undefined &&
    run.after !== undefined &&
    run.before.commit === commit &&
    run.after.commit === commit &&
    !run.before.dirty &&
    !run.after.dirty &&
    run.before.fingerprint === run.after.fingerprint
  )
}

// Skips comparison images a previous preparation copied into the run.
function isJourneyDirectory(entry: Dirent) {
  return entry.isDirectory() && entry.name !== baseDirectory && !entry.name.startsWith(".")
}

/** Indexes base-commit journeys by ID so head checkpoints can be paired with them. */
async function readBaseJourneys(directories: string[], commit: string) {
  const journeys = new Map<string, { root: string; screenshots: Map<string, string> }>()
  for (const directory of directories) {
    const root = await realpath(resolve(directory))
    const run = flowRunSchema.parse(JSON.parse(await readFile(join(root, "run.json"), "utf8")))
    if (!isExactCleanRun(run, commit)) {
      throw new Error(`Base recordings must be clean, successful runs of commit ${commit}.`)
    }
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!isJourneyDirectory(entry)) continue
      const journey = flowJourneySchema.parse(
        JSON.parse(await readFile(join(root, entry.name, "journey.json"), "utf8")),
      )
      if (entry.name !== journey.id || journey.status !== "passed") {
        throw new Error(`Base journey ${entry.name} is incomplete or failed.`)
      }
      if (journeys.has(journey.id)) {
        throw new Error(`Journey ${journey.id} appears in more than one base recording.`)
      }
      const screenshots = new Map<string, string>()
      for (const screenshot of journey.screenshots) {
        if (!/^media\/[a-z0-9-]+\.png$/.test(screenshot.file)) {
          throw new Error(`Invalid evidence path in base journey ${entry.name}.`)
        }
        screenshots.set(basename(screenshot.file, ".png"), screenshot.file)
      }
      journeys.set(journey.id, { root: join(root, entry.name), screenshots })
    }
  }
  return journeys
}

export async function prepareFlowUpload(
  pr: string,
  directory: string,
  options: {
    expectedHead?: string
    notes?: FlowNotes
    before?: { directories: string[] }
  } = {},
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
  if (options.before && options.expectedHead !== undefined) {
    throw new Error("Automatic PR Artifacts do not include before and after comparisons.")
  }
  let head = options.expectedHead
  let baseCommit: string | undefined
  if (head === undefined) {
    const execute = promisify(execFile)
    const { stdout } = await execute(
      "gh",
      ["pr", "view", pr, "--json", "state,headRefOid,baseRefOid"],
      { timeout: 15_000 },
    )
    const refs = z
      .object({ state: z.literal("OPEN"), headRefOid: sha, baseRefOid: sha })
      .parse(JSON.parse(stdout))
    head = refs.headRefOid
    if (options.before) {
      // Compare with the commit the PR branched from, not the base branch's latest commit.
      const mergeBase = await execute("git", ["merge-base", refs.baseRefOid, head], {
        timeout: 15_000,
      }).catch(() => {
        throw new Error(
          "Could not find the PR's merge base. Fetch the PR base branch and head, then retry.",
        )
      })
      baseCommit = sha.parse(mergeBase.stdout.trim())
    }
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
  if (baseCommit) {
    if (!isExactCleanRun(run, head)) {
      throw new Error("Before and after comparisons need a clean recording of the exact PR head.")
    }
    if (baseCommit === head) {
      throw new Error("The base recording must use a different commit than the PR head.")
    }
  }
  if (options.before && !options.notes) {
    throw new Error("Base recordings are only paired with checkpoints named in journey notes.")
  }
  const baseJourneys =
    options.before && baseCommit
      ? await readBaseJourneys(options.before.directories, baseCommit)
      : undefined
  const entries = (await readdir(root, { withFileTypes: true })).filter(isJourneyDirectory)
  if (!entries.length) throw new Error("The run has no recorded journeys.")
  if (options.notes) {
    const recorded = entries.map((entry) => entry.name).sort()
    const described = Object.keys(options.notes).sort()
    if (recorded.join("\n") !== described.join("\n")) {
      throw new Error(`Notes must describe exactly the recorded journeys: ${recorded.join(", ")}.`)
    }
  }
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
    return text.replace(/[\r\n]/g, " ").replace(/[\\`*_[\]<>|]/g, "\\$&")
  }
  // Stage base images so a failed run keeps the previous comment and its images intact.
  const staging = join(root, `.${baseDirectory}.${randomUUID()}.tmp`)
  try {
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
      const notes = options.notes?.[journey.id]
      const paired = new Set<string>()
      if (notes) {
        const labels = new Map(
          journey.screenshots.map((screenshot) => [
            basename(screenshot.file, ".png"),
            screenshot.label,
          ]),
        )
        const section = [
          "",
          `**Why:** ${markdown(notes.why)}`,
          "",
          "**What changed in this PR:**",
          "",
        ]
        if (!notes.changes.length) section.push("- No visible change in this journey.")
        for (const change of notes.changes) {
          const label = labels.get(change.checkpoint)
          if (label === undefined) {
            throw new Error(
              `Journey ${journey.id} has no checkpoint ${change.checkpoint}; name a recorded checkpoint or list the change under notShown.`,
            )
          }
          section.push(`- At “${markdown(label)}”: ${markdown(change.text)}`)
        }
        for (const text of notes.notShown ?? []) {
          section.push(`- Not shown in this recording: ${markdown(text)}`)
        }
        if (notes.watch) section.push("", `**Watch for:** ${markdown(notes.watch)}`)
        for (const checkpoint of new Set(notes.changes.map((change) => change.checkpoint))) {
          const label = markdown(labels.get(checkpoint)!)
          const after = `./${entry.name}/media/${checkpoint}.png`
          const base = baseJourneys?.get(journey.id)
          const baseFile = base?.screenshots.get(checkpoint)
          section.push("", `#### At “${label}”`, "")
          if (!base || !baseFile) {
            section.push(
              !baseJourneys
                ? "No base recording was prepared, so there is no before screenshot."
                : !base
                  ? "The base recording does not include this journey, so there is no before screenshot."
                  : "The base recording has no matching checkpoint, so there is no before screenshot.",
              "",
              `![After: ${label}](${after})`,
            )
          } else {
            const source = join(base.root, baseFile)
            await checkMedia(
              base.root,
              source,
              "png",
              10_000_000,
              "Screenshots use a 10 MB limit.",
              true,
            )
            const copy = join(root, baseDirectory, entry.name, baseFile)
            const staged = join(staging, entry.name, baseFile)
            await mkdir(dirname(staged), { recursive: true })
            await copyFile(source, staged, constants.COPYFILE_EXCL)
            attachments.push(copy)
            journeyAttachments.push(copy)
            section.push(
              `| Before (\`${baseCommit!.slice(0, 7)}\`) | After (\`${head.slice(0, 7)}\`) |`,
              "| --- | --- |",
              `| ![Before: ${label}](./${baseDirectory}/${entry.name}/${baseFile}) | ![After: ${label}](${after}) |`,
            )
          }
          paired.add(`media/${checkpoint}.png`)
        }
        body.push(...section)
        journeyBody.push(...section)
      }
      for (const file of files) {
        if (!new RegExp(`^media/[a-z0-9-]+\\.${file.extension}$`).test(file.file)) {
          throw new Error(`Invalid evidence path in journey ${entry.name}.`)
        }
        const filename = join(journeyRoot, file.file)
        await checkMedia(
          root,
          filename,
          file.extension,
          file.extension === "mp4" ? limit.bytes : 10_000_000,
          limit.reason,
          options.expectedHead !== undefined || options.before !== undefined,
        )
        if (attachments.includes(filename)) throw new Error("Evidence files must not be repeated.")
        attachments.push(filename)
        journeyAttachments.push(filename)
        if (file.extension === "png" && !paired.has(file.file)) {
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
        journeys.push({
          id: journey.id,
          bodyFile: journeyBodyFile,
          attachments: journeyAttachments,
        })
      }
    }
    if (options.expectedHead === undefined && attachments.length > 50) {
      throw new Error("GitHub accepts at most 50 attachments per comment.")
    }
    if (baseJourneys) {
      await rm(join(root, baseDirectory), { recursive: true, force: true })
      await mkdir(staging, { recursive: true })
      await rename(staging, join(root, baseDirectory))
    }
  } finally {
    await rm(staging, { recursive: true, force: true })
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
  const usage =
    "Usage: npm run flows:prepare-upload -- PR_URL RUN_DIRECTORY --notes NOTES_JSON [--before BASE_RUN_DIRECTORY ...]"
  const [pr, directory, ...flags] = process.argv.slice(2)
  let notesFile: string | undefined
  const before: string[] = []
  for (let index = 0; index < flags.length; index += 2) {
    const value = flags[index + 1]
    if (!value) throw new Error(usage)
    if (flags[index] === "--notes" && notesFile === undefined) notesFile = value
    else if (flags[index] === "--before") before.push(value)
    else throw new Error(usage)
  }
  if (!pr || !directory || !notesFile) throw new Error(usage)
  const notes = flowNotesSchema.parse(JSON.parse(await readFile(notesFile, "utf8")))
  const comparison = before.length ? { directories: before } : undefined
  console.log(
    JSON.stringify(await prepareFlowUpload(pr, directory, { notes, before: comparison }), null, 2),
  )
}
