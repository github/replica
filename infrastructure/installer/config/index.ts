import type { DeploymentConfig, PrivatePreviewChoice, PublicShareChoice } from "../types.ts"
import { configurationFields, parseAzureId } from "./fields/index.ts"
import { writePrivateJson } from "../write-private-json/index.ts"
import { readPrivateFile } from "../private-files/index.ts"
import type { WizardDraft } from "../session/index.ts"

export function assertDraftMatchesConfig(config: DeploymentConfig, draft?: WizardDraft): void {
  const fixed = { cloud: config.cloud, name: config.name, owner: config.owner, ...config.azure }
  if (
    draft &&
    (Object.keys(fixed) as (keyof typeof fixed)[]).some(
      (key) => draft.answers[key] !== undefined && draft.answers[key] !== fixed[key],
    )
  )
    throw new Error(
      "The draft conflicts with the saved installation target or owner. Both files were preserved. Restore the matching configuration or review the draft before resuming; use a new configuration path for another installation.",
    )
}

export function parseConfig(value: unknown): DeploymentConfig {
  function record(input: unknown): Record<string, unknown> {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new Error("Installation configuration must contain JSON objects.")
    }
    return input as Record<string, unknown>
  }
  function string(input: unknown, label: string, pattern: RegExp): string {
    if (
      typeof input !== "string" ||
      input.trim() !== input ||
      /[\u0000-\u001f\u007f]/.test(input) ||
      !pattern.test(input)
    ) {
      throw new Error(`Invalid ${label} in installation configuration.`)
    }
    return input
  }
  function keys(input: Record<string, unknown>, allowed: string[]): void {
    if (Object.keys(input).some((key) => !allowed.includes(key))) {
      throw new Error("Unknown configuration field. Store only documented settings, never secrets.")
    }
  }
  const config = record(value)
  keys(config, [
    "version",
    "cloud",
    "name",
    "owner",
    "npmRegistry",
    "azure",
    "privatePreview",
    "publicShare",
  ])
  if (config.version !== 1 || config.cloud !== "azure") {
    throw new Error("This installer supports configuration version 1 and cloud azure.")
  }
  const azure = record(config.azure)
  // Legacy v1 IP settings are accepted on read, but are no longer used or saved.
  keys(azure, ["subscriptionId", "tenantId", "location", "resourceGroup", "stateAllowedIp"])
  const name = configurationFields.name.parse(config.name)
  const npmRegistry =
    config.npmRegistry === undefined
      ? undefined
      : configurationFields.npmRegistry.parse(config.npmRegistry)
  const privatePreview =
    config.privatePreview === undefined
      ? undefined
      : parsePrivatePreview(record(config.privatePreview))
  const publicShare =
    config.publicShare === undefined ? undefined : parsePublicShare(record(config.publicShare))
  return {
    version: 1,
    cloud: "azure",
    name,
    owner: configurationFields.owner.parse(config.owner),
    ...(npmRegistry ? { npmRegistry } : {}),
    ...(privatePreview ? { privatePreview } : {}),
    ...(publicShare ? { publicShare } : {}),
    azure: {
      subscriptionId: parseAzureId(azure.subscriptionId),
      tenantId: parseAzureId(azure.tenantId),
      location: string(azure.location, "Azure region", /^[a-z][a-z0-9]+$/),
      resourceGroup: configurationFields.resourceGroup.parse(azure.resourceGroup),
    },
  }
}

export const readerHostname =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
// Hub's private preview addresses accept positive IDs up to the largest signed 64-bit integer.
export function isRepositoryId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  )
}

function parsePrivatePreview(value: Record<string, unknown>): PrivatePreviewChoice {
  const invalid = () => new Error("Invalid private preview settings in installation configuration.")
  if (
    Object.keys(value).some(
      (key) => !["reader", "inline", "hostname", "publishing", "writerRepositoryIds"].includes(key),
    )
  )
    throw invalid()
  const { reader, inline, hostname, writerRepositoryIds } = value
  // Configurations saved before the Hub setting published exactly the listed repositories.
  const publishing =
    value.publishing ?? (Array.isArray(writerRepositoryIds) && writerRepositoryIds.length > 0)
  if (
    (reader !== "off" && reader !== "on" && reader !== "removed") ||
    typeof inline !== "boolean" ||
    (inline && reader !== "on") ||
    (hostname !== undefined &&
      (typeof hostname !== "string" || hostname.length > 253 || !readerHostname.test(hostname))) ||
    !Array.isArray(writerRepositoryIds) ||
    writerRepositoryIds.some((id) => !isRepositoryId(id)) ||
    new Set(writerRepositoryIds).size !== writerRepositoryIds.length ||
    typeof publishing !== "boolean" ||
    (reader === "removed" && publishing) ||
    (!publishing && writerRepositoryIds.length > 0)
  )
    throw invalid()
  return {
    reader,
    inline,
    ...(typeof hostname === "string" ? { hostname } : {}),
    publishing,
    writerRepositoryIds: [...(writerRepositoryIds as string[])],
  }
}

// Every generated Container Apps hostname is one site, so a custom domain must be outside it.
export function isShareHostname(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 253 &&
    readerHostname.test(value) &&
    value !== "azurecontainerapps.io" &&
    !value.endsWith(".azurecontainerapps.io")
  )
}

function parsePublicShare(value: Record<string, unknown>): PublicShareChoice {
  const invalid = () => new Error("Invalid public sharing settings in installation configuration.")
  if (Object.keys(value).some((key) => !["reader", "hostname", "allowSharedSite"].includes(key)))
    throw invalid()
  const { reader, hostname, allowSharedSite } = value
  if (
    (reader !== "off" && reader !== "on" && reader !== "removed") ||
    (hostname !== undefined && (reader === "removed" || !isShareHostname(hostname))) ||
    (allowSharedSite !== undefined && (allowSharedSite !== true || reader !== "on"))
  )
    throw invalid()
  return {
    reader,
    ...(typeof hostname === "string" ? { hostname } : {}),
    ...(allowSharedSite ? { allowSharedSite } : {}),
  }
}

export async function loadConfig(path: string): Promise<DeploymentConfig> {
  const content = await readPrivateFile(path, { createDirectory: false })
  if (content === undefined)
    throw Object.assign(new Error(`Configuration file not found: ${path}.`), { code: "ENOENT" })
  return parseConfig(JSON.parse(content))
}

export async function saveConfig(
  path: string,
  config: DeploymentConfig,
  options?: { exclusive?: boolean },
): Promise<void> {
  await writePrivateJson(path, parseConfig(config), options)
}
