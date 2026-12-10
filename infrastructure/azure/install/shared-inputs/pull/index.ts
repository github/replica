import { randomUUID } from "node:crypto"
import { dirname, join } from "node:path"

import { CommandExecutionError } from "../../../../installer/command/index.ts"
import { loadConfig, saveConfig } from "../../../../installer/config/index.ts"
import { canonicalJson } from "../../../../installer/canonical-json/index.ts"
import { readPrivateFile, writePrivateFile } from "../../../../installer/private-files/index.ts"
import type { DeploymentConfig, InstallerUI } from "../../../../installer/types.ts"
import type { AzureInstallation, SharedRecord } from "../../types.ts"
import { openInstallationWorkspace } from "../../workspace/index.ts"
import { sharedDifferences } from "../differences/index.ts"
import { sharedInputs, type SharedTarget } from "../index.ts"
import { sharedBase } from "../base/index.ts"
import { installationNames } from "../../settings.ts"

async function pendingPostSetup(workspace: string): Promise<boolean> {
  const marker = await readPrivateFile(join(workspace, "post-desired.json"), {
    createDirectory: false,
  })
  if (marker === undefined) return false
  try {
    const value: unknown = JSON.parse(marker)
    return !(
      typeof value === "object" &&
      value !== null &&
      "phase" in value &&
      value.phase === "complete"
    )
  } catch {
    // An unreadable marker is kept for review, and so is the file it describes.
    return true
  }
}

async function readLocalConfig(path: string): Promise<DeploymentConfig | undefined> {
  try {
    return await loadConfig(path)
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined
    throw error
  }
}

