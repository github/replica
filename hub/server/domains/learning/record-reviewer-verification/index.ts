import { getReviewCommentConsent } from "../../../repositories/learning-settings/get-review-comment-consent/index.ts"
import { getRepositoryEvaluationSetting } from "../../../repositories/evaluation-settings/get-repository-evaluation-setting/index.ts"
import type { Prisma } from "../../../generated/prisma/client.ts"
import { saveLearningReviewerVerification } from "../../../repositories/learning-reviewer-verifications/save-learning-reviewer-verification/index.ts"
import { recordLearningScoreRequest } from "../../../repositories/learning-score-requests/record-learning-score-request/index.ts"
import { findNewestSuccessfulBuildAfter } from "../../../repositories/prototypes/find-newest-successful-build-after/index.ts"
import { findReviewThreadFeedback } from "../../../repositories/review-comments/find-review-thread-feedback/index.ts"

/**
 * Asks for a fresh score when the person who gave review feedback resolves their own
 * thread. That is the clearest sign the change after their feedback worked. The newest
 * successful Build after the feedback Build stands in for the change. When there's no
 * later Build, nothing changed, so there's nothing to verify.
 */
export async function recordReviewerVerification(
  transaction: Pick<
    Prisma.TransactionClient,
    | "copilotConnection"
    | "repositoryLearningSetting"
    | "repositoryEvaluationSetting"
    | "build"
    | "learningReviewerVerification"
    | "learningScoreRequest"
    | "reviewThread"
  >,
  input: { threadId: string; resolverId: string; verifiedAt: Date; deploymentConsent?: boolean },
) {
  const thread = await findReviewThreadFeedback(transaction, input.threadId)
  if (!thread || thread.authorId !== input.resolverId) return
  const evaluation = await getRepositoryEvaluationSetting(transaction, thread.repositoryId)
  if (!evaluation?.enabled || !evaluation.evaluationGrantId) return
  const consent = await getReviewCommentConsent(
    transaction,
    thread.repositoryId,
    input.deploymentConsent ?? false,
  )
  if (consent.turnedOff || (!consent.hubAdministrator && !consent.repositoryGrantId)) return
  const later = await findNewestSuccessfulBuildAfter(transaction, {
    prototypeId: thread.prototypeId,
    after: thread.buildStartedAt,
  })
  if (!later) return
  await saveLearningReviewerVerification(transaction, {
    repositoryId: thread.repositoryId,
    prototypeId: thread.prototypeId,
    commitSha: later.commitSha,
    verifiedAt: input.verifiedAt,
  })
  await recordLearningScoreRequest(transaction, {
    repositoryId: thread.repositoryId,
    commitSha: later.commitSha,
  })
}
