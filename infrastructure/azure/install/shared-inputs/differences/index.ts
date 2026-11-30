import { canonicalJson } from "../../../../installer/canonical-json/index.ts"
import type { DeploymentConfig } from "../../../../installer/types.ts"
import type { SharedRecord } from "../../types.ts"

// Names, never values, of the settings where this machine's copy differs from the shared inputs.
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
  const mine = inputs as Record<string, unknown>
  for (const key of [...new Set([...Object.keys(mine), ...Object.keys(record.terraformInputs)])].sort())
    if (canonicalJson(mine[key] ?? null) !== canonicalJson(record.terraformInputs[key] ?? null))
      differences.push(`Terraform input ${key}`)
  return differences
}
