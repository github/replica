import { join, resolve } from "node:path"
import { setTimeout as delay } from "node:timers/promises"

import { writePrivateFile } from "../../../installer/private-files/index.ts"
import { terraformModule } from "../../../terraform/index.ts"
import { writeBackendFile } from "../backend/index.ts"
import { existingRoleAssignment } from "../existing-role-assignment/index.ts"
import { acquireLease } from "../lease/index.ts"
import { bindManagedCertificate } from "../managed-certificate/index.ts"
import {
  dnsRecordsReady,
  formatDnsRecords,
  readerDnsRecords,
  systemResolver,
  type DnsResolver,
} from "../private-preview/dns/index.ts"
import type { HubPreviewInputs } from "../private-preview/hub-environment/index.ts"
import { guardPreviewState } from "../private-preview/state-guard/index.ts"
import { installationNames } from "../settings.ts"
import type { AzureInstallation, Foundation } from "../types.ts"
import { verifyShareGrants } from "./grants/index.ts"
import { checkPublicShareChoice, hubShareInputs, type HubShare } from "./hub-environment/index.ts"
import { allowedShareDeletion, validatePublicSharePlan } from "./plan/index.ts"
import {
  expandShareVariables,
  needsShareRoot,
  offShareChoice,
  readShareState,
  sameShareVariables,
  stateHasResources,
  targetShareVariables,
  type ShareVariables,
} from "./settings/index.ts"

type ShareOutput = {
  generated_origin: string | null
  custom_origin: string | null
  generated_hostname: string | null
  custom_domain_verification_id: string | null
  storage_account: string
  storage_container: string
}

const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/*
 * Runs before the Hub release. It applies everything the running Hub may still use (expand), and
 * returns Hub's public sharing settings for the release. finish() then removes what the new Hub
 * no longer uses (contract). The export storage and its data are never removed.
 */