// Makes this machine's configuration and Terraform inputs match the shared inputs in Azure.
// Local files are only a cache: missing files are written, and differing files are replaced only with consent and a private backup.
export async function pullSharedInputs(
  context: Pick<AzureInstallation, "azure"> & { ui: InstallerUI },
  { path, target }: { path: string; target?: SharedTarget },
): Promise<{ config: DeploymentConfig; shared?: { record: SharedRecord; etag: string } }> {
  const { ui } = context
  const local = await readLocalConfig(path)
  const identity = local ? { name: local.name, subscriptionId: local.azure.subscriptionId } : target
  if (!identity)
    throw new Error(
      `No configuration exists at ${path}. Name the installation and subscription to load it from Azure.`,
    )
  if (
    local &&
    target &&
    (target.name !== local.name || target.subscriptionId !== local.azure.subscriptionId)
  )
    throw new Error(
      `${path} belongs to installation ${local.name} in subscription ${local.azure.subscriptionId}, not the requested one. It was preserved; choose another config-file path.`,
    )
  const shared = sharedInputs(context, identity)
  let loaded: Awaited<ReturnType<typeof shared.read>>
  if (local) {
    // A first installation may not have state storage, or this identity's access to it, yet.
    // Deployment checks the shared inputs again under the installation lease before changing anything.
    const notice = (message: string) =>
      ui.notice ? ui.notice("warning", message) : ui.status(message)
    const group = installationNames(local).stateGroup
    if (!JSON.parse(await context.azure("group", "exists", "--name", group)))
      return { config: local }
    try {
      loaded = await shared.read()
    } catch (error) {
      if (!(error instanceof CommandExecutionError) || error.aborted) throw error
      notice(
        `The shared inputs for ${local.name} at ${shared.location.account}/${shared.location.container}/${shared.location.blob} could not be read yet, so this machine's saved inputs are used. Setup checks again after preparing state access and stops before deploying if newer shared inputs exist.`,
      )
      return { config: local }
    }
  } else loaded = await shared.read()
  if (!loaded) {
    if (local) {
      const notice = `Installation ${local.name} has no shared inputs in Azure yet. This machine's saved inputs are used, and a successful Update publishes them so other operators can deploy it.`
      if (ui.notice) ui.notice("info", notice)
      else ui.status(notice)
      return { config: local }
    }
    throw new Error(
      `No shared inputs exist for installation ${identity.name} in subscription ${identity.subscriptionId}. Check the name and subscription, or ask its current operator to publish them with --publish-inputs. Nothing was written.`,
    )
  }
  const { record } = loaded
  const workspace = await openInstallationWorkspace(record.config, dirname(path))
  try {
    const inputsPath = join(workspace.directory, "installation.tfvars.json")
    const inputs = await readPrivateFile(inputsPath)
    const base = sharedBase(workspace.directory)
    const summary = `revision ${record.revision}, updated by ${record.updatedBy} at ${record.updatedAt}`
    if (!local && inputs === undefined) {
      await saveConfig(path, record.config, { exclusive: true })
      await writePrivateFile(inputsPath, JSON.stringify(record.terraformInputs), {
        exclusive: true,
      })
      await base.write(loaded.etag, record.revision)
      ui.status(`Loaded the shared inputs for ${record.config.name} (${summary}) into ${path}.`)
      return { config: record.config, shared: loaded }
    }
    const differences = sharedDifferences(record, { config: local ?? record.config, inputs })
    const target = differences.filter((name) => /^configuration (name|owner|azure\.)/.test(name))
    if (target.length)
      throw new Error(
        `${path} names a different target than the shared inputs (${target.join(", ")}). Both were preserved; use a separate config-file path.`,
      )
    if (!differences.length) {
      if (!local) await saveConfig(path, record.config, { exclusive: true })
      // A newer deployment changed only values setup regenerates, such as the image and database references.
      // Post-setup compares the saved copy with the running Hub, so the cache takes them, unless an unfinished
      // post-setup action has recorded a hash of the current file for its recovery.
      if (
        inputs !== undefined &&
        canonicalJson(JSON.parse(inputs)) !== canonicalJson(record.terraformInputs) &&
        !(await pendingPostSetup(workspace.directory))
      )
        await writePrivateFile(inputsPath, JSON.stringify(record.terraformInputs))
      await base.write(loaded.etag, record.revision)
      return { config: record.config, shared: loaded }
    }
    if (local && inputs !== undefined && (await base.read())?.etag === loaded.etag) {
      const notice = `This machine has changes on top of shared revision ${record.revision}: ${differences.join(", ")}. Update lists them in the deployment review and publishes them after it succeeds.`
      if (ui.notice) ui.notice("info", notice)
      else ui.status(notice)
      return { config: local, shared: loaded }
    }
    const explanation = `The shared inputs for ${record.config.name} in Azure (${summary}) differ from this machine's copy, which is based on an older revision or was never loaded from Azure: ${differences.join(", ")}. The shared copy is what the last successful deployment or configuration used.`
    if (!ui.select)
      throw new Error(
        `${explanation} Unattended setup does not replace local files. Run setup interactively to load the shared inputs, or, if this machine's copy is newer and already deployed, publish it with --publish-inputs. Nothing was changed.`,
      )
    const choice = await ui.select(explanation, [
      {
        label: "Use the shared inputs (keep a private backup of this machine's copy)",
        value: "shared",
      },
      { label: "Exit and keep this machine's copy", value: "exit" },
    ])
    if (choice !== "shared")
      throw new Error(
        "Setup stopped. This machine's copy and the shared inputs were both preserved.",
      )
    const suffix = `local-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.bak`
    if (local) await saveConfig(`${path}.${suffix}`, local, { exclusive: true })
    if (inputs !== undefined)
      await writePrivateFile(`${inputsPath}.${suffix}`, inputs, { exclusive: true })
    await saveConfig(path, record.config, local ? undefined : { exclusive: true })
    await writePrivateFile(inputsPath, JSON.stringify(record.terraformInputs))
    await base.write(loaded.etag, record.revision)
    ui.status(
      `Loaded the shared inputs for ${record.config.name} (${summary}). This machine's previous copy is kept beside each file with the suffix .${suffix}.`,
    )
    return { config: record.config, shared: loaded }
  } finally {
    await workspace.close()
  }
}
