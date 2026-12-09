import { CommandExecutionError } from "../../../installer/command/index.ts"
import type { AzureInstallation } from "../types.ts"

// The signed-in Azure CLI user, or a service principal's client ID, for records and lock metadata.
export async function operatorIdentity({
  azure,
}: Pick<AzureInstallation, "azure">): Promise<string> {
  try {
    const account: unknown = JSON.parse(await azure("account", "show"))
    const name =
      typeof account === "object" &&
      account !== null &&
      "user" in account &&
      typeof account.user === "object" &&
      account.user !== null &&
      "name" in account.user
        ? account.user.name
        : undefined
    if (typeof name === "string" && /^[\x21-\x7e]{1,128}$/.test(name)) return name
  } catch (error) {
    if (
      (error instanceof CommandExecutionError && error.aborted) ||
      (error instanceof DOMException && error.name === "AbortError")
    )
      throw error
  }
  return "unknown"
}
