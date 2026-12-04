import { randomUUID } from "node:crypto"
import { join, resolve } from "node:path"

import { parseConfig } from "../../installer/config/index.ts"
import type { DeploymentConfig, InstallerUI, RunCommand } from "../../installer/types.ts"
import { terraformModule } from "../../terraform/index.ts"
import { prepareBackend } from "./backend/index.ts"
import { existingRoleAssignment } from "./existing-role-assignment/index.ts"
import { publishImage } from "./image/index.ts"
import { acquireLease } from "./lease/index.ts"
import { verifyAzureTarget } from "./preflight/index.ts"
import { provisionDatabase } from "./provision/index.ts"
import { installationSecrets } from "./secrets/index.ts"
import { installationNames } from "./settings.ts"
import { verifyInstallationGroup } from "./group/index.ts"
import { recoverLease } from "./lease/recover/index.ts"
import { leaseOwnership } from "./lease/ownership/index.ts"
import { deploymentResult } from "./result/index.ts"
import type { AzureInstallation, DeploymentResult, Foundation, Installation } from "./types.ts"
import { openInstallationWorkspace } from "./workspace/index.ts"
import { preparePrivatePreview } from "./private-preview/index.ts"
import { checkPrivatePreviewChoice } from "./private-preview/hub-environment/index.ts"
import { preparePublicShare } from "./public-share/index.ts"
import { checkPublicShareChoice } from "./public-share/hub-environment/index.ts"
import { readInstallationInputs } from "./inputs/index.ts"
import { approveDeployment } from "./approval/index.ts"
import { retryableProvisioningFailure } from "./retryable-provisioning-failure/index.ts"
import { createPostgresAvailability } from "./postgres-availability/index.ts"
import { guidedPostgresProfile, type PostgresAvailability } from "./profile.ts"
import {
  privateDirectory,
  privateFile,
  readPrivateFile,
  writePrivateFile,
} from "../../installer/private-files/index.ts"
import { CommandExecutionError } from "../../installer/command/index.ts"
import { sharedInputs } from "./shared-inputs/index.ts"
import { sharedDifferences } from "./shared-inputs/differences/index.ts"
import { sharedBase } from "./shared-inputs/base/index.ts"
import { findMissingAccess } from "./operator-access/index.ts"
import { operatorIdentity } from "./operator/index.ts"
import { startDeploymentRecord } from "./deployment-record/index.ts"

// Malformed command output can appear in a SyntaxError's message, so it is never repeated.
const reason = (error: unknown) =>
  error instanceof SyntaxError
    ? "Terraform returned invalid output; it was not printed."
    : error instanceof Error
      ? error.message
      : ""

export async function installAzure(
  input: DeploymentConfig,
  {
    directory,
    run,
    ui,
    saveNpmRegistry,
    signal,
    availability,
  }: {
    directory: string
    run: RunCommand
    ui: InstallerUI
    saveNpmRegistry?(registry: string): Promise<void>
    signal?: AbortSignal
    availability?: PostgresAvailability
  },
): Promise<DeploymentResult> {
  signal?.throwIfAborted()
  const execute: RunCommand = signal
    ? (executable, args, options) => {
        signal.throwIfAborted()
        return run(executable, args, { ...options, signal })
      }
    : run
  const config = parseConfig(input)
  await verifyAzureTarget(config, execute)
  const workspace = await openInstallationWorkspace(config, directory)
  try {
    signal?.throwIfAborted()
    return await install(config, {
      directory: workspace.directory,
      run: execute,
      ui,
      saveNpmRegistry,
      signal,
      availability,
    })
  } finally {
    await workspace.close()
  }
}

