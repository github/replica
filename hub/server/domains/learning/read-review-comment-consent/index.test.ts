import { expect, it } from "vitest"

import { readReviewCommentConsent } from "."

it("keeps deployment-wide review-comment consent off until explicitly enabled", () => {
  expect(readReviewCommentConsent({})).toBe(false)
  expect(readReviewCommentConsent({ REPLICA_LEARNING_REVIEW_COMMENT_CONSENT: "true" })).toBe(true)
})
