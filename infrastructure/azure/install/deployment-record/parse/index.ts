import type { DeploymentSummary } from "../../types.ts"

const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/

export function parseDeploymentSummary(value: unknown): DeploymentSummary {
  const invalid = () => new Error("A deployment record is invalid. It was preserved.")
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid()
  const record = value as Record<string, unknown>
  const allowed = [
    "id",
    "operation",
    "result",
    "startedAt",
    "finishedAt",
    "operator",
    "run",
    "sourceCommit",
    "sourceDirty",
    "image",
  ]
  // Newer setup versions may add fields; older versions ignore them instead of rejecting shared inputs.
  if (
    typeof record.id !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(record.id) ||
    record.operation !== "deployment" ||
    !["started", "succeeded", "failed"].includes(String(record.result)) ||
    typeof record.startedAt !== "string" ||
    !timestamp.test(record.startedAt) ||
    (record.finishedAt !== undefined &&
      (typeof record.finishedAt !== "string" || !timestamp.test(record.finishedAt))) ||
    typeof record.operator !== "string" ||
    !/^[\x21-\x7e]{1,128}$/.test(record.operator) ||
    (record.run !== undefined &&
      (typeof record.run !== "string" || !/^https:\/\/[\x21-\x7e]{1,500}$/.test(record.run))) ||
    typeof record.sourceCommit !== "string" ||
    !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(record.sourceCommit) ||
    typeof record.sourceDirty !== "boolean" ||
    (record.image !== undefined &&
      (typeof record.image !== "string" ||
        !/^[a-z0-9][a-z0-9.:/-]+@sha256:[a-f0-9]{64}$/.test(record.image)))
  )
    throw invalid()
  return Object.fromEntries(
    Object.entries(record).filter(([key, value]) => allowed.includes(key) && value !== undefined),
  ) as unknown as DeploymentSummary
}
