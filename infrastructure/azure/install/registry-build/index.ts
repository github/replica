import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"

import { CommandExecutionError } from "../../../installer/command/index.ts"
import { transientFailure } from "../../../installer/command/transient-failure/index.ts"
import type { AzureInstallation } from "../types.ts"

// The run finished without publishing the image, as opposed to a request that failed on the way.
export class RegistryBuildFailure extends CommandExecutionError {}

const failed = new Set(["Failed", "Canceled", "Error", "Timeout"])
// The run file sits at the context root, which the Hub build's ignore file leaves out of the image.
const taskFile = ".replica-image-task.yaml"

// Builds and publishes the Hub image with the registry's own build agents, so this machine uploads only the build
// context instead of the image layers. `az acr build` can't use BuildKit, which the Hub Dockerfile's cache mounts need, so
// this runs a task that enables it. Starts the run without waiting, polls it with short separate reads, then reads the
// digest by the run's unique tag.
export async function buildInRegistry(
  { azure, ui, signal }: Pick<AzureInstallation, "azure" | "ui" | "signal">,
  {
    registry,
    loginServer,
    tag,
    directory,
    npmRegistry,
  }: { registry: string; loginServer: string; tag: string; directory: string; npmRegistry?: string },
  { pollDelays = [5_000, 10_000, 15_000], timeout = 4_200_000 }: { pollDelays?: readonly number[]; timeout?: number } = {},
): Promise<string> {
  const image = `${loginServer}/replica-hub:${tag}`
  const build = [
    `-t ${image}`,
    "-f hub/Dockerfile",
    "--platform linux/amd64",
    ...(npmRegistry ? [`--build-arg NPM_REGISTRY=${npmRegistry}`] : []),
    ".",
  ].join(" ")
  // JSON strings are valid YAML, so the values need no further quoting.
  await writeFile(
    join(directory, taskFile),
    `version: v1.1.0\nsteps:\n  - build: ${JSON.stringify(build)}\n    env: ["DOCKER_BUILDKIT=1"]\n  - push: [${JSON.stringify(image)}]\n`,
    { mode: 0o600 },
  )
  const queued: unknown = JSON.parse(
    await azure(
      "acr", "run", "--registry", registry, "--file", taskFile, "--platform", "linux/amd64", "--timeout", "3600",
      "--no-wait", directory,
    ),
  )
  const runId = typeof queued === "object" && queued !== null && "runId" in queued ? queued.runId : undefined
  if (typeof runId !== "string" || !/^[a-z0-9]{1,50}$/i.test(runId))
    throw new Error("Azure did not return an ID for the Hub image build.")
  ui.status(`Building the Hub image in Azure (run ${runId}); checking its progress every few seconds.`)
  const deadline = performance.now() + timeout
  for (let poll = 0; performance.now() < deadline; poll++) {
    await delay(pollDelays[Math.min(poll, pollDelays.length - 1)]!, undefined, signal && { signal })
    let status: unknown
    try {
      const run: unknown = JSON.parse(await azure("acr", "task", "show-run", "--registry", registry, "--run-id", runId))
      status = typeof run === "object" && run !== null && "status" in run ? run.status : undefined
    } catch (error) {
      // The run keeps going in Azure, so a dropped status read is only skipped.
      if (!transientFailure(error)) throw error
      ui.status(`Could not read the status of image build ${runId}; checking again.`)
      continue
    }
    if (status === "Succeeded") {
      const digest: unknown = JSON.parse(
        await azure("acr", "repository", "show", "--name", registry, "--image", `replica-hub:${tag}`, "--query", "digest"),
      )
      if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(digest))
        throw new Error("The registry did not return an immutable digest for the built Hub image.")
      return digest
    }
    if (typeof status === "string" && failed.has(status)) {
      let log: string | undefined
      try {
        log = await azure("acr", "task", "logs", "--registry", registry, "--run-id", runId)
      } catch (error) {
        if (signal?.aborted) throw error
      }
      throw new RegistryBuildFailure(
        `Building the Hub image in Azure failed: run ${runId} ended ${status}. If the build needs a package registry that only this machine can reach, build here instead with --local-image-build.`,
        false,
        1,
        log?.slice(-64 * 1024) || "The build log could not be read.",
      )
    }
  }
  throw new Error(
    `Image build ${runId} did not finish within ${Math.round(timeout / 60_000)} minutes. It may still finish in Azure; check it with az acr task show-run --registry ${registry} --run-id ${runId}, then run Update again.`,
  )
}
