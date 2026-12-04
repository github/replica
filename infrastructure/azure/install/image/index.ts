import { randomUUID } from "node:crypto"
import { readFile, rm } from "node:fs/promises"
import { resolve, join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import type { AzureInstallation, Foundation } from "../types.ts"
import { installationNames } from "../settings.ts"
import { CommandExecutionError } from "../../../installer/command/index.ts"
import { promptForField } from "../../../installer/prompt-for-field/index.ts"
import { promptForRecovery } from "../../../installer/prompt-for-recovery/index.ts"
import { createBuildSnapshot } from "../build-context/index.ts"
import { transientPushFailure } from "../transient-push-failure/index.ts"

export async function publishImage(
  context: AzureInstallation,
  foundation: Foundation,
  // Waits before rebuilding and pushing again after the push lost its connection.
  { pushRetryDelays = [10_000, 30_000, 60_000] }: { pushRetryDelays?: readonly number[] } = {},
): Promise<string> {
  const { run, azure, config, directory, ui, saveNpmRegistry, signal } = context
  const repository = resolve(import.meta.dirname, "../../../..")
  let approval = context.approval
  let pushRetries = 0
  while (true) {
    const metadata = join(directory, `image-${randomUUID()}.json`)
    let snapshot: Awaited<ReturnType<typeof createBuildSnapshot>> | undefined
    let failure: Error
    try {
      const commit = await run("git", ["rev-parse", "HEAD"], { cwd: repository })
      const dirty = await run("git", ["status", "--porcelain", "--untracked-files=normal"], {
        cwd: repository,
      })
      if (approval && (approval.sourceRevision !== commit || approval.sourceStatus !== dirty))
        throw new DOMException(
          "The source revision or working-tree status changed after deployment approval. Restart to review the source before publishing.",
          "AbortError",
        )
      if (dirty && !ui.select)
        throw new DOMException(
          "Unattended image publication requires a clean source checkout. Commit or remove the intended changes, or rerun interactively for separate working-tree consent. Deployment approval does not authorize dirty-source publication.",
          "AbortError",
        )
      if (
        dirty &&
        !approval &&
        !(await ui.confirm(
          "The source checkout has uncommitted changes. Build and publish this working tree?",
        ))
      )
        throw new DOMException(
          "Image publication cancelled; use an approved source checkout.",
          "AbortError",
        )
      snapshot = await createBuildSnapshot(repository, directory, context.signal)
      if (approval && approval.sourceFingerprint !== snapshot.fingerprint)
        throw new DOMException(
          "The Hub build contents changed after deployment approval. Restart to review the source before publishing.",
          "AbortError",
        )
      await azure("acr", "login", "--name", installationNames(config).registry)
      const tag = `${foundation.registry_url}/replica-hub:${commit.slice(0, 12)}-${randomUUID().slice(0, 8)}`
      await run("docker", [
        "buildx",
        "build",
        "--platform",
        "linux/amd64",
        "--file",
        join(snapshot.directory, "hub/Dockerfile"),
        "--tag",
        tag,
        "--metadata-file",
        metadata,
        "--push",
        ...(config.npmRegistry ? ["--build-arg", `NPM_REGISTRY=${config.npmRegistry}`] : []),
        snapshot.directory,
      ])
      const result: unknown = JSON.parse(await readFile(metadata, "utf8"))
      const digest =
        typeof result === "object" && result !== null && "containerimage.digest" in result
          ? result["containerimage.digest"]
          : undefined
      if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(digest))
        throw new Error("Docker did not return an immutable image digest.")
      ui.recoveryNotice?.()
      return `${foundation.registry_url}/replica-hub@${digest}`
    } catch (error) {
      if (
        (error instanceof CommandExecutionError && error.aborted) ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        throw error
      failure = error instanceof Error ? error : new Error("Image publication failed.")
    } finally {
      await snapshot?.cleanup()
      await rm(metadata, { force: true })
    }
    if (transientPushFailure(failure) && pushRetries < pushRetryDelays.length) {
      const wait = pushRetryDelays[pushRetries++]!
      ui.status(
        `Pushing the Hub image lost its network connection. Building and pushing again in ${wait / 1_000}s (retry ${pushRetries} of ${pushRetryDelays.length}); Docker reuses its build cache and skips layers the registry already has.`,
      )
      await delay(wait, undefined, signal && { signal })
      continue
    }
    const choice = await promptForRecovery(ui, {
      error: failure,
      question: "How would you like to recover image publication?",
      message: `Container npm proxy: ${config.npmRegistry ? "configured" : "not configured; public npm access is required"}. Docker does not inherit host npm settings.\nRetry affects image publication only, not infrastructure or database work. A previous attempt may already have published a candidate image.`,
      actions: [
        { label: "Retry image build and publication", value: "retry" },
        ...(saveNpmRegistry && (ui.field || ui.text)
          ? [{ label: "Set or change the npm proxy, then retry", value: "registry" }]
          : []),
      ],
      details: `Container npm registry: ${config.npmRegistry ?? "not configured; public npm access is required"}.\nCheck the build error, Docker/Buildx, network access, and ACR push permissions. A previous attempt may have published a candidate image.`,
    })
    if (choice === "registry" && saveNpmRegistry && (ui.field || ui.text)) {
      const registry = await promptForField(ui, "npmRegistry", config.npmRegistry)
      await saveNpmRegistry(registry)
      config.npmRegistry = registry
      ui.status("Saved the npm proxy for this installation. Retrying image publication.")
    } else if (choice !== "retry") {
      throw new Error("Choose a supported image recovery action.")
    }
    if (ui.notice) ui.notice("info", "Retrying image build and publication.")
    else ui.status("Retrying image build and publication.")
  }
}
