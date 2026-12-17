import { randomUUID } from "node:crypto"

import { CommandExecutionError } from "../../../installer/command/index.ts"
import { blobJson } from "../blob-json/index.ts"
import { installationNames } from "../settings.ts"
import type { AzureInstallation, DeploymentSummary } from "../types.ts"

// A GitHub Actions run URL, when this run is one; checked so a record never carries arbitrary text.
function actionsRun(environment: NodeJS.ProcessEnv): string | undefined {
  const {
    GITHUB_SERVER_URL: server,
    GITHUB_REPOSITORY: repository,
    GITHUB_RUN_ID: id,
  } = environment
  if (
    server &&
    /^https:\/\/[a-z0-9.-]+$/i.test(server) &&
    repository &&
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) &&
    id &&
    /^\d{1,20}$/.test(id)
  )
    return `${server}/${repository}/actions/runs/${id}`
  return undefined
}

// Records each deployment run, including failures, in the state account under <installation>/deployments/.
export async function startDeploymentRecord(
  context: Pick<AzureInstallation, "azure" | "config" | "ui">,
  {
    id = randomUUID(),
    operator,
    sourceCommit,
    sourceDirty,
    environment = process.env,
  }: {
    // The run ID shown as the lock holder, so both records identify the same run.
    id?: string
    operator: string
    sourceCommit: string
    sourceDirty: boolean
    environment?: NodeJS.ProcessEnv
  },
) {
  const { config, ui } = context
  const run = actionsRun(environment)
  let summary: DeploymentSummary = {
    id,
    operation: "deployment",
    result: "started",
    startedAt: new Date().toISOString(),
    operator,
    ...(run ? { run } : {}),
    sourceCommit,
    sourceDirty,
  }
  const store = blobJson(context, {
    account: installationNames(config).stateAccount,
    container: "terraform",
    blob: `${config.name}/deployments/${summary.startedAt.replace(/[:.]/g, "-")}-${summary.id}.json`,
  })
  let written = false
  // Whether the latest summary is stored, so callers don't claim a record they couldn't save.
  let saved = false
  async function save(next: DeploymentSummary) {
    summary = next
    saved = false
    try {
      // The run's own record is unique; later writes only finish it.
      await store.write(summary, written ? await store.etag() : undefined)
      written = true
      saved = true
    } catch (error) {
      if (
        (error instanceof CommandExecutionError && error.aborted) ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        throw error
      const message = `The deployment record at ${store.location.account}/${store.location.container}/${store.location.blob} could not be saved. The deployment itself is unaffected.`
      if (ui.notice) ui.notice("warning", message)
      else ui.status(message)
    }
  }
  await save(summary)
  return {
    get summary() {
      return summary
    },
    get saved() {
      return saved
    },
    async succeed(image: string) {
      await save({ ...summary, result: "succeeded", finishedAt: new Date().toISOString(), image })
      return summary
    },
    // Best effort while another error is already being reported.
    async fail() {
      if (summary.result !== "started") return
      try {
        await save({ ...summary, result: "failed", finishedAt: new Date().toISOString() })
      } catch {
        // Cancellation leaves the record as started; status shows it as an unfinished run.
      }
    },
  }
}
