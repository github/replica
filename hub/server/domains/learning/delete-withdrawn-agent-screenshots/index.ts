import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types.ts"

/**
 * Deletes the stored images taken under one withdrawn consent grant. A grant never becomes
 * active again, since turning consent back on makes a new one, so this cannot remove images
 * the repository allows now. The bytes go first so a failure leaves the record for a retry.
 */
export async function deleteWithdrawnAgentScreenshots(dependencies: {
  activeGrantId(): Promise<string | null>
  deleteRecord(id: string): Promise<unknown>
  grantId: string
  list(): Promise<{ id: string; storageKey: string }[]>
  storage: Pick<ArtifactStorage, "delete">
}) {
  if ((await dependencies.activeGrantId()) === dependencies.grantId) return
  const deletedIds = new Set<string>()
  for (let batch = 0; ; batch++) {
    const screenshots = await dependencies.list()
    if (screenshots.length === 0) return
    if (batch === 1_000) {
      throw new Error("Hub reached the withdrawn agent screenshot deletion batch limit.")
    }
    for (const screenshot of screenshots) {
      if (deletedIds.has(screenshot.id)) {
        throw new Error("Hub made no progress deleting withdrawn agent screenshots.")
      }
      const { status } = await dependencies.storage.delete(screenshot.storageKey)
      if (status !== "ok" && status !== "not-found") {
        throw new Error(`Hub could not delete a withdrawn agent screenshot (${status}).`)
      }
      await dependencies.deleteRecord(screenshot.id)
      deletedIds.add(screenshot.id)
    }
  }
}
