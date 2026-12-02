import { beginGitHubWebhookRedeliveryAttempt } from "../../../repositories/github-webhook-redeliveries/begin-github-webhook-redelivery-attempt/index.ts"
import { claimDueGitHubWebhookRedeliveries } from "../../../repositories/github-webhook-redeliveries/claim-due-github-webhook-redeliveries/index.ts"
import { recordGitHubWebhookRedeliveryAttempt } from "../../../repositories/github-webhook-redeliveries/record-github-webhook-redelivery-attempt/index.ts"
import { releaseGitHubWebhookRedeliveryClaim } from "../../../repositories/github-webhook-redeliveries/release-github-webhook-redelivery-claim/index.ts"
import { settleGitHubWebhookRedeliveries } from "../../../repositories/github-webhook-redeliveries/settle-github-webhook-redeliveries/index.ts"
import {
  maximumWebhookRedeliveryAttempts,
  webhookRecoveryLeaseMs,
  webhookRedeliveriesPerRun,
} from "../constants.ts"
import type { GitHubWebhookRecoveryDependencies, GitHubWebhookRecoveryLease } from "../types.ts"

const minute = 60 * 1_000

function backoffMs(attempts: number) {
  return Math.min(minute * 2 ** (attempts - 1), 60 * minute)
}

/**
 * Settles redeliveries that reached the Hub, then asks GitHub to redeliver the due
 * ones with exponential backoff. The Hub's delivery receipts make a duplicate
 * redelivery harmless.
 */
export async function redeliverGitHubWebhookDeliveries(
  { database, logger, now, redeliver }: GitHubWebhookRecoveryDependencies,
  lease: GitHubWebhookRecoveryLease,
  deliveredIds: string[],
): Promise<boolean> {
  const currentTime = now()
  const staleBefore = new Date(currentTime.getTime() - webhookRecoveryLeaseMs)
  const settled = await settleGitHubWebhookRedeliveries(database, {
    deliveredIds,
    keepLease: lease.renew,
    maximumAttempts: maximumWebhookRedeliveryAttempts,
    now: currentTime,
    staleBefore,
  })
  if (!settled) return false
  for (let index = 0; index < webhookRedeliveriesPerRun; index += 1) {
    if (!(await lease.renew())) return false
    const claimTime = now()
    const claim = await lease.runWhileHeld((transaction) =>
      claimDueGitHubWebhookRedeliveries(transaction, {
        limit: 1,
        maximumAttempts: maximumWebhookRedeliveryAttempts,
        now: claimTime,
        staleBefore: new Date(claimTime.getTime() - webhookRecoveryLeaseMs),
      }),
    )
    if (!claim.held) return false
    const [redelivery] = claim.value
    if (!redelivery) break
    const started = await lease.runWhileHeld((transaction) =>
      beginGitHubWebhookRedeliveryAttempt(transaction, redelivery),
    )
    if (!started.held || !started.value) {
      await releaseGitHubWebhookRedeliveryClaim(database, {
        id: redelivery.id,
        reservationId: redelivery.reservationId,
        retryAt: now(),
      })
      if (!started.held) return false
      continue
    }
    let failureCode: string | null = null
    try {
      if ((await redeliver(redelivery.githubDeliveryId)) === "unavailable") {
        failureCode = "remote_unavailable"
      }
    } catch (error) {
      failureCode = "github_unavailable"
      logger.warn({ deliveryId: redelivery.id, err: error }, "GitHub webhook redelivery failed")
    }
    await recordGitHubWebhookRedeliveryAttempt(database, {
      attempts: redelivery.attempts + 1,
      failureCode,
      id: redelivery.id,
      retryAt: new Date(now().getTime() + backoffMs(redelivery.attempts + 1)),
    })
  }
  return true
}
