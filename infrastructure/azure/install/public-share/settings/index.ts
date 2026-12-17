import type { PublicShareChoice } from "../../../../installer/types.ts"
import type { ReaderMode } from "../../private-preview/settings/index.ts"

// What saved public-share Terraform state records.
export interface ShareState {
  reader: ReaderMode
  writer: boolean
  // Reader grants can outlive a failed apply that never created the app.
  readerGrants: boolean
  boundHostname?: string
}

export interface ShareVariables {
  reader: ReaderMode
  custom_hostname: string | null
  bind_custom_hostname: boolean
  writer: boolean
}

export const noShareState: ShareState = { reader: "absent", writer: false, readerGrants: false }

export const offShareChoice: PublicShareChoice = { reader: "off" }

function withHostname(
  reader: ReaderMode,
  hostname: string | undefined,
  current: ShareState,
  dnsReady: boolean,
): ShareVariables {
  const bound = reader === "enabled" ? (hostname ?? null) : null
  return {
    reader,
    custom_hostname: bound,
    bind_custom_hostname: bound !== null && (current.boundHostname === bound || dnsReady),
    // Hub keeps its export grant while the storage exists, so it can revoke and delete copies.
    writer: true,
  }
}

/*
 * Before the Hub release. Ingress opens only for a Hub that already shares, so a link revoked while
 * sharing was off never becomes viewable before the new Hub can write its revocation. Ingress that
 * a sharing Hub still links to stays open until that Hub is replaced.
 */
export function expandShareVariables(
  choice: PublicShareChoice,
  current: ShareState,
  { hubShares, dnsReady }: { hubShares: boolean; dnsReady: boolean },
): ShareVariables {
  if (choice.reader === "on" && current.boundHostname && current.boundHostname !== choice.hostname)
    throw new Error(
      `Public sharing blocked: the reader is already bound to ${current.boundHostname}. Changing or removing its hostname is not supported while sharing is on. Turn sharing off first, then choose the new hostname. No changes were made.`,
    )
  const reader: ReaderMode =
    choice.reader === "on"
      ? hubShares
        ? "enabled"
        : "disabled"
      : current.reader === "enabled" && hubShares
        ? "enabled"
        : current.reader === "absent"
          ? "absent"
          : "disabled"
  const hostname = choice.reader === "on" ? choice.hostname : current.boundHostname
  return withHostname(reader, hostname, current, dnsReady)
}

// After the Hub release: what the released Hub uses.
export function targetShareVariables(
  choice: PublicShareChoice,
  current: ShareState,
  expand: ShareVariables,
  { sharing, dnsReady }: { sharing: boolean; dnsReady: boolean },
): ShareVariables {
  const reader: ReaderMode =
    choice.reader === "removed" || expand.reader === "absent"
      ? "absent"
      : choice.reader === "on" && sharing
        ? "enabled"
        : "disabled"
  return withHostname(
    reader,
    choice.reader === "on" ? choice.hostname : undefined,
    current,
    dnsReady,
  )
}

export function sameShareVariables(left: ShareVariables, right: ShareVariables) {
  return JSON.stringify(left) === JSON.stringify(right)
}

// Sharing that was never turned on needs no Terraform root, state or Azure resources.
export function needsShareRoot(choice: PublicShareChoice, stateExists: boolean) {
  return stateExists || choice.reader === "on"
}

type StateResource = { address?: unknown; values?: { name?: unknown; ingress?: unknown[] } }

function stateResources(snapshot: unknown): StateResource[] {
  const invalid = () =>
    new Error("Public sharing blocked: saved state has an unexpected shape. No changes were made.")
  if (typeof snapshot !== "object" || snapshot === null) throw invalid()
  const { format_version: format, values } = snapshot as {
    format_version?: unknown
    values?: unknown
  }
  if (format !== "1.0") throw invalid()
  if (values === undefined) return []
  const root = (
    values as { root_module?: { resources?: unknown; child_modules?: unknown[] } } | null
  )?.root_module
  if (
    !root ||
    root.child_modules?.length ||
    (root.resources !== undefined && !Array.isArray(root.resources))
  )
    throw invalid()
  return (root.resources ?? []) as StateResource[]
}

// An earlier On can stop after seeding empty state. Validates the snapshot's shape first.
export function stateHasResources(snapshot: unknown) {
  return stateResources(snapshot).length > 0
}

// Reads `terraform show -json` of the public-share root.
export function readShareState(snapshot: unknown): ShareState {
  const resources = stateResources(snapshot)
  const find = (address: string) => resources.find((resource) => resource.address === address)
  const app = find("azurerm_container_app.reader[0]")
  const domain = find("azurerm_container_app_custom_domain.reader[0]")?.values?.name
  return {
    reader: !app ? "absent" : app.values?.ingress?.length ? "enabled" : "disabled",
    writer: Boolean(find("azurerm_role_assignment.writer[0]")),
    readerGrants: Boolean(
      find("azurerm_role_assignment.image_pull[0]") ||
      find("azurerm_role_assignment.reader_exports[0]"),
    ),
    ...(typeof domain === "string" ? { boundHostname: domain } : {}),
  }
}
