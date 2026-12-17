import { dirname, join } from "node:path"

import { loadConfig } from "../../../../installer/config/index.ts"
import { readPrivateFile } from "../../../../installer/private-files/index.ts"
import type { InstallerUI } from "../../../../installer/types.ts"
import { readPostDeployment } from "../../../post/deployment/index.ts"
import { readInstallationInputs } from "../../inputs/index.ts"
import { CommandExecutionError } from "../../../../installer/command/index.ts"
import { acquireLease } from "../../lease/index.ts"
import { findDeployment } from "../../deployment-record/find/index.ts"
import { canonicalJson } from "../../../../installer/canonical-json/index.ts"
import { operatorIdentity } from "../../operator/index.ts"
import { installationNames } from "../../settings.ts"
import type { AzureInstallation } from "../../types.ts"
import { openInstallationWorkspace } from "../../workspace/index.ts"
import { sharedDifferences } from "../differences/index.ts"
import { sharedInputs } from "../index.ts"
import { sharedBase } from "../base/index.ts"

// Settings the deployment owns or derives; they are not operator inputs.
const deploymentSettings = new Set([
  "NODE_ENV",
  "RUNTIME_MODE",
  "HOST",
  "PORT",
  "CLIENT_DIRECTORY",
  "SHUTDOWN_TIMEOUT_MS",
  "ARTIFACT_STORAGE_PROVIDER",
  "AZURE_STORAGE_ACCOUNT",
  "AZURE_STORAGE_CONTAINER",
  "AZURE_CLIENT_ID",
  "AZURE_KEY_VAULT_SECRET_REFERENCES",
])

