import { parseConfig } from "../../../../installer/config/index.ts"
import { readInstallationInputs } from "../../inputs/index.ts"
import { parseDeploymentSummary } from "../../deployment-record/parse/index.ts"
import type { SharedRecord } from "../../types.ts"

// Shared inputs come from storage that other operators can write, so they get the same checks as local files.
export async function parseSharedRecord(
  value: unknown,
  target: { name: string; subscriptionId: string },
): Promise<SharedRecord> {
  const invalid = (detail: string) =>
    new Error(
      `The shared inputs for ${target.name} are invalid: ${detail}. They were preserved; review the blob and its earlier versions before deploying.`,
    )
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw invalid("not an object")
  const record = value as Record<string, unknown>
  if (
    Object.keys(record).some(
      (key) =>
        ![
          "version",
          "revision",
          "updatedAt",
          "updatedBy",
          "config",
          "terraformInputs",
          "lastDeployment",
        ].includes(key),
    ) ||
    record.version !== 1
  )
    throw invalid("unsupported version or fields")
  if (
    typeof record.revision !== "number" ||
    !Number.isSafeInteger(record.revision) ||
    record.revision < 1
  )
    throw invalid("revision")
  if (
    typeof record.updatedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(record.updatedAt) ||
    typeof record.updatedBy !== "string" ||
    !/^[\x21-\x7e]{1,128}$/.test(record.updatedBy)
  )
    throw invalid("update time or operator")
  let config: SharedRecord["config"]
  try {
    config = parseConfig(record.config)
  } catch {
    throw invalid("configuration")
  }
  if (config.name !== target.name || config.azure.subscriptionId !== target.subscriptionId)
    throw invalid("it names a different installation or subscription")
  const inputs = record.terraformInputs
  if (typeof inputs !== "object" || inputs === null || Array.isArray(inputs))
    throw invalid("Terraform inputs")
  const terraformInputs = inputs as Record<string, unknown>
  try {
    await readInstallationInputs("", config, { content: JSON.stringify(terraformInputs) })
  } catch {
    throw invalid("Terraform inputs do not pass installation input validation")
  }
  const reference = (secret: unknown) =>
    typeof secret === "object" &&
    secret !== null &&
    "key_vault_id" in secret &&
    typeof secret.key_vault_id === "string" &&
    "secret_id" in secret &&
    typeof secret.secret_id === "string" &&
    /^https:\/\/[a-zA-Z0-9-]{1,24}\.vault\.azure\.net\/secrets\//.test(secret.secret_id)
  const release = terraformInputs.release_record
  if (
    typeof terraformInputs.image !== "string" ||
    !/^[a-z0-9][a-z0-9.:/-]+@sha256:[a-f0-9]{64}$/.test(terraformInputs.image) ||
    typeof terraformInputs.deploy_hub !== "boolean" ||
    !reference(terraformInputs.runtime_database_secret) ||
    !reference(terraformInputs.setup_database_secret) ||
    (release != null &&
      (typeof release !== "object" ||
        Object.values(release).some((field) => typeof field !== "string")))
  )
    throw invalid("generated Terraform inputs")
  let lastDeployment: SharedRecord["lastDeployment"]
  if (record.lastDeployment !== undefined) {
    try {
      lastDeployment = parseDeploymentSummary(record.lastDeployment)
    } catch {
      throw invalid("last deployment")
    }
  }
  return {
    version: 1,
    revision: record.revision,
    updatedAt: record.updatedAt,
    updatedBy: record.updatedBy,
    config,
    terraformInputs,
    ...(lastDeployment ? { lastDeployment } : {}),
  }
}
