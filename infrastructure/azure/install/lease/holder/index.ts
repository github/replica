import type { AzureInstallation } from "../../types.ts"

export interface LockHolder {
  operator: string
  activity: string
  run: string
  startedAt: string
  // Azure's Last-Modified time, refreshed by the holder's heartbeat; independent of the holder's clock.
  lastActivity: Date
}

// Holders refresh their record every five minutes; one quiet for 15 minutes has very likely stopped.
export const heartbeatMilliseconds = 5 * 60 * 1000
export const activeHolderMilliseconds = 15 * 60 * 1000

const safe = (value: string) => value.replace(/[^\x21-\x7e]/g, "_").slice(0, 128) || "unknown"

// Who holds an operational lease, stored as metadata on the lock blob itself.
export function lockHolder(
  { azure }: Pick<AzureInstallation, "azure">,
  account: string,
  container: string,
  blob: string,
) {
  const target = [
    "--account-name",
    account,
    "--container-name",
    container,
    "--name",
    blob,
    "--auth-mode",
    "login",
  ]
  return {
    async record(
      lease: string,
      holder: Pick<LockHolder, "operator" | "activity" | "run" | "startedAt">,
    ): Promise<void> {
      await azure(
        "storage",
        "blob",
        "metadata",
        "update",
        ...target,
        "--lease-id",
        lease,
        "--metadata",
        `replica_operator=${safe(holder.operator)}`,
        `replica_activity=${safe(holder.activity)}`,
        `replica_run=${safe(holder.run)}`,
        `replica_started=${safe(holder.startedAt)}`,
        "replica_state=held",
      )
    },
    // Marks the record finished before the lease is released, so a later holder that records nothing, such as the
    // release command, isn't shown as this run.
    async finish(
      lease: string,
      holder: Pick<LockHolder, "operator" | "activity" | "run" | "startedAt">,
    ): Promise<void> {
      await azure(
        "storage",
        "blob",
        "metadata",
        "update",
        ...target,
        "--lease-id",
        lease,
        "--metadata",
        `replica_operator=${safe(holder.operator)}`,
        `replica_activity=${safe(holder.activity)}`,
        `replica_run=${safe(holder.run)}`,
        `replica_started=${safe(holder.startedAt)}`,
        "replica_state=released",
      )
    },
    async read(): Promise<LockHolder | undefined> {
      const value: unknown = JSON.parse(
        await azure(
          "storage",
          "blob",
          "show",
          ...target,
          "--query",
          "{metadata:metadata,lastModified:properties.lastModified}",
        ),
      )
      if (typeof value !== "object" || value === null || !("metadata" in value)) return undefined
      const metadata = value.metadata as Record<string, unknown> | null
      const lastModified = "lastModified" in value ? value.lastModified : undefined
      const field = (name: string) => {
        const entry = metadata?.[name]
        return typeof entry === "string" && /^[\x21-\x7e]{1,128}$/.test(entry) ? entry : undefined
      }
      if (field("replica_state") === "released") return undefined
      const operator = field("replica_operator")
      const time = typeof lastModified === "string" ? new Date(lastModified) : undefined
      if (!operator || !time || Number.isNaN(time.getTime())) return undefined
      return {
        operator,
        activity: field("replica_activity") ?? "unknown",
        run: field("replica_run") ?? "unknown",
        startedAt: field("replica_started") ?? "unknown",
        lastActivity: time,
      }
    },
  }
}

export function describeHolder(holder: LockHolder | undefined, now = new Date()): string {
  if (!holder)
    return "Holder: not recorded. The lock may come from an earlier installer version or the release command."
  const minutes = Math.max(0, Math.floor((now.getTime() - holder.lastActivity.getTime()) / 60000))
  return `Holder: ${holder.operator}; activity: ${holder.activity}; run ${holder.run}; started ${holder.startedAt}; last activity ${minutes} minute(s) ago.`
}

export function holderIsActive(holder: LockHolder | undefined, now = new Date()): boolean {
  return !!holder && now.getTime() - holder.lastActivity.getTime() < activeHolderMilliseconds
}
