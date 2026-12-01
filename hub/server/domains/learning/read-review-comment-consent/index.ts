import { LearningConfigurationError } from "../errors.ts"

export function readReviewCommentConsent(environment: NodeJS.ProcessEnv) {
  const value = environment.REPLICA_LEARNING_REVIEW_COMMENT_CONSENT?.trim().toLowerCase()
  if (value !== undefined && value !== "true" && value !== "false") {
    throw new LearningConfigurationError(
      "REPLICA_LEARNING_REVIEW_COMMENT_CONSENT must be true or false.",
    )
  }
  return value === "true"
}
