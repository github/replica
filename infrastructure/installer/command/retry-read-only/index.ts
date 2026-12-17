import { setTimeout as delay } from "node:timers/promises"

import type { RunCommand } from "../../types.ts"
import { describeCommand } from "../describe/index.ts"
import { transientFailure } from "../transient-failure/index.ts"

// Commands that only read, or that set a state another attempt leaves the same, such as renewing a lease this run holds.
const readOnly = new Set([
  "az.acr.repository.show",
  "az.acr.task.show-run",
  "az.acr.task.logs",
  "az.containerapp.hostname.list",
  "az.containerapp.revision.activate",
  "az.containerapp.revision.deactivate",
  "az.identity.list",
  "az.identity.show",
  "az.keyvault.show",
  "az.keyvault.secret.show",
  "az.storage.blob.lease.renew",
  "az.storage.container-rm.exists",
  "az.account.list",
  "az.account.show",
  "az.account.get-access-token",
  "az.provider.show",
  "az.postgres.flexible-server.list-skus",
  "az.group.exists",
  "az.group.show",
  "az.storage.account.list",
  "az.storage.account.show",
  "az.storage.blob.exists",
  "az.storage.blob.show",
  "az.storage.blob.list",
  "az.storage.blob.download",
  "az.role.assignment.list",
  "az.keyvault.secret.list",
  "az.containerapp.job.execution.list",
  "az.containerapp.job.execution.show",
  "az.containerapp.job.list",
  "az.containerapp.list",
  "az.containerapp.show",
  "az.containerapp.revision.list",
  "az.containerapp.revision.show",
  "az.containerapp.replica.list",
  "terraform.state.list",
  "terraform.output",
  "terraform.show",
])

export function retryableCommand(executable: string, args: readonly string[]) {
  const { name } = describeCommand(executable, args)
  if (name === "az.rest") {
    const method = args.indexOf("--method")
    return method >= 0 && args[method + 1]?.toLowerCase() === "get"
  }
  if (name === "az.storage.blob.lease.renew") return args.includes("--lease-id")
  return readOnly.has(name)
}

// The installer's one retry policy: known read-only or repeatable commands, after transient network or service errors,
// reporting each retry.
export function retryReadOnly(
  run: RunCommand,
  {
    delays = [2_000, 5_000, 10_000],
    onRetry,
  }: { delays?: readonly number[]; onRetry?(message: string): void } = {},
): RunCommand {
  return async (executable, args, options) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run(executable, args, options)
      } catch (error) {
        if (
          attempt >= delays.length ||
          options?.signal?.aborted ||
          !transientFailure(error) ||
          !retryableCommand(executable, args)
        )
          throw error
        const wait = delays[attempt]!
        onRetry?.(
          `${options?.label ?? describeCommand(executable, args).label} hit a transient Azure error. Retrying in ${Math.ceil(wait / 1_000)}s (retry ${attempt + 1} of ${delays.length}).`,
        )
        await delay(wait, undefined, options?.signal && { signal: options.signal })
      }
    }
  }
}
