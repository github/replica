import { readReplicaConfiguration } from "../read-replica-configuration/index.mjs"
import { validateTemplates } from "../validate-templates/index.mjs"

/** Reads optional template metadata without following a linked configuration file. */
export async function readTemplates(root, filename) {
  const value = await readReplicaConfiguration(root, filename)
  return value === undefined ? null : validateTemplates(value)
}
