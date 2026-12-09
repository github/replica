export type SnapshotResource = {
  address: string
  mode: string
  type: string
  name: string
  index?: number | string
  deposed_key?: string
  schema_version?: number
  values: Record<string, unknown>
}

export type StateSnapshot = {
  format_version: "1.0"
  values?: {
    outputs?: Record<string, { value: unknown; type?: unknown; sensitive: boolean }>
    root_module: {
      resources?: SnapshotResource[]
      child_modules?: { address: string; resources: SnapshotResource[] }[]
    }
  }
}

type RawInstance = {
  index_key?: number | string
  deposed?: string
  schema_version?: number
  attributes?: Record<string, unknown>
}
type RawResource = {
  module?: string
  mode: string
  type: string
  name: string
  instances?: RawInstance[]
}
type RawOutput = { value: unknown; type?: unknown; sensitive?: boolean }

// Shapes `terraform state pull` output like the state view of `terraform show -json`. `show` decodes saved
// attributes with the installed provider, so it fails after a provider upgrade removes an attribute that
// saved state still records. Saved state keeps that attribute until the next apply rewrites it.
export function snapshotFromState(raw: unknown): StateSnapshot {
  const invalid = () => new Error("Saved Terraform state has an unexpected shape.")
  if (typeof raw !== "object" || raw === null) throw invalid()
  const {
    version,
    resources = [],
    outputs = {},
  } = raw as { version?: unknown; resources?: unknown; outputs?: unknown }
  if (version !== 4 || !Array.isArray(resources) || typeof outputs !== "object" || outputs === null)
    throw invalid()
  const modules = new Map<string, SnapshotResource[]>()
  for (const resource of resources as RawResource[]) {
    if (
      typeof resource?.type !== "string" ||
      typeof resource.name !== "string" ||
      !Array.isArray(resource.instances)
    )
      throw invalid()
    const module = resource.module ?? ""
    const list = modules.get(module) ?? []
    modules.set(module, list)
    const prefix = `${module ? `${module}.` : ""}${resource.mode === "data" ? "data." : ""}${resource.type}.${resource.name}`
    for (const { index_key: index, deposed, schema_version, attributes } of resource.instances) {
      list.push({
        address: index === undefined ? prefix : `${prefix}[${JSON.stringify(index)}]`,
        mode: resource.mode,
        type: resource.type,
        name: resource.name,
        ...(index !== undefined && { index }),
        ...(deposed !== undefined && { deposed_key: deposed }),
        ...(schema_version !== undefined && { schema_version }),
        values: attributes ?? {},
      })
    }
  }
  const outputValues = Object.fromEntries(
    Object.entries(outputs as Record<string, RawOutput>).map(
      ([name, { value, type, sensitive }]) => [
        name,
        { value, type, sensitive: sensitive === true },
      ],
    ),
  )
  const root = modules.get("") ?? []
  const children = [...modules]
    .filter(([address]) => address)
    .map(([address, list]) => ({ address, resources: list }))
  const hasOutputs = Object.keys(outputValues).length > 0
  if (!root.length && !children.length && !hasOutputs) return { format_version: "1.0" }
  return {
    format_version: "1.0",
    values: {
      ...(hasOutputs && { outputs: outputValues }),
      root_module: {
        ...(root.length > 0 && { resources: root }),
        ...(children.length > 0 && { child_modules: children }),
      },
    },
  }
}