export async function preparePublicShare<T extends HubPreviewInputs>(
  context: AzureInstallation,
  {
    image,
    foundation,
    inputs,
    lock,
    releaseAccount,
    resolver = systemResolver,
    readiness = { attempts: 30, delayMs: 10_000 },
  }: {
    image: string
    foundation: Foundation
    inputs: T
    lock: { verify(): Promise<void> }
    // Hub's storage account, which holds the release lock.
    releaseAccount: string
    resolver?: DnsResolver
    // A new revision usually becomes ready within a few minutes of apply.
    readiness?: { attempts: number; delayMs: number }
  },
): Promise<{ inputs: T; finish(): Promise<string[]> }> {
  const { config, directory, run, ui, signal } = context
  const choice = config.publicShare ?? offShareChoice
  const { subscriptionId } = config.azure
  const names = installationNames(config)
  const shareName = `${config.name}-share`
  const shareGroupId = `/subscriptions/${subscriptionId}/resourceGroups/${shareName}`
  const environmentId = `${shareGroupId}/providers/Microsoft.App/managedEnvironments/${shareName}-environment`
  const readerIdentityId = `${shareGroupId}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/${shareName}`
  const containerId = `${shareGroupId}/providers/Microsoft.Storage/storageAccounts/${config.name.replaceAll("-", "")}pub/blobServices/default/containers/public-share-exports`
  const read = async (...args: string[]): Promise<unknown> =>
    JSON.parse(await context.azure(...args))
  const block = (reason: string): never => {
    throw new Error(`Public sharing blocked: ${reason}`)
  }
  const stateTarget = {
    account: names.stateAccount,
    container: "terraform",
    key: `${config.name}/public-share.tfstate`,
  }
  // The export storage account lives in this group, so the group is the evidence.
  const resourcesExist = async () => (await read("group", "exists", "--name", shareName)) === true
  const stateBlob = (await read(
    "storage",
    "blob",
    "exists",
    "--account-name",
    stateTarget.account,
    "--container-name",
    stateTarget.container,
    "--name",
    stateTarget.key,
    "--auth-mode",
    "login",
  )) as { exists?: unknown }
  if (typeof stateBlob.exists !== "boolean")
    block("Azure did not confirm whether saved public sharing state exists.")
  if (!needsShareRoot(choice, stateBlob.exists === true)) {
    if (await resourcesExist())
      block(
        `saved state ${stateTarget.key} is missing, but public sharing resources exist. Restore the state from a blob version before retrying. No changes were made.`,
      )
    return { inputs: hubShareInputs(inputs), finish: async () => [] }
  }
  checkPublicShareChoice(choice, inputs)

  const guard = await guardPreviewState({
    azure: context.azure,
    directory,
    target: stateTarget,
    resourcesExist,
    subject: "Public sharing",
  })
  let releaseLock: Awaited<ReturnType<typeof acquireLease>> | undefined
  let applying = false
  const terraform = terraformModule({
    directory: resolve(import.meta.dirname, "../../public-share"),
    dataDirectory: join(directory, "terraform", "public-share"),
    run,
    ui,
    env: context.env,
    signal,
    preapproved: true,
    validatePlan: validatePublicSharePlan,
    allowDeletion: allowedShareDeletion,
    findUntracked: existingRoleAssignment(context.azure, subscriptionId),
    requireUntrackedCheck: true,
    beforeApply: async () => {
      applying = true
      guard.verify(await terraform.rawState())
      await lock.verify()
      await releaseLock?.verify()
    },
    verifyLeases: async () => {
      await lock.verify()
      await releaseLock?.verify()
    },
  })
  await terraform.init(await writeBackendFile(context, "public-share"))
  guard.verify(await terraform.rawState())
  const snapshot = await terraform.stateSnapshot()
  // Empty state is proof of nothing to keep only when Azure agrees; otherwise it hides resources.
  if (choice.reader !== "on" && !stateHasResources(snapshot)) {
    if (await resourcesExist())
      block(
        `saved state ${stateTarget.key} records no resources, but public sharing resources exist. Restore the state from a blob version before retrying. No changes were made.`,
      )
    return { inputs: hubShareInputs(inputs), finish: async () => [] }
  }
  const current = readShareState(snapshot)
  const output = () => terraform.output<ShareOutput>("share")

  const hubPrincipalId = await read(
    "identity",
    "show",
    "--ids",
    `/subscriptions/${subscriptionId}/resourceGroups/${config.azure.resourceGroup}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/${config.name}-hub`,
    "--query",
    "principalId",
  )
  if (typeof hubPrincipalId !== "string" || !guid.test(hubPrincipalId))
    return block("Hub's identity could not be verified.")

  const recordsFor = (share: ShareOutput) =>
    choice.hostname && share.generated_hostname && share.custom_domain_verification_id
      ? readerDnsRecords(
          choice.hostname,
          share.generated_hostname,
          share.custom_domain_verification_id,
        )
      : undefined
  const knownRecords =
    choice.reader === "on" &&
    choice.hostname &&
    current.reader !== "absent" &&
    current.boundHostname !== choice.hostname
      ? recordsFor(await output())
      : undefined
  const dnsReady = knownRecords ? await dnsRecordsReady(knownRecords, resolver) : false
  // Saved inputs may hold a release that never happened; the serving Hub is the evidence.
  const servingHub = async () => {
    const apps = await read(
      "containerapp",
      "list",
      "--resource-group",
      config.azure.resourceGroup,
      "--query",
      `[?name=='${config.name}-hub'].{env:properties.template.containers[?name=='hub'] | [0].env}`,
    )
    if (!Array.isArray(apps) || apps.length > 1)
      return block("Hub's current settings could not be read.")
    const env =
      (apps[0] as { env?: { name?: unknown; value?: unknown }[] | null } | undefined)?.env ?? []
    return new Map(
      env.flatMap(({ name, value }) =>
        typeof name === "string" &&
        typeof value === "string" &&
        name.startsWith("HUB_PUBLIC_SHARE_")
          ? [[name, value]]
          : [],
      ),
    )
  }
  const serving = await servingHub()
  const hubShares = serving.get("HUB_PUBLIC_SHARE_ENABLED") === "true"
  const expand = expandShareVariables(choice, current, { hubShares, dnsReady })

  const variablesFile = join(directory, "public-share.tfvars.json")
  const warn = (message: string) => (ui.notice ? ui.notice("warning", message) : ui.status(message))
  const expectedGrants = (variables: ShareVariables, readerPrincipalId: string | undefined) => ({
    subscriptionId,
    reader: variables.reader,
    readerPrincipalId,
    hubPrincipalId,
    writer: variables.writer,
    acrId: foundation.registry_id,
    containerId,
  })
  const readerPrincipal = async () => {
    const id = await read("identity", "show", "--ids", readerIdentityId, "--query", "principalId")
    return typeof id === "string" && guid.test(id)
      ? id
      : block("the share reader identity could not be verified.")
  }
  const applyVariables = async (variables: ShareVariables, underLease?: () => Promise<void>) => {
    await writePrivateFile(
      variablesFile,
      JSON.stringify({
        subscription_id: subscriptionId,
        resource_group_name: config.azure.resourceGroup,
        location: config.azure.location,
        name: config.name,
        owner: config.owner,
        acr_id: foundation.registry_id,
        registry_server: foundation.registry_url,
        image,
        reader: variables.reader,
        custom_hostname: variables.custom_hostname,
        bind_custom_hostname: variables.bind_custom_hostname,
        writer_principal_id: variables.writer ? hubPrincipalId : null,
      }),
    )
    signal?.throwIfAborted()
    // Shares the private preview step's lease record, so a lock retained by either step resumes
    // in whichever runs first next time.
    releaseLock = await acquireLease(
      context,
      releaseAccount,
      "releases",
      "deployment.lock",
      false,
      { operation: "private-preview" },
    )
    applying = false
    try {
      await underLease?.()
      await terraform.apply(variablesFile)
      guard.verify(await terraform.rawState())
      const bound =
        variables.bind_custom_hostname && variables.custom_hostname
          ? await bindManagedCertificate({
              azure: context.azure,
              app: shareName,
              group: shareName,
              environmentId,
              hostname: variables.custom_hostname,
              consequence: "New links keep using the generated hostname.",
              warn,
              ...(signal && { signal }),
            })
          : false
      const problems = await verifyShareGrants(
        read,
        expectedGrants(variables, await readerPrincipal()),
      )
      if (problems.length)
        block(`${problems.join("\n")}\nReview access before retrying; the release lock is kept.`)
      await releaseLock.release()
      return { bound }
    } catch (error) {
      // A plan that stopped before apply changed nothing, so the lock is not needed for recovery.
      if (!applying && releaseLock.held && !signal?.aborted) await releaseLock.release()
      throw error
    } finally {
      releaseLock.reportRetained()
    }
  }

  ui.status("Preparing public sharing")
  // Stop before any change on grants the wizard did not make. The reader identity survives Remove,
  // and reader grants recorded in state survive an apply that failed before creating the app.
  const existingReader = (await resourcesExist())
    ? await read(
        "identity",
        "list",
        "--resource-group",
        shareName,
        "--query",
        `[?name=='${shareName}'].principalId`,
      )
    : []
  if (
    !Array.isArray(existingReader) ||
    existingReader.length > 1 ||
    existingReader.some((id) => typeof id !== "string" || !guid.test(id))
  )
    block("the share reader identity could not be verified.")
  const managed =
    expand.reader === "absent" && current.readerGrants
      ? { ...expand, reader: "disabled" as const }
      : expand
  const problems = await verifyShareGrants(
    read,
    expectedGrants(managed, (existingReader as string[])[0]),
    { unexpectedOnly: true },
  )
  if (problems.length)
    block(
      `${problems.join("\n")}\nRemove or review that access before retrying. No changes were made.`,
    )
  const { bound } = await applyVariables(expand)
  const notes: string[] = []
  const reader = await output()
  const storage = {
    storageAccount: reader.storage_account,
    storageContainer: reader.storage_container,
  }
  // Off and Remove keep Hub's storage settings so it can still revoke and delete copies.
  let share: HubShare = { sharing: false, ...storage }
  if (choice.reader === "on") {
    const generated =
      reader.generated_origin ?? block("Terraform did not report the reader's generated origin.")
    const readerReady = async () => {
      const status = (await read(
        "containerapp",
        "show",
        "--name",
        shareName,
        "--resource-group",
        shareName,
        "--query",
        "{latest:properties.latestRevisionName,ready:properties.latestReadyRevisionName}",
      )) as { latest?: unknown; ready?: unknown }
      return typeof status.latest === "string" && status.latest === status.ready
    }
    let ready = await readerReady()
    for (let attempt = 1; !ready && attempt < readiness.attempts; attempt++) {
      if (attempt === 1) ui.status("Waiting for the share reader revision to become ready")
      await delay(readiness.delayMs, undefined, { signal })
      ready = await readerReady()
    }
    const records = recordsFor(reader)
    if (choice.hostname && !bound && !dnsReady && records) {
      const message = `Add these DNS records for ${choice.hostname}, then run Update again. Until Azure binds its certificate, new links use ${generated}.\n${formatDnsRecords(records)}`
      notes.push(message)
      ui.notice?.("warning", message)
    }
    // A sharing Hub keeps sharing while a new reader revision starts; first enablement waits for it.
    if (ready || hubShares) {
      const custom = choice.hostname ? `https://${choice.hostname}` : undefined
      // Only a ready revision, or the one Hub already links to, is known to accept the custom origin.
      const origin =
        custom && bound && (ready || serving.get("HUB_PUBLIC_SHARE_ORIGIN") === custom)
          ? custom
          : generated
      share = {
        sharing: true,
        origin,
        ...storage,
        allowSharedSite: choice.allowSharedSite === true,
      }
      notes.push(`Public sharing: new links use ${origin}.`)
      if (custom && origin !== custom && (bound || dnsReady))
        notes.push(
          `New links move to ${custom} on a later Update, once its certificate is bound and the reader is ready.`,
        )
    }
    if (!ready)
      notes.push(
        hubShares
          ? "The share reader's new revision is not ready yet. Check it in Azure before relying on new links."
          : "The share reader revision is not ready yet. Public sharing stays off in Hub; run Update again to recheck.",
      )
  } else {
    notes.push(
      "Public sharing is off. Hub keeps access to export storage so it can revoke and delete copied Builds.",
    )
  }
  const target = targetShareVariables(choice, current, expand, { sharing: share.sharing, dnsReady })
  const released = hubShareInputs(inputs, share)
  // Another release may have run between the Hub release and this cleanup.
  const hubUnchanged = async () => {
    const serving = await servingHub()
    const expected = new Map(
      Object.entries(released.runtime_environment_variables ?? {}).filter(([name]) =>
        name.startsWith("HUB_PUBLIC_SHARE_"),
      ),
    )
    if (
      serving.size !== expected.size ||
      [...expected].some(([name, value]) => serving.get(name) !== value)
    )
      block(
        "Hub's public sharing settings changed after this release. Nothing was changed; review the serving Hub and run Update again.",
      )
  }
  return {
    inputs: released,
    async finish() {
      if (!sameShareVariables(expand, target)) {
        ui.status(
          target.reader === "enabled"
            ? "Opening the public share reader"
            : "Closing public sharing access that Hub no longer uses",
        )
        await applyVariables(target, hubUnchanged)
      }
      return notes
    },
  }
}
