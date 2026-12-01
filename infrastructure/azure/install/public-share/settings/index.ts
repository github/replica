import type { PublicShareChoice } from "../../../../installer/types.ts"
import type { ReaderMode } from "../../private-preview/settings/index.ts"

// What saved public-share Terraform state records.
export interface ShareState {
  reader: ReaderMode
  writer: boolean
  boundHostname?: string
}

export interface ShareVariables {
  reader: ReaderMode
  custom_hostname: string | null
  bind_custom_hostname: boolean
  writer: boolean
}

export const noShareState: ShareState = { reader: "absent", writer: false }

export const offShareChoice: PublicShareChoice = { reader: "off" }

const rank: Record<ReaderMode, number> = { absent: 0, disabled: 1, enabled: 2 }

export function targetShareVariables(
  choice: PublicShareChoice,
  current: ShareState,
  { dnsReady }: { dnsReady: boolean },
): ShareVariables {
  const reader: ReaderMode =
    choice.reader === "on"
      ? "enabled"
      : choice.reader === "removed" || current.reader === "absent"
        ? "absent"
        : "disabled"
  const enabled = reader === "enabled"
  const hostname = enabled ? (choice.hostname ?? null) : null
  if (enabled && current.boundHostname && current.boundHostname !== hostname)
    throw new Error(
      `Public sharing blocked: the reader is already bound to ${current.boundHostname}. Changing or removing its hostname is not supported while sharing is on. Turn sharing off first, then choose the new hostname. No changes were made.`,
    )
  return {
    reader,
    custom_hostname: hostname,
    bind_custom_hostname: hostname !== null && (current.boundHostname === hostname || dnsReady),
    writer: enabled,
  }
}

// Before Hub changes, keep everything the running Hub may still use; afterwards, apply the target.
export function expandShareVariables(current: ShareState, target: ShareVariables): ShareVariables {
  const reader = rank[current.reader] > rank[target.reader] ? current.reader : target.reader
  const enabled = reader === "enabled"
  const hostname = target.custom_hostname ?? (enabled ? (current.boundHostname ?? null) : null)
  return {
    reader,
    custom_hostname: hostname,
    bind_custom_hostname:
      hostname !== null && (current.boundHostname === hostname || target.bind_custom_hostname),
    writer: target.writer || current.writer,
  }
}

export function sameShareVariables(left: ShareVariables, right: ShareVariables) {
  return JSON.stringify(left) === JSON.stringify(right)
}

// Sharing that was never turned on needs no Terraform root, state or Azure resources.
export function needsShareRoot(choice: PublicShareChoice, stateExists: boolean) {
  return stateExists || choice.reader === "on"
}

// An earlier On can stop after seeding empty state; Off or Remove must not create resources then.
export function stateHasResources(snapshot: unknown) {
  const resources = (snapshot as { values?: { root_module?: { resources?: unknown } } } | null)
    ?.values?.root_module?.resources
  return Array.isArray(resources) && resources.length > 0
}

type StateResource = { address?: unknown; values?: { name?: unknown; ingress?: unknown[] } }

// Reads `terraform show -json` of the public-share root.
export function readShareState(snapshot: unknown): ShareState {
  const invalid = () => new Error("Public sharing blocked: saved state has an unexpected shape. No changes were made.")
  if (typeof snapshot !== "object" || snapshot === null) throw invalid()
  const { format_version: format, values } = snapshot as { format_version?: unknown; values?: unknown }
  if (format !== "1.0") throw invalid()
  if (values === undefined) return noShareState
  const root = (values as { root_module?: { resources?: unknown; child_modules?: unknown[] } }).root_module
  if (!root || root.child_modules?.length || (root.resources !== undefined && !Array.isArray(root.resources)))
    throw invalid()
  const resources = (root.resources ?? []) as StateResource[]
  const find = (address: string) => resources.find((resource) => resource.address === address)
  const app = find("azurerm_container_app.reader[0]")
  const domain = find("azurerm_container_app_custom_domain.reader[0]")?.values?.name
  return {
    reader: !app ? "absent" : app.values?.ingress?.length ? "enabled" : "disabled",
    writer: Boolean(find("azurerm_role_assignment.writer[0]")),
    ...(typeof domain === "string" ? { boundHostname: domain } : {}),
  }
}
