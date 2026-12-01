import { getDomain } from "tldts"

import { PublicSharingConfigurationError } from "../errors.ts"

type PublicShareExportStorageSettings = {
  accountUrl: string
  container: string
  managedIdentityClientId?: string
}

export interface PublicShareExportSettings {
  mode: "enabled"
  /** Origin that new links use, such as https://share.example.net. */
  origin: string
  storage: PublicShareExportStorageSettings
  /** True when the shared-site override let Hub enable sharing on a shared site. */
  sharedSite: boolean
}

/**
 * Sharing is off, but workers keep writing revocations and policy changes and deleting copied
 * files in the export container.
 */
export interface PublicShareExportDrainSettings {
  mode: "drain"
  storage: PublicShareExportStorageSettings
}

const optionalSettings = [
  "HUB_PUBLIC_SHARE_ORIGIN",
  "HUB_PUBLIC_SHARE_STORAGE_ACCOUNT",
  "HUB_PUBLIC_SHARE_STORAGE_CONTAINER",
  "HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE",
] as const
const generatedHostSuffix = ".azurecontainerapps.io"

function readBoolean(value: string | undefined, key: string) {
  if (value === undefined || value === "false") return false
  if (value === "true") return true
  throw new PublicSharingConfigurationError(`${key} must be true or false.`)
}

function readOrigin(value: string | undefined, key: string) {
  const origin = URL.parse(value ?? "")
  if (!origin || origin.origin !== value || origin.protocol !== "https:") {
    throw new PublicSharingConfigurationError(
      `${key} must be an exact HTTPS origin without a trailing slash.`,
    )
  }
  return origin
}

function isGenerated(hostname: string) {
  return hostname === generatedHostSuffix.slice(1) || hostname.endsWith(generatedHostSuffix)
}

function readStorage(environment: Readonly<Record<string, string | undefined>>) {
  const account = environment.HUB_PUBLIC_SHARE_STORAGE_ACCOUNT ?? ""
  const container = environment.HUB_PUBLIC_SHARE_STORAGE_CONTAINER ?? ""
  if (!/^[a-z0-9]{3,24}$/.test(account)) {
    throw new PublicSharingConfigurationError(
      "HUB_PUBLIC_SHARE_STORAGE_ACCOUNT must be an Azure storage account name.",
    )
  }
  if (!/^(?=.{3,63}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(container)) {
    throw new PublicSharingConfigurationError(
      "HUB_PUBLIC_SHARE_STORAGE_CONTAINER must be an Azure Blob container name.",
    )
  }
  return {
    accountUrl: `https://${account}.blob.core.windows.net`,
    container,
    ...(environment.AZURE_CLIENT_ID
      ? { managedIdentityClientId: environment.AZURE_CLIENT_ID }
      : {}),
  }
}

/**
 * Reads Hub's public share export settings. Returns undefined while sharing is off with no export
 * storage, drain settings while sharing is off but the export storage is still configured, and
 * throws for a partial configuration or a Hub hostname that shares a site with public shares.
 */
export function readPublicShareExportSettings(
  environment: Readonly<Record<string, string | undefined>>,
): PublicShareExportSettings | PublicShareExportDrainSettings | undefined {
  const enabled = environment.HUB_PUBLIC_SHARE_ENABLED
  const configured = optionalSettings.filter((key) => environment[key] !== undefined)
  if (enabled === "false") {
    if (configured.length === 0) return undefined
    if (
      configured.length === 2 &&
      configured.includes("HUB_PUBLIC_SHARE_STORAGE_ACCOUNT") &&
      configured.includes("HUB_PUBLIC_SHARE_STORAGE_CONTAINER")
    ) {
      return { mode: "drain", storage: readStorage(environment) }
    }
    throw new PublicSharingConfigurationError(
      "While HUB_PUBLIC_SHARE_ENABLED is false, set only HUB_PUBLIC_SHARE_STORAGE_ACCOUNT and HUB_PUBLIC_SHARE_STORAGE_CONTAINER, or no other public share settings.",
    )
  }
  if (enabled === undefined) {
    if (configured.length > 0) {
      throw new PublicSharingConfigurationError(
        "Set HUB_PUBLIC_SHARE_ENABLED explicitly for public share settings.",
      )
    }
    return undefined
  }
  if (enabled !== "true") {
    throw new PublicSharingConfigurationError("HUB_PUBLIC_SHARE_ENABLED must be true or false.")
  }
  const allowSharedSite = readBoolean(
    environment.HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE,
    "HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE",
  )
  const share = readOrigin(environment.HUB_PUBLIC_SHARE_ORIGIN, "HUB_PUBLIC_SHARE_ORIGIN")
  const storage = readStorage(environment)
  const hub = readOrigin(environment.HUB_APPLICATION_ORIGIN, "HUB_APPLICATION_ORIGIN")
  if (hub.hostname === share.hostname) {
    throw new PublicSharingConfigurationError(
      "HUB_PUBLIC_SHARE_ORIGIN must use a different hostname from Hub.",
    )
  }
  // Browsers use the whole Public Suffix List, including its private section, to decide sites.
  // azurecontainerapps.io is not listed, so every generated hostname is one site, including the
  // reader's generated hostname, which keeps working after a custom domain is added.
  const hubSite = getDomain(hub.hostname, { allowPrivateDomains: true })
  const sharedSite =
    !hubSite ||
    isGenerated(hub.hostname) ||
    hubSite === getDomain(share.hostname, { allowPrivateDomains: true })
  if (sharedSite && !allowSharedSite) {
    throw new PublicSharingConfigurationError(
      "Public sharing is refused while Hub uses a generated azurecontainerapps.io hostname or shares a site with HUB_PUBLIC_SHARE_ORIGIN. Give Hub a custom domain, or set HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE=true in a non-production installation.",
    )
  }
  return { mode: "enabled", origin: share.origin, storage, sharedSite }
}
