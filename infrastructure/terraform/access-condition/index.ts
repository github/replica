type ResourceChange = {
  type?: string
  change: { actions: string[]; before?: unknown; after?: unknown }
}

const text = (value: unknown) => (typeof value === "string" ? value : "")

// From azurerm 5.2 a role assignment's condition updates in place instead of replacing the grant, so a plan can
// remove or alter an access restriction without any deletion. Such a change needs the same review as a replacement.
export function changesAccessCondition({ type, change }: ResourceChange): boolean {
  if (type !== "azurerm_role_assignment" || !change.actions.includes("update")) return false
  const before = (change.before ?? {}) as Record<string, unknown>
  const after = (change.after ?? {}) as Record<string, unknown>
  return ["condition", "condition_version"].some((name) => text(before[name]) !== text(after[name]))
}