// Publishes this machine's saved inputs as the shared inputs once their image, runtime settings, and secret references match the running Hub.
// This is the one-time migration for installations deployed before shared inputs existed.
export async function publishLocalInputs(
  context: Pick<AzureInstallation, "azure" | "run" | "env"> & { ui: InstallerUI },
  path: string,
): Promise<string> {
  const { ui } = context
  const config = await loadConfig(path)
  const workspace = await openInstallationWorkspace(config, dirname(path))
  try {
    const installation: AzureInstallation = { ...context, config, directory: workspace.directory }
    const content = await readPrivateFile(join(workspace.directory, "installation.tfvars.json"))
    if (content === undefined)
      throw new Error(
        `${config.name} has no saved Terraform inputs on this machine. Publish from the machine that deployed it, or run Update there. Nothing was published.`,
      )
    await readInstallationInputs(workspace.directory, config)
    const inputs = JSON.parse(content) as Record<string, unknown>
    const shared = sharedInputs(installation, {
      name: config.name,
      subscriptionId: config.azure.subscriptionId,
    })
    const existing = await shared.read()
    // Compare everything, including the image and release record, so a missed publication after an Update is caught.
    if (
      existing &&
      canonicalJson(existing.record.config) === canonicalJson(config) &&
      canonicalJson(existing.record.terraformInputs) === canonicalJson(inputs)
    )
      return `The shared inputs for ${config.name} already match this machine's copy (revision ${existing.record.revision}). Nothing was published.`
    // Holding the installation lease keeps any Update from deploying between this comparison and publication.
    let lock: Awaited<ReturnType<typeof acquireLease>>
    try {
      lock = await acquireLease(
        { ...installation, ui: { ...ui, select: undefined } },
        installationNames(config).stateAccount,
        "terraform",
        `${config.name}/installer.lock`,
        false,
        { activity: "publish-inputs" },
      )
    } catch (error) {
      if (
        (error instanceof CommandExecutionError && error.aborted) ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        throw error
      throw new Error(
        `${config.name}'s installation lock is held or unreadable, so a deployment may be running. Wait for it to finish, then publish again. Nothing was published.`,
        { cause: error },
      )
    }
    try {
      ui.status("Comparing the saved inputs with the running Hub")
      const deployment = await readPostDeployment(installation)
      const mismatched: string[] = []
      if (inputs.image !== deployment.image) mismatched.push("image")
      const named: Record<string, unknown> = {
        HUB_APPLICATION_ORIGIN: inputs.hub_application_origin,
        GITHUB_APP_ID: inputs.github_app_id,
        GITHUB_CLIENT_ID: inputs.github_client_id,
        GITHUB_APP_INSTALLATION_ID: inputs.github_app_installation_id,
        GITHUB_PROVIDER_REVISION: inputs.github_provider_revision,
      }
      const desired: Record<string, string> = {
        ...((inputs.runtime_environment_variables as Record<string, string> | undefined) ?? {}),
        ...Object.fromEntries(
          Object.entries(named)
            .filter(([, value]) => value !== undefined && value !== null)
            .map(([key, value]) => [key, String(value)]),
        ),
      }
      for (const key of [
        ...new Set([...Object.keys(desired), ...Object.keys(deployment.environment)]),
      ].sort())
        if (!deploymentSettings.has(key) && desired[key] !== deployment.environment[key])
          mismatched.push(key)
      const references = (inputs.runtime_secret_references ?? {}) as Record<
        string,
        { secret_id: string }
      >
      const database = inputs.runtime_database_secret as { secret_id?: string } | undefined
      const learning = inputs.learning_database_secret as { secret_id?: string } | undefined
      const desiredReferences: Record<string, string | undefined> = {
        DATABASE_URL: database?.secret_id,
        ...(learning ? { REPLICA_LEARNING_DATABASE_URL: learning.secret_id } : {}),
        ...Object.fromEntries(
          Object.entries(references).map(([key, value]) => [key, value.secret_id]),
        ),
      }
      let liveReferences: Record<string, unknown> = {}
      try {
        liveReferences = JSON.parse(
          deployment.environment.AZURE_KEY_VAULT_SECRET_REFERENCES ?? "{}",
        ) as Record<string, unknown>
      } catch {
        mismatched.push("AZURE_KEY_VAULT_SECRET_REFERENCES")
      }
      for (const key of [
        ...new Set([...Object.keys(desiredReferences), ...Object.keys(liveReferences)]),
      ].sort())
        if (desiredReferences[key] !== liveReferences[key])
          mismatched.push(`secret reference ${key}`)
      if (mismatched.length)
        throw new Error(
          `This machine's saved inputs for ${config.name} do not match the running Hub: ${mismatched.join(", ")}. Values were not printed. Run Update to deploy these inputs, or reconcile the saved inputs first. Nothing was published.`,
        )
      if (existing) {
        const differences = sharedDifferences(existing.record, { config, inputs: content })
        if (!differences.length) differences.push("the deployed image or its release record")
        if (
          !ui.select ||
          !(await ui.confirm(
            `Shared inputs already exist for ${config.name} (revision ${existing.record.revision}, updated by ${existing.record.updatedBy} at ${existing.record.updatedAt}) and differ from this machine's copy: ${differences.join(", ")}.\nThis machine's image, runtime settings, and secret references match the running Hub; database, backup retention, and custom-domain settings are not compared. Replace the shared inputs with it? Earlier versions stay recoverable as blob versions.`,
          ))
        )
          throw new Error(
            "The existing shared inputs were not replaced. Load them with Update, or rerun interactively to confirm replacing them. Nothing was published.",
          )
      }
      // Keep the rollback check accurate: describe the run that deployed this image, when it was recorded.
      const lastDeployment =
        typeof inputs.image === "string" && existing?.record.lastDeployment?.image !== inputs.image
          ? await findDeployment(installation, inputs.image)
          : undefined
      const { record, etag } = await shared.publish(
        {
          config,
          terraformInputs: inputs,
          updatedBy: await operatorIdentity(installation),
          ...(lastDeployment ? { lastDeployment } : {}),
        },
        existing,
      )
      await sharedBase(workspace.directory).write(etag, record.revision)
      await lock.release()
      return `Published the inputs for ${config.name} as shared revision ${record.revision} at ${shared.location.account}/${shared.location.container}/${shared.location.blob}. Other authorized operators can now deploy it from a clean checkout.`
    } finally {
      // Nothing was deployed, so the lock is released even when publishing stops.
      if (lock.held) await lock.release()
    }
  } finally {
    await workspace.close()
  }
}
