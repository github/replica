import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { stripVTControlCharacters } from "node:util"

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
  {
    azure,
    run,
    config,
    ui,
    signal,
  }: Pick<AzureInstallation, "azure" | "run" | "config" | "ui" | "signal">,
  {
    registry,
    loginServer,
    tag,
    directory,
    npmRegistry,
  }: {
    registry: string
    loginServer: string
    tag: string
    directory: string
    npmRegistry?: string
  },
  {
    pollDelays = [5_000, 10_000, 15_000],
    timeout = 4_200_000,
  }: { pollDelays?: readonly number[]; timeout?: number } = {},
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
    // Each step otherwise stops after ten minutes, shorter than a cold build.
    `version: v1.1.0\nstepTimeout: 3600\nsteps:\n  - build: ${JSON.stringify(build)}\n    env: ["DOCKER_BUILDKIT=1"]\n  - push: [${JSON.stringify(image)}]\n`,
    { mode: 0o600 },
  )
  // With --no-wait the Azure CLI prints nothing on standard output and reports the queued run's ID only as a warning.
  let reported = ""
  await run(
    "az",
    [
      "acr",
      "run",
      "--registry",
      registry,
      "--file",
      taskFile,
      "--platform",
      "linux/amd64",
      "--timeout",
      "3600",
      "--no-wait",
      directory,
      "--subscription",
      config.azure.subscriptionId,
      "--output",
      "json",
    ],
    { onStderr: (text) => (reported = text), ...(signal && { signal }) },
  )
  const runId = /Queued a run with ID: ([a-z0-9]{1,50})\b/i.exec(reported)?.[1]
  if (!runId)
    throw new Error(
      "Azure queued the Hub image build without reporting its ID. Check recent runs with az acr task list-runs, then run Update again.",
    )
  ui.status(
    `Building the Hub image in Azure (run ${runId}); checking its progress every few seconds.`,
  )
  const deadline = performance.now() + timeout
  for (let poll = 0; performance.now() < deadline; poll++) {
    await delay(pollDelays[Math.min(poll, pollDelays.length - 1)]!, undefined, signal && { signal })
    let status: unknown
    try {
      const run: unknown = JSON.parse(
        await azure("acr", "task", "show-run", "--registry", registry, "--run-id", runId),
      )
      status = typeof run === "object" && run !== null && "status" in run ? run.status : undefined
    } catch (error) {
      // The run keeps going in Azure, so a dropped status read is only skipped.
      if (!transientFailure(error)) throw error
      ui.status(`Could not read the status of image build ${runId}; checking again.`)
      continue
    }
    if (status === "Succeeded") {
      let digest: unknown
      try {
        digest = JSON.parse(
          await azure(
            "acr",
            "repository",
            "show",
            "--name",
            registry,
            "--image",
            `replica-hub:${tag}`,
            "--query",
            "digest",
          ),
        )
      } catch (error) {
        // The image is already published, so a dropped read is repeated rather than building again.
        if (!transientFailure(error)) throw error
        ui.status(`Could not read the digest of image build ${runId}; checking again.`)
        continue
      }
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
        `Building the Hub image in Azure failed: run ${runId} ended ${status}. If the build needs a package registry that only this machine can reach, build on this machine instead: choose that in recovery, or run setup without --registry-image-build.`,
        false,
        1,
        stripVTControlCharacters(log ?? "")
          .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
          .slice(-64 * 1024)
          .trim() || "The build log could not be read.",
      )
    }
  }
  throw new Error(
    `Image build ${runId} did not finish within ${Math.round(timeout / 60_000)} minutes. It may still finish in Azure; check it with az acr task show-run --registry ${registry} --run-id ${runId}, then run Update again.`,
  )
}
