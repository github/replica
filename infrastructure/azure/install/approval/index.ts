import { resolve } from "node:path"

import { installationNames } from "../settings.ts"
import type { AzureInstallation, DeploymentApproval, DeploymentSummary } from "../types.ts"
import { sourceAncestry } from "../source-ancestry/index.ts"
import { guidedPostgresProfile, type PostgresProfile } from "../profile.ts"
import { createBuildSnapshot } from "../build-context/index.ts"

function describePrivatePreview({ privatePreview: choice }: AzureInstallation["config"]) {
  const writer = choice?.publishing
    ? ` Publishing on with a create-only grant on Hub's identity; Hub administrators choose repositories in Hub.${choice.writerRepositoryIds.length ? ` Repositories ${choice.writerRepositoryIds.join(", ")} start switched on.` : ""}`
    : " Publishing off."
  if (choice?.reader === "on")
    return `on. Reader ${readerLocation(choice.hostname)}, its identity, ingress and grants are created or updated, and Hub opens Builds in a new tab${choice.inline ? " and inline" : ""}.${writer}`
  if (choice?.reader === "removed")
    return "remove. The reader app, its hostname and every reader and writer grant are deleted; published Builds are kept."
  return `off. No reader ingress; an existing disabled reader is kept and its grant is limited to deny listing.${writer}`
}

function describePublicShare({ publicShare: choice }: AzureInstallation["config"]) {
  if (choice?.reader === "on")
    return `on. Export storage account and container, reader ${choice.hostname ? `on its generated hostname and ${choice.hostname} (DNS records are printed if missing)` : "on its generated hostname"}, its identity and grants, and Hub's container-scoped export grant are created or updated.${choice.allowSharedSite ? " Non-production shared-site override accepted: Hub keeps its generated hostname." : ""}`
  if (choice?.reader === "removed")
    return "remove. The reader app, its hostname and every reader grant are deleted. If sharing was on, Hub revokes every existing public link permanently and deletes their copies; export storage is kept, with Hub's export grant for that cleanup."
  return "off. No public links. Nothing is created; an existing reader is kept without ingress. If sharing was on, Hub revokes every existing public link permanently and deletes their copies; export storage and Hub's export grant are kept for that cleanup."
}

const readerLocation = (hostname: string | undefined) =>
  hostname ? `on ${hostname} (DNS records are printed if missing)` : "on its generated hostname"

