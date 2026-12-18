import { appendFile, copyFile, lstat, mkdir, readdir, readFile, realpath } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { flowJourneySchema, flowRunSchema } from "../../test/flows/schemas.ts"

export async function stageFlowEvidence(
  runDirectory: string,
  destination: string,
  head: string,
  ids: string[],
) {
  const root = await realpath(runDirectory)
  async function regularFile(path: string) {
    const source = join(root, path)
    if ((await realpath(source)) !== source || !(await lstat(source)).isFile()) {
      throw new Error(`Not a regular evidence file: ${path}`)
    }
    return source
  }
  async function readManifest(path: string) {
    const manifest: unknown = JSON.parse(await readFile(await regularFile(path), "utf8"))
    return manifest
  }
  async function stage(category: "passed" | "diagnostics", path: string) {
    const source = await regularFile(path)
    const target = join(destination, category, path)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
  }
  const run = flowRunSchema.parse(await readManifest("run.json"))
  if (
    run.status === "running" ||
    !run.finishedAt ||
    !run.stable ||
    run.head !== head ||
    run.before.commit !== head ||
    run.after?.commit !== head ||
    run.before.dirty ||
    run.after.dirty ||
    run.before.fingerprint !== run.after.fingerprint
  ) {
    throw new Error("Journey evidence was not recorded on the exact clean PR head.")
  }
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
  ) {
    throw new Error("Expected unique selected journey IDs.")
  }
  const entries = await readdir(root, { withFileTypes: true })
  const passed: string[] = []
  const failed: string[] = []
  for (const id of ids) {
    if (!entries.some((entry) => entry.isDirectory() && entry.name === id)) {
      failed.push(id)
      continue
    }
    const manifest = `${id}/journey.json`
    let hasManifest = false
    let media: string[] = []
    try {
      const journey = flowJourneySchema.parse(await readManifest(manifest))
      if (journey.id !== id) throw new Error(`Journey manifest does not match ${id}.`)
      hasManifest = true
      if (journey.status === "passed") {
        if (
          journey.video !== "media/flow.mp4" ||
          !journey.duration ||
          !journey.screenshots.length ||
          journey.screenshots.some(({ file }) => !/^media\/[a-z0-9-]+\.png$/.test(file))
        ) {
          throw new Error(`Incomplete or invalid media for ${id}.`)
        }
        const files = [journey.video, ...journey.screenshots.map(({ file }) => file)]
        await Promise.all(files.map((file) => regularFile(`${id}/${file}`)))
        media = files
      }
    } catch (error) {
      console.error(`Cannot stage passing evidence for ${id}:`, error)
    }

    if (!media.length) {
      failed.push(id)
      if (hasManifest) await stage("diagnostics", manifest)
      const directory = await readdir(join(root, id), { withFileTypes: true })
      if (directory.some((entry) => entry.name === "diagnostics" && entry.isDirectory())) {
        const diagnostics = await readdir(join(root, id, "diagnostics"))
        for (const name of ["trace.zip", "failure.png"]) {
          if (diagnostics.includes(name)) await stage("diagnostics", `${id}/diagnostics/${name}`)
        }
      }
      continue
    }
    for (const path of media) {
      await stage("passed", `${id}/${path}`)
    }
    await stage("passed", manifest)
    passed.push(id)
  }
  if (passed.length) await stage("passed", "run.json")
  if (
    failed.length &&
    entries.some((entry) => failed.includes(entry.name) && entry.isDirectory())
  ) {
    await stage("diagnostics", "run.json")
  }
  return { passed, failed }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [run, destination, head, ...ids] = process.argv.slice(2)
  if (!run || !destination || !head) {
    throw new Error("Usage: stage-flow-evidence RUN_DIRECTORY DESTINATION HEAD_SHA ID [ID ...]")
  }
  const result = await stageFlowEvidence(run, destination, head, ids)
  const summary = [
    "",
    `Recorded: ${result.passed.join(", ") || "none"}`,
    "",
    `Failed or missing: ${result.failed.join(", ") || "none"}`,
    "",
  ].join("\n")
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary)
  }
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, "staged=true\n")
  }
  if (result.failed.length) process.exitCode = 1
}
