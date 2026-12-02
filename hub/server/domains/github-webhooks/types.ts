import type { Logger } from "pino"

import type { Prisma, PrismaClient } from "../../generated/prisma/client.ts"
import type { GitHubWebhookDeliveryAttempt } from "../../integrations/github/create-github-webhook-deliveries-client/types.ts"

export interface GitHubWebhookRecoveryDependencies {
  appId: string
  database: PrismaClient
  installationId: string
  listDeliveries: (
    cursor: string | null,
  ) => Promise<{ deliveries: GitHubWebhookDeliveryAttempt[]; nextCursor: string | null }>
  logger: Pick<Logger, "error" | "warn">
  now: () => Date
  redeliver: (githubDeliveryId: number | string) => Promise<"requested" | "unavailable">
}

export interface GitHubWebhookRecoveryLease {
  /** Extends the lease; false once another worker has taken it over. */
  renew: (data?: {
    cursor?: string | null
    lastCompletedScanStartedAt?: Date
    scanStartedAt?: Date | null
  }) => Promise<boolean>
  runWhileHeld: <T>(
    run: (transaction: Prisma.TransactionClient) => Promise<T>,
  ) => Promise<{ held: true; value: T } | { held: false }>
}
