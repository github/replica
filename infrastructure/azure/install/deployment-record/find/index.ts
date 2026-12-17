import { CommandExecutionError } from "../../../../installer/command/index.ts"
import { blobJson } from "../../blob-json/index.ts"
import { installationNames } from "../../settings.ts"
import type { AzureInstallation, DeploymentSummary } from "../../types.ts"
import { parseDeploymentSummary } from "../parse/index.ts"

// The newest successful deployment of an image, so republished inputs keep the provenance of what runs now.
export async function findDeployment(
  context: Pick<AzureInstallation, "azure" | "config">,
  image: string,
): Promise<DeploymentSummary | undefined> {
  const { azure, config } = context
  const account = installationNames(config).stateAccount
  const listed: unknown = JSON.parse(
    await azure(
      "storage",
      "blob",
      "list",
      "--account-name",
      account,
      "--container-name",
      "terraform",
      "--prefix",
      `${config.name}/deployments/`,
      "--auth-mode",
      "login",
      "--query",
      "[].name",
    ),
  )
  // Record names start with their start time, so a reverse sort is newest first.
  const names = (Array.isArray(listed) ? listed : [])
    .filter((name): name is string => typeof name === "string")
    .sort()
    .reverse()
  for (const blob of names) {
    try {
      const run = await blobJson(context, { account, container: "terraform", blob }).read()
      const summary = run && parseDeploymentSummary(run.value)
      if (summary?.result === "succeeded" && summary.image === image) return summary
    } catch (error) {
      // An unreadable or invalid record is skipped; it can't describe what runs now.
      if (
        (error instanceof CommandExecutionError && error.aborted) ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        throw error
    }
  }
  return undefined
}