async function install(
  config: DeploymentConfig,
  {
    directory,
    run,
    ui,
    saveNpmRegistry,
    signal,
    availability = createPostgresAvailability(run),
  }: {
    directory: string
    run: RunCommand
    ui: InstallerUI
    saveNpmRegistry?(registry: string): Promise<void>
    signal?: AbortSignal
    availability?: PostgresAvailability
  },
): Promise<DeploymentResult> {
  const operatorInputs = await readInstallationInputs(directory, config)
  checkPrivatePreviewChoice(config.privatePreview, operatorInputs)
  checkPublicShareChoice(config.publicShare, operatorInputs)
  const postgres = {
    postgres_sku: operatorInputs.postgres_sku ?? guidedPostgresProfile.postgres_sku,
    postgres_version: operatorInputs.postgres_version ?? guidedPostgresProfile.postgres_version,
  }
  ui.status(`Checking PostgreSQL SKU/version support in ${config.azure.location}.`)
  const compatible = await availability(
    config.azure.subscriptionId,
    config.azure.location,
    postgres,
  )
  signal?.throwIfAborted()
  if (!compatible)
    throw new Error(
      `The configured region does not advertise PostgreSQL ${postgres.postgres_sku}, version ${postgres.postgres_version}. The target was not changed; review deployment settings or create a separate installation in another region.`,
    )
  for (const file of [
    "foundation.tfvars.json",
    "provision.tfvars.json",
    "foundation-backend.hcl",
    "app-backend.hcl",
    "provision-backend.hcl",
    "learning-provision-backend.hcl",
  ])
    await privateFile(join(directory, file))
  for (const module of ["foundation", "app", "provision", "learning-provision"])
    await privateDirectory(join(directory, "terraform", module))
  const env: NodeJS.ProcessEnv = {
    ARM_SUBSCRIPTION_ID: config.azure.subscriptionId,
    ARM_TENANT_ID: config.azure.tenantId,
    ARM_USE_CLI: "true",
    ARM_USE_OIDC: "false",
    ARM_CLIENT_ID: undefined,
    ARM_CLIENT_SECRET: undefined,
    ARM_CLIENT_CERTIFICATE_PATH: undefined,
    ARM_OIDC_TOKEN: undefined,
  }
  const context: AzureInstallation = {
    config,
    directory,
    run,
    ui,
    env,
    saveNpmRegistry,
    signal,
    azure: (...args) =>
      run("az", [
        ...args,
        "--subscription",
        config.azure.subscriptionId,
        "--only-show-errors",
        "--output",
        "json",
      ]),
  }
  const { azure } = context
  const names = installationNames(config)
  context.runId = randomUUID()
  const operator = await operatorIdentity(context)
  const shared = sharedInputs(context, { name: config.name, subscriptionId: config.azure.subscriptionId })
  const { loaded, unreadable } = await loadSharedInputs(context, shared)
  const base = sharedBase(directory)
  let localChanges: string[] = []
  if (loaded) {
    const differences = sharedDifferences(
      loaded.record,
      // Choices changed in this Update are local edits on the current version; changes by someone else since loading are not.
      { config, inputs: await readPrivateFile(join(directory, "installation.tfvars.json")) },
    )
    if (differences.includes("Terraform inputs (missing on this machine)"))
      throw new Error(
        `Installation ${config.name} already has shared inputs in Azure (revision ${loaded.record.revision}, updated by ${loaded.record.updatedBy} at ${loaded.record.updatedAt}). Choose Update and load it from Azure instead of creating it again. No cloud changes were started.`,
      )
    // Changes made on top of the current shared revision are this operator's edits; anything else is stale.
    if (differences.length && (await base.read())?.etag !== loaded.etag)
      throw new Error(
        `This machine's saved inputs for ${config.name} differ from the shared inputs in Azure (revision ${loaded.record.revision}, updated by ${loaded.record.updatedBy} at ${loaded.record.updatedAt}): ${differences.join(", ")}. Run Update again to load the shared inputs; the wizard asks before replacing local files and keeps a backup. No cloud changes were started.`,
      )
    localChanges = differences
    while (true) {
      const missing = await findMissingAccess(context)
      if (!missing.length) break
      await ui.wait(
        `Your Azure identity is missing access that this installation needs:\n- ${missing.join("\n- ")}\nAccess through groups and parent scopes counts. Ask an administrator to grant it, preferably to this installation's operators group, or activate an eligible role, then continue to recheck. No cloud changes were started.`,
      )
    }
  }
  await ui.phase?.("review")
  let liveImage: string | undefined
  if (loaded?.record.lastDeployment)
    try {
      const value: unknown = JSON.parse(
        await azure(
          "containerapp",
          "show",
          "--name",
          `${config.name}-hub`,
          "--resource-group",
          config.azure.resourceGroup,
          "--query",
          "properties.template.containers[0].image",
        ),
      )
      if (typeof value === "string") liveImage = value
    } catch (error) {
      // Without Hub, there's no running release to compare.
      if (!(error instanceof CommandExecutionError) || error.aborted) throw error
    }
  context.approval = await approveDeployment(context, postgres, {
    liveImage,
    lastDeployment: loaded?.record.lastDeployment,
    localChanges: loaded && localChanges.length ? { revision: loaded.record.revision, names: localChanges } : undefined,
  })
  signal?.throwIfAborted()
  await ui.phase?.("provision")
  for (const namespace of [
    "Microsoft.App",
    "Microsoft.OperationalInsights",
    "Microsoft.Network",
    "Microsoft.Storage",
    "Microsoft.DBforPostgreSQL",
    "Microsoft.ManagedIdentity",
    "Microsoft.ContainerRegistry",
    "Microsoft.KeyVault",
  ]) {
    ui.status(`Checking Azure provider ${namespace}`)
    while (true) {
      const provider = JSON.parse(await azure("provider", "show", "--namespace", namespace)) as {
        registrationState: string
      }
      if (provider.registrationState === "Registered") break
      try {
        await azure("provider", "register", "--namespace", namespace, "--wait")
      } catch {
        await ui.wait(
          `An administrator must register ${namespace} in subscription ${config.azure.subscriptionId}. Complete that action, then continue to recheck.`,
        )
      }
    }
  }
  ui.status("Preparing protected Terraform state")
  const state = await prepareBackend(context)
  const lock = await acquireLease(
    context,
    state.account,
    "terraform",
    `${config.name}/installer.lock`,
    true,
    { activity: "deployment" },
  )
  let record: Awaited<ReturnType<typeof startDeploymentRecord>> | undefined
  try {
    // A run that waited, for example at the review, must not deploy over a newer deployment by someone else.
    if ((await shared.etag()) !== loaded?.etag) {
      // Nothing has changed yet, so the lock is not retained for recovery.
      await lock.release()
      throw new Error(
        unreadable && !loaded
          ? `${config.name} has shared inputs that could not be read before the review, so this run has not compared them with this machine's copy. Nothing was deployed. Restart Update to load and review them.`
          : `The shared inputs for ${config.name} changed after this run loaded them; another operator may have deployed. Nothing was deployed. Restart Update to load the current inputs.`,
      )
    }
    record = await startDeploymentRecord(context, {
      id: context.runId,
      operator,
      sourceCommit: context.approval.sourceRevision,
      sourceDirty: context.approval.sourceStatus !== "",
    })
    const infrastructure = resolve(import.meta.dirname, "../..")
    const module = (name: string, path: string, environment = env) =>
      terraformModule({
        directory: path,
        dataDirectory: join(directory, "terraform", name),
        run,
        ui,
        env: environment,
        preapproved: true,
        retryApply: retryableProvisioningFailure,
        signal,
        findUntracked: existingRoleAssignment(azure, config.azure.subscriptionId),
      })
    await verifyInstallationGroup(context, names.foundationGroup)
    await verifyInstallationGroup(context, config.azure.resourceGroup)
    const foundation = module("foundation", join(infrastructure, "azure", "foundation"))
    await foundation.init(await state.backend("foundation"))
    if (
      JSON.parse(await azure("group", "exists", "--name", names.foundationGroup)) &&
      !(await foundation.state()).length
    ) {
      throw new Error(
        "The foundation group exists without matching Terraform state. Review import/recovery instead of adopting it.",
      )
    }
    const foundationVariables = join(directory, "foundation.tfvars.json")
    await writePrivateFile(
      foundationVariables,
      JSON.stringify({
        subscription_id: config.azure.subscriptionId,
        tenant_id: config.azure.tenantId,
        name: config.name,
        owner: config.owner,
        location: config.azure.location,
        registry_name: names.registry,
        vault_name: names.vault,
      }),
    )
    ui.status("Preparing registry and Key Vault")
    await foundation.apply(foundationVariables)
    const resources = await foundation.output<Foundation>("installation")
    const secrets = await installationSecrets(context, resources)
    env.TF_VAR_postgres_admin_password = secrets.adminPassword
    ui.status("Building and publishing the Hub image")
    const image = await publishImage(context, resources)
    ui.status(`Image: ${image}`)
    const app = module("app", join(infrastructure, "azure"))
    const appBackend = await state.backend("app")
    await app.init(appBackend)
    const appState = await app.state()
    if (
      JSON.parse(await azure("group", "exists", "--name", config.azure.resourceGroup)) &&
      !appState.length
    ) {
      throw new Error(
        "The app group exists without matching Terraform state. Review import/recovery first.",
      )
    }
    const appCreated = appState.includes("azurerm_container_app.hub[0]")
    const databaseProvisioned = await secrets.provisioned()
    if (
      (appCreated || databaseProvisioned) &&
      !operatorInputs.learning_database_secret
    ) {
      throw new Error(
        "An existing installation cannot be released without durable learning storage. Import and verify any SQLite learning history, configure learning_database_secret, then retry.",
      )
    }
    const variables = join(directory, "installation.tfvars.json")
    const inputs = {
      ...postgres,
      subscription_id: config.azure.subscriptionId,
      name: config.name,
      owner: config.owner,
      location: config.azure.location,
      resource_group_name: config.azure.resourceGroup,
      grant_deployment_storage_access: true,
      image,
      deploy_hub: appCreated,
      acr_id: resources.registry_id,
      runtime_database_secret: { key_vault_id: resources.vault_id, secret_id: secrets.runtimeUrl },
      setup_database_secret: { key_vault_id: resources.vault_id, secret_id: secrets.migrationUrl },
      ...(!appCreated && !databaseProvisioned && !operatorInputs.learning_database_secret
        ? {
            learning_database_secret: {
              key_vault_id: resources.vault_id,
              secret_id: secrets.learningUrl,
            },
          }
        : {}),
      release_record: {
        source_commit: record.summary.sourceCommit,
        deployed_by: operator,
        deployed_at: record.summary.startedAt,
      },
    }
    await writePrivateFile(variables, JSON.stringify({ ...inputs, ...operatorInputs }))
    if (!appCreated) {
      ui.status("Bootstrapping infrastructure with Hub stopped")
      await app.apply(variables)
    } else if (!databaseProvisioned) {
      throw new Error(
        "An app exists without the wizard's database provisioning marker. Review ownership; do not provision database roles again.",
      )
    }
    const installation = await app.output<Installation>("installation")
    if (installation.postgres_host !== `${config.name}-postgres.postgres.database.azure.com`) {
      throw new Error(
        "The database hostname differs from the installation's stored credential URLs.",
      )
    }
    ui.status("Checking private-network database initialization")
    await provisionDatabase(
      context,
      installation,
      resources,
      secrets,
      image,
      await state.backend("provision"),
      await state.backend("learning-provision"),
    )
    // A failed earlier release can retain the release lock. Offer the usual recovery first,
    // unless the preview or sharing step itself retained it and can resume by proof of ownership.
    const previewLease = (
      await leaseOwnership(context, installation.storage_account, "releases", "deployment.lock", "private-preview")
    ).lease
    const previewOwnsLock = previewLease !== undefined && await azure(
      "storage", "blob", "lease", "renew", "--account-name", installation.storage_account,
      "--container-name", "releases", "--blob-name", "deployment.lock", "--auth-mode", "login",
      "--lease-id", previewLease,
    ).then(() => true, () => false)
    if (!previewOwnsLock)
      await recoverLease(context, installation.storage_account, "releases", "deployment.lock")
    const preview = await preparePrivatePreview(context, {
      image,
      foundation: resources,
      installation,
      inputs: operatorInputs,
      readerSecret: () => secrets.privatePreviewReader(),
      lock,
    })
    const share = await preparePublicShare(context, {
      image,
      foundation: resources,
      inputs: preview.inputs,
      lock,
      releaseAccount: installation.storage_account,
    })
    await writePrivateFile(variables, JSON.stringify({ ...inputs, ...share.inputs }))
    // Stop if another operator cleared this run's lock while it was building or waiting.
    await lock.verify()
    await ui.phase?.("release")
    await recoverLease(context, installation.storage_account, "releases", "deployment.lock")
    const serving = appCreated ? await servingRevisions(context) : []
    ui.status("Running the serialized maintenance-window release")
    try {
      await run(
        process.execPath,
        [
          join(infrastructure, "azure", "deploy-hub", "index.ts"),
          "release",
          "--subscription",
          config.azure.subscriptionId,
          "--backend",
          appBackend,
          "--variables",
          variables,
          "--image",
          image,
          "--accept-maintenance",
        ],
        {
          env: { ...env, TF_DATA_DIR: join(directory, "terraform", "app") },
          label: "Run the maintenance-window release",
        },
      )
    } catch (error) {
      // The release prints whether it stopped Hub and whether reactivating is safe, without resource names.
      const restore = serving.length
        ? ` If it stopped Hub, its details say whether the revision that served before is safe to reactivate:\n${serving.map((revision) => `az containerapp revision activate --name ${config.name}-hub --resource-group ${config.azure.resourceGroup} --revision ${revision}`).join("\n")}`
        : ""
      ui.notice?.(
        "error",
        `Release failed. Review ${installation.storage_account}/releases/deployment.lock and the installation lease before retrying.${restore}`,
      )
      ui.status(
        `Release failed. Check whether ${installation.storage_account}/releases/deployment.lock is retained; follow the release recovery procedure before retrying.${restore}`,
      )
      throw error
    }
    // Hub now runs this image. Record it first, so the next run's rollback check describes what runs
    // even if a later step stops this one.
    const deployed = await record.succeed(image)
    const notes = [...(await preview.finish()), ...(await share.finish())]
    await ui.phase?.("verify")
    // Verification only reads. If it fails, the release still stands: it is shared and the lock is freed below.
    let result: DeploymentResult | undefined
    let unverified: unknown
    try {
      result = deploymentResult({
        config,
        installation: await app.output<Installation>("installation"),
        foundation: resources,
        stateStorageId: state.id,
        image,
        notes,
      })
    } catch (error) {
      if (signal?.aborted || (error instanceof CommandExecutionError && error.aborted)) throw error
      unverified = error
    }
    await lock.verify()
    let unpublished: unknown
    try {
      const published = await shared.publish(
        {
          config,
          terraformInputs: JSON.parse((await readPrivateFile(variables))!) as Record<string, unknown>,
          updatedBy: operator,
          lastDeployment: deployed,
        },
        loaded,
      )
      await base.write(published.etag, published.record.revision)
    } catch (error) {
      unpublished = error
    }
    await lock.release()
    const publication = unpublished
      ? `its shared inputs were not published. ${reason(unpublished)} Other operators would load older inputs: publish these with --publish-inputs after reviewing the difference.`
      : "its shared inputs were published."
    if (!result) {
      const message = `Hub was released with image ${image}. ${record.saved ? "The deployment was recorded" : "The deployment record could not be saved"}, the installation lock was released, and ${publication} Verifying the release afterwards failed, so Hub's address and resources were not confirmed. ${reason(unverified)} Check them with --status${unpublished ? "" : ", or run Update again; it accepts this release as the last deployment"}.`
      // Keep a failed command's private diagnostics, which setup prints below the error.
      if (unverified instanceof CommandExecutionError)
        throw new CommandExecutionError(message, false, unverified.exitCode, unverified.details())
      throw new Error(message, { cause: unverified })
    }
    if (unpublished)
      throw new Error(`Hub was deployed and is ready at ${result.url}, but ${publication}`, { cause: unpublished })
    return result
  } catch (error) {
    await record?.fail()
    throw error
  } finally {
    delete env.TF_VAR_postgres_admin_password
    lock.reportRetained()
  }
}