export async function approveDeployment(
  {
    config,
    directory,
    run,
    ui,
    signal,
  }: Pick<AzureInstallation, "config" | "directory" | "run" | "ui" | "signal">,
  postgres: PostgresProfile = guidedPostgresProfile,
  {
    lastDeployment,
    localChanges,
    liveImage,
  }: {
    lastDeployment?: DeploymentSummary
    localChanges?: { revision: number; names: string[] }
    // The image Hub runs now, when it could be read.
    liveImage?: string
  } = {},
): Promise<DeploymentApproval> {
  const repository = resolve(import.meta.dirname, "../../../..")
  const sourceRevision = await run("git", ["rev-parse", "HEAD"], { cwd: repository })
  const sourceStatus = await run("git", ["status", "--porcelain", "--untracked-files=normal"], {
    cwd: repository,
  })
  if (sourceStatus && !ui.select)
    throw new Error(
      "Unattended deployment requires a clean source checkout. Commit the intended changes, or rerun interactively to review publication of the working tree. No cloud changes were started.",
    )
  const deployed =
    lastDeployment &&
    `${lastDeployment.sourceCommit} by ${lastDeployment.operator} at ${lastDeployment.finishedAt ?? lastDeployment.startedAt}`
  const ancestry = lastDeployment
    ? await sourceAncestry(run, lastDeployment.sourceCommit)
    : undefined
  if (ancestry === "older" && !ui.select)
    throw new Error(
      `This checkout does not contain the last deployed commit ${deployed}. Unattended deployment refuses to roll back. Update the checkout, or run setup interactively to review a deliberate rollback. No cloud changes were started.`,
    )
  if (ancestry === "unknown" && !ui.select)
    throw new Error(
      `The last deployed commit ${deployed} is not in this checkout's history, so a rollback cannot be ruled out. Unattended deployment needs that history: fetch it, for example with a full clone. If the commit was never pushed, run one interactive Update from a pushed commit. No cloud changes were started.`,
    )
  // Commit ancestry proves nothing when the record doesn't describe what runs now.
  const provenance = !lastDeployment
    ? undefined
    : lastDeployment.sourceDirty
      ? `The last recorded deployment ${deployed} included uncommitted changes, which this checkout may not contain.`
      : liveImage && lastDeployment.image && liveImage !== lastDeployment.image
        ? `Hub runs ${liveImage}, not the image of the last recorded deployment ${deployed}. It was released another way, so the source it runs is unknown.`
        : undefined
  if (provenance && !ui.select)
    throw new Error(
      `${provenance} Unattended deployment can't rule out a rollback. Run one interactive Update from a pushed commit to record a known baseline. No cloud changes were started.`,
    )
  const lineage =
    ancestry === "older"
      ? `WARNING: this checkout does not contain the last deployed commit ${deployed}. Continuing deploys older or divergent code and may roll back someone else's changes.`
      : ancestry === "unknown"
        ? `The last deployed commit ${deployed} is not in this checkout's history, so the wizard could not check for a rollback. Fetch it to check.`
        : ancestry === "contains"
          ? `This checkout contains the last deployed commit ${deployed}.`
          : undefined
  const snapshot = await createBuildSnapshot(repository, directory, signal)
  const sourceFingerprint = snapshot.fingerprint
  await snapshot.cleanup()
  const names = installationNames(config)
  const review = [
    "Deployment may incur ongoing Azure charges, including after a failed attempt, and will make Hub unavailable during release.",
    "",
    `Installation: ${config.name}. Owner: ${config.owner}.`,
    `Tenant: ${config.azure.tenantId}. Subscription: ${config.azure.subscriptionId}. Region: ${config.azure.location}.`,
    "",
    "Installation-owned resources that may be created or updated:",
    `- State: resource group ${names.stateGroup}, storage account ${names.stateAccount}, private Terraform state and lock blobs, versioning and soft deletion.`,
    `- Foundation: resource group ${names.foundationGroup}, registry ${names.registry}, and Key Vault ${names.vault}.`,
    `- Hub resource group: ${config.azure.resourceGroup}.`,
    "- Networking: virtual network, delegated subnets, and private PostgreSQL DNS.",
    `- Database: managed PostgreSQL ${config.name}-postgres (${postgres.postgres_sku}, version ${postgres.postgres_version}), the replica database, and backups.`,
    "- Storage: private artifact and release containers, versioning, and soft deletion.",
    "- Compute and logs: Container Apps environment, Hub app, setup job, and Log Analytics.",
    "- Access: separate workload identities and scoped deployment/workload grants for state, Blob, registry, and Key Vault.",
    `- Private prototype service: ${describePrivatePreview(config)}`,
    `- Public sharing: ${describePublicShare(config)}`,
    `- First-installation provisioning: temporary job and identity ${config.name}-provision and their scoped grants; these temporary resources are removed after success.`,
    "",
    `Source: ${sourceRevision}${sourceStatus ? " with uncommitted changes" : " (clean checkout)"}.`,
    ...(lineage ? [lineage] : []),
    ...(provenance
      ? [`WARNING: ${provenance} Continuing may remove changes that are running now.`]
      : []),
    ...(localChanges
      ? [
          `This machine changed these shared settings on top of shared revision ${localChanges.revision}: ${localChanges.names.join(", ")}. They are deployed and published for other operators after success.`,
        ]
      : []),
    `Hub build context fingerprint: ${sourceFingerprint}.`,
    `Build and publish this local working tree to ${names.registry}.azurecr.io, including its uncommitted Hub and learning runtime changes when present.`,
    `Container npm registry: ${config.npmRegistry ?? "npm default; public npm access is required"}.`,
    "State storage uses a public network endpoint with Azure authentication and Blob data permissions. Shared-key and anonymous access remain disabled.",
    "Release stops old Hub revisions, runs database migrations and schedule setup, and deploys the new image.",
    "Safe Terraform plans are displayed and applied without another routine confirmation. Persistent-resource deletion and replacement remain blocked.",
    "A recognized infrastructure provisioning failure may receive one fresh-plan retry after 15 seconds, with unchanged inputs, configuration, and resource scope. The SKU and permissions are not changed.",
    "Other or repeated failures, retained-lock recovery, and changes to existing network restrictions still require review.",
    "This is not a high-availability deployment. Sign-in requires manual configuration; readiness does not verify authorization.",
    "",
    "Agree and continue with this deployment?",
  ].join("\n")
  if (!ui.select) ui.status(review)
  if (!(await ui.confirm(review))) throw new Error("Installation cancelled before cloud changes.")
  return { sourceRevision, sourceStatus, sourceFingerprint }
}
