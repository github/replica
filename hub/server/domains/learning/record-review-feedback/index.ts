import { getReviewCommentConsent } from "../../../repositories/learning-settings/get-review-comment-consent/index.ts"
import { getRepositoryEvaluationSetting } from "../../../repositories/evaluation-settings/get-repository-evaluation-setting/index.ts"
import type { Prisma } from "../../../generated/prisma/client.ts"
import { saveLearningReviewFeedback } from "../../../repositories/learning-review-feedback/save-learning-review-feedback/index.ts"
import { findNewestSuccessfulBuildAfter } from "../../../repositories/prototypes/find-newest-successful-build-after/index.ts"
import { findReviewThreadFeedback } from "../../../repositories/review-comments/find-review-thread-feedback/index.ts"
import { REVIEW_FEEDBACK_WAIT_MS } from "./constants.ts"

/**
 * Starts a one-day wait after the first review feedback on a prototype's commit, so its
 * applied learnings are scored once more after people have had time to respond. A new
 * thread is feedback on the Build it was left on. A reply is feedback on the newest
 * Build since that one, since people usually reply about the latest work.
 */
export async function recordReviewFeedback(
  transaction: Pick<
    Prisma.TransactionClient,
    | "copilotConnection"
    | "repositoryLearningSetting"
    | "repositoryEvaluationSetting"
    | "build"
    | "learningReviewFeedback"
    | "reviewThread"
  >,
  input: { threadId: string; reply: boolean; givenAt: Date; deploymentConsent?: boolean },
) {
  const thread = await findReviewThreadFeedback(transaction, input.threadId)
  if (!thread) return
  const evaluation = await getRepositoryEvaluationSetting(transaction, thread.repositoryId)
  if (!evaluation?.enabled || !evaluation.evaluationGrantId) return
  const consent = await getReviewCommentConsent(
    transaction,
    thread.repositoryId,
    input.deploymentConsent ?? false,
  )
  if (consent.turnedOff || (!consent.hubAdministrator && !consent.repositoryGrantId)) return
  const later = input.reply
    ? await findNewestSuccessfulBuildAfter(transaction, {
        prototypeId: thread.prototypeId,
        after: thread.buildStartedAt,
      })
    : null
  const commitSha = later?.commitSha ?? thread.buildCommitSha
  if (!commitSha) return
  await saveLearningReviewFeedback(transaction, {
    repositoryId: thread.repositoryId,
    prototypeId: thread.prototypeId,
    commitSha,
    dueAt: new Date(input.givenAt.getTime() + REVIEW_FEEDBACK_WAIT_MS),
  })
}