// The Hub revisions serving before the release, so a release that stops Hub can say which one to reactivate.
// Only the recovery message uses them, so a failed read leaves them out.
async function servingRevisions({ azure, config, signal }: AzureInstallation): Promise<string[]> {
  try {
    const names: unknown = JSON.parse(
      await azure(
        "containerapp", "revision", "list", "--name", `${config.name}-hub`, "--resource-group", config.azure.resourceGroup,
        "--query", "[?properties.active].name",
      ),
    )
    return Array.isArray(names) && names.every((name) => typeof name === "string" && /^[a-z0-9-]+$/.test(name))
      ? names
      : []
  } catch (error) {
    if (signal?.aborted || (error instanceof CommandExecutionError && error.aborted)) throw error
    return []
  }
}

// Reads the shared inputs before approval. A partly created installation may not grant this identity Blob access until
// the backend is prepared, so an unreadable record is checked again under the installation lease instead of blocking here.
async function loadSharedInputs(
  context: AzureInstallation,
  shared: ReturnType<typeof sharedInputs>,
): Promise<{ loaded?: Awaited<ReturnType<typeof shared.read>>; unreadable: boolean }> {
  const { azure, ui, config } = context
  if (!JSON.parse(await azure("group", "exists", "--name", installationNames(config).stateGroup)))
    return { unreadable: false }
  try {
    return { loaded: await shared.read(), unreadable: false }
  } catch (error) {
    if (!(error instanceof CommandExecutionError) || error.aborted) throw error
    const notice = `The shared inputs at ${shared.location.account}/${shared.location.container}/${shared.location.blob} could not be read yet. Every operator needs Storage Blob Data Contributor on that state account, directly or through a group. Setup checks again after preparing state access and stops before deploying if they exist.`
    if (ui.notice) ui.notice("warning", notice)
    else ui.status(notice)
    return { unreadable: true }
  }
}
