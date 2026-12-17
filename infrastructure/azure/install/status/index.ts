import { CommandExecutionError } from "../../../installer/command/index.ts"
import { blobJson } from "../blob-json/index.ts"
import { parseDeploymentSummary } from "../deployment-record/parse/index.ts"
import { describeHolder, lockHolder } from "../lease/holder/index.ts"
import { readBlobLease } from "../lease/read/index.ts"
import { findMissingAccess } from "../operator-access/index.ts"
import { installationNames } from "../settings.ts"
import { sharedInputs, type SharedTarget } from "../shared-inputs/index.ts"
import type { AzureInstallation, DeploymentSummary } from "../types.ts"

const describeRun = (run: DeploymentSummary) =>
  `${run.result} | started ${run.startedAt}${run.finishedAt ? `, finished ${run.finishedAt}` : ""} | by ${run.operator} | source ${run.sourceCommit}${run.sourceDirty ? " with uncommitted changes" : ""}${run.image ? ` | image ${run.image}` : ""}${run.run ? ` | ${run.run}` : ""}`

// Read-only report of who deployed what, current locks, and whether the signed-in identity can deploy.
export async function describeInstallation(
  context: Pick<AzureInstallation, "azure">,
  target: SharedTarget,
): Promise<string> {
  const { azure } = context
  const unreadable = (error: unknown) => {
    if (
      (error instanceof CommandExecutionError && error.aborted) ||
      (error instanceof DOMException && error.name === "AbortError")
    )
      throw error
    return `could not be read (${error instanceof Error ? error.message : "unknown error"})`
  }
  const names = installationNames({
    name: target.name,
    azure: { subscriptionId: target.subscriptionId },
  })
  const lines = [`Installation ${target.name} in subscription ${target.subscriptionId}`]
  let loaded: Awaited<ReturnType<ReturnType<typeof sharedInputs>["read"]>> = undefined
  try {
    loaded = await sharedInputs(context, target).read()
    lines.push(
      loaded
        ? `Shared inputs: revision ${loaded.record.revision}, updated by ${loaded.record.updatedBy} at ${loaded.record.updatedAt}.`
        : "Shared inputs: not published. Its operator can publish them with --publish-inputs.",
    )
  } catch (error) {
    lines.push(`Shared inputs: ${unreadable(error)}.`)
  }
  const last = loaded?.record.lastDeployment
  lines.push(
    last
      ? `Last successful deployment: ${describeRun(last)}`
      : "Last successful deployment: not recorded.",
  )
  try {
    const listed: unknown = JSON.parse(
      await azure(
        "storage",
        "blob",
        "list",
        "--account-name",
        names.stateAccount,
        "--container-name",
        "terraform",
        "--prefix",
        `${target.name}/deployments/`,
        "--auth-mode",
        "login",
        "--query",
        "[].name",
      ),
    )
    const recent = (
      Array.isArray(listed) ? listed.filter((name): name is string => typeof name === "string") : []
    )
      .sort()
      .reverse()
      .slice(0, 5)
    lines.push(recent.length ? "Recent runs (newest first):" : "Recent runs: none recorded.")
    for (const blob of recent) {
      try {
        const run = await blobJson(context, {
          account: names.stateAccount,
          container: "terraform",
          blob,
        }).read()
        lines.push(`- ${run ? describeRun(parseDeploymentSummary(run.value)) : "removed"}`)
      } catch (error) {
        lines.push(`- ${blob} ${unreadable(error)}`)
      }
    }
  } catch (error) {
    lines.push(`Recent runs: ${unreadable(error)}.`)
  }
  for (const [label, account, container, blob] of [
    ["Installation lock", names.stateAccount, "terraform", `${target.name}/installer.lock`],
    ["Release lock", `${target.name.replaceAll("-", "")}hub`, "releases", "deployment.lock"],
  ] as const) {
    try {
      const lease = (await readBlobLease(context, account, container, blob)) as Record<
        string,
        unknown
      > | null
      lines.push(
        lease?.status === "unlocked"
          ? `${label}: unlocked.`
          : `${label}: ${String(lease?.state ?? "unknown")} (${String(lease?.duration ?? "unknown")}) at ${account}/${container}/${blob}. ${describeHolder(await lockHolder(context, account, container, blob).read())}`,
      )
    } catch (error) {
      lines.push(`${label}: ${unreadable(error)}.`)
    }
  }
  if (loaded) {
    const missing = await findMissingAccess({ azure, config: loaded.record.config })
    lines.push(
      missing.length
        ? `Your access: missing\n- ${missing.join("\n- ")}`
        : "Your access: sufficient for Update, including access through groups.",
    )
  } else lines.push("Your access: not checked until shared inputs are published.")
  return lines.join("\n")
}
