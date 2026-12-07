import { access, lstat, readFile } from "node:fs/promises"
import path from "node:path"

import { readErrorCode } from "../read-error-code/index.mjs"

export type BuildWorkflows = {
  configured: string[]
  present: string[]
  error: string | null
}

const defaultPaths = [".github/workflows/replica.yml"]
const workflowPathPattern = /^\.github\/workflows\/[A-Za-z0-9][A-Za-z0-9_.-]*\.ya?ml$/
const configurationKeys = new Set(["version", "hub", "templates", "builds"])
const maximumConfigurationBytes = 16_384
const invalidConfiguration =
  ".github/replica.json must be a version 1 configuration; builds.workflows must contain 1 to 10 unique .github/workflows/<filename>.yml or .yaml paths (at most 255 characters each)."

/**
 * Reads the checkout's build workflow selection with Hub's rules. Invalid
 * configuration keeps the default workflow and reports why.
 */
export async function readBuildWorkflows(repositoryPath: string): Promise<BuildWorkflows> {
  let configured = defaultPaths
  let error: string | null = null
  try {
    configured = parsePaths(await readConfiguration(repositoryPath)) ?? defaultPaths
  } catch (cause) {
    error = cause instanceof Error ? cause.message : invalidConfiguration
  }
  const present = (
    await Promise.all(
      configured.map(async (workflow) =>
        (await fileExists(path.join(repositoryPath, workflow))) ? workflow : null,
      ),
    )
  ).filter((workflow): workflow is string => workflow !== null)
  return { configured, present, error }
}

async function readConfiguration(repositoryPath: string): Promise<unknown> {
  const directory = path.join(repositoryPath, ".github")
  const file = path.join(directory, "replica.json")
  const directoryStats = await readEntry(directory)
  if (!directoryStats) return { version: 1 }
  if (!directoryStats.isDirectory())
    throw new Error(".github must be a directory without symbolic links.")
  const fileStats = await readEntry(file)
  if (!fileStats) return { version: 1 }
  if (!fileStats.isFile())
    throw new Error(".github/replica.json must be a regular file without symbolic links.")
  if (fileStats.size > maximumConfigurationBytes)
    throw new Error(".github/replica.json exceeds the 16,384-byte configuration limit.")
  try {
    return JSON.parse(await readFile(file, "utf8"))
  } catch {
    throw new Error(".github/replica.json must contain correctly formatted JSON.")
  }
}

async function readEntry(entry: string) {
  try {
    return await lstat(entry)
  } catch (error) {
    if (readErrorCode(error) === "ENOENT") return null
    throw error
  }
}

function parsePaths(value: unknown): string[] | null {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    Object.keys(value).some((key) => !configurationKeys.has(key))
  )
    throw new Error(invalidConfiguration)
  if (value.builds === undefined) return null
  const builds = value.builds
  if (!isRecord(builds) || Object.keys(builds).some((key) => key !== "workflows"))
    throw new Error(invalidConfiguration)
  const workflows = builds.workflows
  if (workflows === undefined) return null
  if (
    !Array.isArray(workflows) ||
    workflows.length < 1 ||
    workflows.length > 10 ||
    !workflows.every(
      (workflow) =>
        typeof workflow === "string" &&
        workflow.length <= 255 &&
        workflowPathPattern.test(workflow),
    )
  )
    throw new Error(invalidConfiguration)
  if (new Set(workflows).size !== workflows.length)
    throw new Error(".github/replica.json builds.workflows must not contain duplicate paths.")
  return workflows as string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function fileExists(filePath: string) {
  try {
    await access(filePath)
    return true
  } catch (error) {
    if (readErrorCode(error) === "ENOENT") return false
    throw error
  }
}
