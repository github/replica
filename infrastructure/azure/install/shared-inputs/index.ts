import { CommandExecutionError } from "../../../installer/command/index.ts"
import { canonicalJson } from "../../../installer/canonical-json/index.ts"
import { blobJson } from "../blob-json/index.ts"
import { installationNames } from "../settings.ts"
import type { AzureInstallation, DeploymentSummary, SharedRecord } from "../types.ts"
import { parseSharedRecord } from "./parse/index.ts"

export interface SharedTarget {
  name: string
  subscriptionId: string
}

// The canonical inputs live beside Terraform state, behind the same access, versioning, and soft deletion.
export function sharedInputs(context: Pick<AzureInstallation, "azure">, target: SharedTarget) {
  const store = blobJson(context, {
    account: installationNames({
      name: target.name,
      azure: { subscriptionId: target.subscriptionId },
    }).stateAccount,
    container: "terraform",
    blob: `${target.name}/installation.json`,
  })
  return {
    location: store.location,
    etag: store.etag,
    async read(): Promise<{ record: SharedRecord; etag: string } | undefined> {
      const current = await store.read()
      if (!current) return undefined
      return { record: await parseSharedRecord(current.value, target), etag: current.etag }
    },
    // expected: the version this run loaded, or undefined when no shared inputs existed.
    async publish(
      next: Pick<SharedRecord, "config" | "terraformInputs" | "updatedBy"> & {
        lastDeployment?: DeploymentSummary
      },
      expected: { record: SharedRecord; etag: string } | undefined,
    ): Promise<{ record: SharedRecord; etag?: string }> {
      const record: SharedRecord = {
        version: 1,
        revision: (expected?.record.revision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: next.updatedBy,
        config: next.config,
        terraformInputs: next.terraformInputs,
        ...((next.lastDeployment ?? expected?.record.lastDeployment)
          ? { lastDeployment: next.lastDeployment ?? expected?.record.lastDeployment }
          : {}),
      }
      // Validate exactly what will be stored, so no other operator receives inputs that setup would reject.
      await parseSharedRecord(JSON.parse(canonicalJson(record)), target)
      let etag: string | undefined
      try {
        etag = await store.write(record, expected?.etag)
      } catch (error) {
        if (
          (error instanceof CommandExecutionError && error.aborted) ||
          (error instanceof DOMException && error.name === "AbortError")
        )
          throw error
        let current: string | undefined
        try {
          current = await store.etag()
        } catch {
          current = expected?.etag
        }
        if (current !== expected?.etag)
          throw new Error(
            `The shared inputs at ${store.location.account}/${store.location.container}/${store.location.blob} changed after this run loaded them, so they were not overwritten. Another operator may have deployed; load the shared inputs again before retrying.`,
            { cause: error },
          )
        throw new Error(
          `The shared inputs at ${store.location.account}/${store.location.container}/${store.location.blob} could not be written. Check Storage Blob Data Contributor access on the state account. Nothing was overwritten.`,
          { cause: error },
        )
      }
      return { record, etag }
    },
  }
}
