const fixed = new Set([
  "azurerm_resource_group.share",
  "azurerm_storage_account.exports",
  "azurerm_storage_container.exports",
  "azurerm_container_app_environment.share",
  "azurerm_user_assigned_identity.reader",
])
// Only these may be removed, and only because their count dropped to zero.
const optional = new Set([
  "azurerm_container_app.reader[0]",
  "azurerm_role_assignment.image_pull[0]",
  "azurerm_role_assignment.reader_exports[0]",
  "azurerm_container_app_custom_domain.reader[0]",
  "azurerm_role_assignment.writer[0]",
])
const updatable = new Set(["azurerm_container_app.reader[0]"])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// The export storage, environment and identity are only ever created or left unchanged.
export function validatePublicSharePlan(plan: unknown): void {
  const reject = (reason: string): never => {
    throw new Error(`Public sharing plan blocked: ${reason} No changes were applied.`)
  }
  if (
    !isRecord(plan) ||
    plan.complete === false ||
    plan.errored === true ||
    !Array.isArray(plan.resource_changes)
  )
    return reject("Terraform did not return a complete plan.")
  const seen = new Set<string>()
  for (const resource of plan.resource_changes) {
    if (
      !isRecord(resource) ||
      typeof resource.address !== "string" ||
      !isRecord(resource.change) ||
      !Array.isArray(resource.change.actions)
    )
      return reject("the plan has an unreadable resource change.")
    const { address, change } = resource
    const actions = (change.actions as unknown[]).join("/")
    if ((!fixed.has(address) && !optional.has(address)) || seen.has(address))
      return reject(`${address} is outside public sharing.`)
    seen.add(address)
    if (change.importing !== undefined) return reject(`${address} would be imported.`)
    if (resource.previous_address !== undefined)
      return reject(`${address} would move from another address.`)
    if (!allowedAction(address, actions)) return reject(`${actions} ${address} is not allowed.`)
  }
}

function allowedAction(address: string, actions: string) {
  return (
    actions === "create" ||
    actions === "no-op" ||
    (actions === "update" && updatable.has(address)) ||
    (actions === "delete" && optional.has(address))
  )
}

// Terraform's generic guard blocks every deletion; these are the reviewed exceptions.
export function allowedShareDeletion({
  address,
  change,
}: {
  address: string
  change: { actions: string[] }
}) {
  const actions = change.actions.join("/")
  return actions === "delete" && allowedAction(address, actions)
}
