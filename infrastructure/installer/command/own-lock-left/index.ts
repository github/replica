import { CommandExecutionError } from "../index.ts"
import {
  deniedStatus,
  errorBlocks,
  flatDetails,
  networkFailure,
} from "../transient-failure/index.ts"

// Terraform finished its work, but state storage reset the connection while it released the state lock it had taken.
// Returns that lock's ID, which the Azure backend also uses as the state blob's lease ID, so only this run's lease matches it.
export function ownLockLeft(error: unknown): string | undefined {
  if (!(error instanceof CommandExecutionError) || error.aborted) return undefined
  const details = flatDetails(error)
  const errors = errorBlocks(error)
  if (!details || !errors?.length || deniedStatus.test(details)) return undefined
  if (
    !errors.every((part) => /^Error releasing the state lock\b/i.test(part) && networkFailure(part))
  )
    return undefined
  const ids = new Set(
    [
      ...details.matchAll(
        /Lock Info: ID: ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi,
      ),
    ].map(([, id]) => id!),
  )
  return ids.size === 1 ? [...ids][0] : undefined
}

// The state blob named by a backend configuration file such as the one setup writes.
export function stateBlob(
  backend: string,
): { account: string; container: string; key: string } | undefined {
  const value = (name: string) =>
    new RegExp(`^\\s*${name}\\s*=\\s*"([^"]+)"\\s*$`, "m").exec(backend)?.[1]
  const [account, container, key] = [
    value("storage_account_name"),
    value("container_name"),
    value("key"),
  ]
  if (!account || !container || !key || !/^[a-z0-9]{3,24}$/.test(account)) return undefined
  return { account, container, key }
}

// Releases the state blob's lease with this run's lock ID. Azure refuses another run's lease, so this never clears it.
export function releaseLeaseArgs(
  { account, container, key }: NonNullable<ReturnType<typeof stateBlob>>,
  id: string,
  subscription?: string,
) {
  return [
    "storage",
    "blob",
    "lease",
    "release",
    "--account-name",
    account,
    "--container-name",
    container,
    "--blob-name",
    key,
    "--lease-id",
    id,
    "--auth-mode",
    "login",
    ...(subscription ? ["--subscription", subscription] : []),
    "--only-show-errors",
    "--output",
    "json",
  ]
}

// The lease was already gone, for example because the release whose response was lost had succeeded.
export const leaseAlreadyReleased = (error: unknown) =>
  error instanceof CommandExecutionError && /LeaseNotPresent/i.test(error.details() ?? "")
