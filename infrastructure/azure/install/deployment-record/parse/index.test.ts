import { expect, it } from "vitest"

import { parseDeploymentSummary } from "./index.ts"

const summary = {
  id: "00000000-0000-4000-8000-000000000001",
  operation: "deployment",
  result: "failed",
  startedAt: "2026-11-29T18:02:11.000Z",
  operator: "ci-client-id",
  sourceCommit: "a".repeat(40),
  sourceDirty: false,
}

it("ignores fields added by newer setup versions so older operators can still load shared inputs", () => {
  expect(parseDeploymentSummary({ ...summary, phase: "release", restored: true })).toEqual(summary)
})

it("rejects a record with an invalid source commit", () => {
  expect(() => parseDeploymentSummary({ ...summary, sourceCommit: "main" })).toThrow(/invalid/)
})
