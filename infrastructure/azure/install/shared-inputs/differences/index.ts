import { canonicalJson } from "../../../../installer/canonical-json/index.ts"
import type { DeploymentConfig } from "../../../../installer/types.ts"
import type { SharedRecord } from "../../types.ts"

// Setup regenerates these on every run, so a failed run's local values are not operator changes.
const generated = new Set([
  "subscription_id",
  "name",
  "owner",
  "location",
  "resource_group_name",
  "grant_deployment_storage_access",
  "image",
  "deploy_hub",
  "acr_id",
  "runtime_database_secret",
  "setup_database_secret",
  "release_record",
])

// Update derives the private prototype service and public sharing settings from the saved choices, so they are compared through those choices.
function operatorInputs(inputs: Record<string, unknown>): Record<string, unknown> {
  const owned = Object.fromEntries(Object.entries(inputs).filter(([key]) => !generated.has(key)))
  for (const key of ["runtime_environment_variables", "runtime_secret_references"]) {
    const map = owned[key]
    if (typeof map !== "object" || map === null || Array.isArray(map)) continue
    const kept = Object.entries(map).filter(
      ([name]) => !name.startsWith("HUB_PRIVATE_PREVIEW_") && !name.startsWith("HUB_PUBLIC_SHARE_"),
    )
    if (kept.length) owned[key] = Object.fromEntries(kept)
    else delete owned[key]
  }
  return owned
}

// Names, never values, of the operator-owned settings where this machine's copy differs from the shared inputs.
export function sharedDifferences(
  record: SharedRecord,
  local: { config?: DeploymentConfig; inputs?: string },
  { compareChoices = true }: { compareChoices?: boolean } = {},
): string[] {
  const differences: string[] = []
  if (local.config) {
    const fields: [string, unknown, unknown][] = [
      ["name", local.config.name, record.config.name],
      ["owner", local.config.owner, record.config.owner],
      ...(["tenantId", "subscriptionId", "location", "resourceGroup"] as const).map(
        (key): [string, unknown, unknown] => [`azure.${key}`, local.config!.azure[key], record.config.azure[key]],
      ),
      ...(compareChoices
        ? ([
            ["npmRegistry", local.config.npmRegistry, record.config.npmRegistry],
            ["privatePreview", local.config.privatePreview, record.config.privatePreview],
            ["publicShare", local.config.publicShare, record.config.publicShare],
          ] as [string, unknown, unknown][])
        : []),
    ]
    for (const [name, mine, shared] of fields)
      if (canonicalJson(mine ?? null) !== canonicalJson(shared ?? null)) differences.push(`configuration ${name}`)
  }
  if (local.inputs === undefined) {
    differences.push("Terraform inputs (missing on this machine)")
    return differences
  }
  let inputs: unknown
  try {
    inputs = JSON.parse(local.inputs)
  } catch {
    inputs = undefined
  }
  if (typeof inputs !== "object" || inputs === null || Array.isArray(inputs)) {
    differences.push("Terraform inputs (unreadable on this machine)")
    return differences
  }
  const mine = operatorInputs(inputs as Record<string, unknown>)
  const shared = operatorInputs(record.terraformInputs)
  for (const key of [...new Set([...Object.keys(mine), ...Object.keys(shared)])].sort())
    if (canonicalJson(mine[key] ?? null) !== canonicalJson(shared[key] ?? null))
      differences.push(`Terraform input ${key}`)
  return differences
}
