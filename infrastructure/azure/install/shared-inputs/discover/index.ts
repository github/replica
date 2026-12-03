import { configurationFields, parseAzureId } from "../../../../installer/config/fields/index.ts"
import type { RunCommand, WizardUI } from "../../../../installer/types.ts"
import type { SharedTarget } from "../index.ts"

// Installation names and subscription IDs can't contain spaces, so this can't collide with a real choice.
const back = "go back"

// Lets an operator pick an existing installation from Azure instead of a local file. Read-only.
export async function chooseSharedInstallation(
  run: RunCommand,
  ui: Pick<WizardUI, "select" | "status">,
): Promise<SharedTarget | undefined> {
  const accounts: unknown = JSON.parse(
    await run("az", ["account", "list", "--output", "json", "--only-show-errors"]),
  )
  const subscriptions = (Array.isArray(accounts) ? accounts : []).filter(
    (account): account is { id: string; name: string; state: string } =>
      typeof account?.id === "string" && typeof account?.name === "string" && account.state === "Enabled",
  )
  if (!subscriptions.length)
    throw new Error(
      "Your Azure CLI sign-in has no enabled subscriptions. Sign in with az login in a separate terminal, then restart setup.",
    )
  const subscription = await ui.select("Choose the subscription that contains the installation.", [
    ...subscriptions.map(({ id, name }) => ({ label: `${name} (${id})`, value: id })),
    { label: "Back", value: back },
  ])
  if (subscription === back) return undefined
  const subscriptionId = parseAzureId(subscription)
  // The installer tags each state resource group with its installation name.
  const found: unknown = JSON.parse(
    await run("az", [
      "group",
      "list",
      "--tag",
      "managed_by=replica-installer",
      "--query",
      "[].tags.installation",
      "--subscription",
      subscriptionId,
      "--output",
      "json",
      "--only-show-errors",
    ]),
  )
  const installations = [
    ...new Set(
      (Array.isArray(found) ? found : []).filter(
        (name): name is string => {
          try {
            return configurationFields.name.parse(name) === name
          } catch {
            return false
          }
        },
      ),
    ),
  ].sort()
  if (!installations.length) {
    ui.status(
      `No Replica installations were found in ${subscriptionId}. You need at least Reader on an installation's state resource group to find it.`,
    )
    return undefined
  }
  const name = await ui.select("Choose the installation to update.", [
    ...installations.map((value) => ({ label: value, value })),
    { label: "Back", value: back },
  ])
  return name === back ? undefined : { name, subscriptionId }
}
