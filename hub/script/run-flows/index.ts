import { execFile, spawn } from "node:child_process"
import { appendFile, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { flowJourneySchema, flowRunSchema } from "../../test/flows/schemas.ts"
import { readFlowRevision } from "../read-flow-revision/index.ts"

export async function runFlows(args: string[]) {
  const root = fileURLToPath(new URL("../../", import.meta.url))
  const parent = join(root, ".local/flow-evidence")
  await mkdir(parent, { recursive: true })
  const output = await mkdtemp(join(parent, "run-"))
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `run_directory=${output}\n`)
  }
  const before = await readFlowRevision(root)
  const manifest = flowRunSchema.parse({
    version: 1,
    startedAt: new Date().toISOString(),
    before,
    base: process.env.FLOW_BASE_SHA || undefined,
    head: process.env.FLOW_HEAD_SHA || undefined,
    status: "running",
  })
  const manifestFile = join(output, "run.json")
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2))
  console.log(`Flow evidence: ${output}`)
  async function execute(file: string, parameters: string[]) {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(file, parameters, {
        cwd: root,
        env: {
          ...process.env,
          DOTENV_CONFIG_PATH: "/dev/null",
          REPLICA_FLOW_OUTPUT: output,
        },
        stdio: "inherit",
      })
      child.once("error", reject)
      child.once("exit", (code, signal) =>
        code === 0 ? resolve() : reject(new Error(`Flow command failed (${signal ?? code}).`)),
      )
    })
  }
  try {
    for (const tool of ["ffmpeg", "ffprobe"]) {
      try {
        await promisify(execFile)(tool, ["-version"])
      } catch (error) {
        throw new Error(`Install ${tool} before recording MP4 flow evidence.`, { cause: error })
      }
    }
    const npm = process.env.npm_execpath
    if (!npm) throw new Error("Start this command with npm run test:flows.")
    await execute(process.execPath, [npm, "run", "build:runtime"])
    await execute(process.execPath, [
      join(root, "node_modules/vitest/vitest.mjs"),
      "run",
      "--project=flows",
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${join(output, "tests.json")}`,
      ...args,
    ])
    const journeys = (await readdir(output, { withFileTypes: true })).filter((entry) =>
      entry.isDirectory(),
    )
    if (!journeys.length) throw new Error("No journeys were recorded.")
    for (const entry of journeys) {
      const journey = flowJourneySchema.parse(
        JSON.parse(await readFile(join(output, entry.name, "journey.json"), "utf8")),
      )
      if (journey.status !== "passed" || !journey.video || !journey.screenshots.length) {
        throw new Error(`Journey ${journey.id} did not produce complete successful evidence.`)
      }
    }
    manifest.status = "passed"
  } finally {
    manifest.after = await readFlowRevision(root)
    manifest.stable = before.fingerprint === manifest.after.fingerprint
    if (manifest.status === "running" || !manifest.stable) manifest.status = "failed"
    manifest.finishedAt = new Date().toISOString()
    await writeFile(manifestFile, JSON.stringify(manifest, null, 2))
    console.log(`Flow result: ${manifest.status}. Evidence: ${output}`)
  }
  if (!manifest.stable) throw new Error("The checkout changed during capture; rerun the flow.")
  return output
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runFlows(process.argv.slice(2))
}
