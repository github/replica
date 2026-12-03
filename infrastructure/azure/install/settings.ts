import { createHash } from "node:crypto"
import type { DeploymentConfig } from "../../installer/types.ts"

// Names derive only from the subscription and installation name, so they can be found before the rest of the configuration is known.
export function installationNames(config: {
  name: DeploymentConfig["name"]
  azure: Pick<DeploymentConfig["azure"], "subscriptionId">
}) {
  const suffix = createHash("sha256")
    .update(`${config.azure.subscriptionId.toLowerCase()}/${config.name}`)
    .digest("hex")
    .slice(0, 10)
  return {
    stateGroup: `${config.name}-state`,
    foundationGroup: `${config.name}-foundation`,
    stateAccount: `replicastate${suffix}`,
    registry: `replicahub${suffix}`,
    vault: `replica-${suffix}`,
  }
}
