import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { z } from "zod"

import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { formatAiCredits } from "../../../utils/format-ai-credits/index.ts"
import { allowsSessionEvaluation } from "../allows-session-evaluation/index.ts"

const screenshotSchema = z
  .object({
    consentGrantId: z.string().optional(),
    sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  })
  .loose()
const usageSchema = z
  .object({
    reports: z.array(
      z
        .object({
          prototypeId: z.string().optional(),
          used: z.array(
            z
              .object({
                // The ID is passed to the package as an argument, so it must never
                // read as an option.
                id: z
                  .string()
                  .min(1)
                  .max(255)
                  .refine((id) => !id.startsWith("-")),
                memoryId: z.string().min(1).max(255),
                before: screenshotSchema.optional(),
                after: screenshotSchema.optional(),
              })
              .loose(),
          ),
        })
        .loose(),
    ),
  })
  .loose()
const spentSchema = z
  .object({
    usage: z
      .object({
        requests: z.number().int().nonnegative(),
        nanoAiu: z.number().int().nonnegative(),
      })
      .loose(),
  })
  .loose()
const refusedCodes = ["unauthorized", "installation_revoked", "permission_denied"]
const scoredSchema = spentSchema.extend({
  score: z.object({ id: z.string().min(1).max(255), memoryId: z.string().min(1).max(255) }).loose(),
})

/**
 * Scores each learning agents said they applied in one built commit, one Copilot call at a
 * time, while the shared monthly budget lasts. Each attempt is recorded with what it cost,
 * even when it fails, so spending is never undercounted. Returns "paused" when Copilot or
 * the budget is unavailable, so the request is kept and tried again later, and "deferred"
 * when a person is waiting on a learning run, which goes first. When a reviewer verified
 * the commit, each learning is scored once more with that verification, and the first
 * score is kept. A report that names a prototype gets only that prototype's verification,
 * since two prototypes can share a commit. A day after review feedback on the prototype's
 * Build, each learning is also scored once with the review threads about that Build and
 * their reactions. Only a learning's newest score counts later, so each of these re-scores
 * carries both the verification and the review threads when there are any. The store's
 * copy of the comments is brought up to date before each re-score that reads them. When
 * the copy fails, those re-scores are tried again later, and once no retry is left, a
 * verification is scored without them. Each new score flags its learning so the daily job
 * checks whether its wording should change.
 */
export async function scoreAppliedLearnings(dependencies: {
  commitSha: string
  credential(): Promise<{ githubToken?: string } | null>
  deleteRequest(): Promise<unknown>
  findRun(
    usedLearningId: string,
    trigger: "USAGE" | "REVIEWER_VERIFICATION" | "REVIEW_FEEDBACK",
  ): Promise<{ state: string } | null>
  finish(
    runId: string,
    input: { aiCredits: string; copilotRequests: number; finishedAt: Date } & (
      { state: "SUCCEEDED"; scoreId: string } | { state: "FAILED"; failureCode: string }
    ),
  ): Promise<unknown>
  hasPendingUserRun(): Promise<boolean>
  isEnabled(): Promise<boolean>
  now(): Date
  prepare(): Promise<string[]>
  readDiff(): Promise<string | null>
  readScreenshot(sha256: string, grantId: string): Promise<Uint8Array | null>
  refreshReviewComments(input: {
    signal: AbortSignal
    store: string[]
    temporaryDirectory: string
  }): Promise<boolean>
  refuseCredential(): Promise<unknown>
  requestUpdate(memoryId: string): Promise<unknown>
  /** Returns how many feedback requests will be tried again, which is 0 once none are left. */
  retryReviewFeedback(prototypeId: string): Promise<number>
  reviewFeedback(): Promise<{ prototypeId: string }[]>
  reviewThreads(prototypeId: string): Promise<{
    scoredBuildNumber: number
    until?: string
    threads: { id: number; reactions?: Record<string, Record<string, number>> }[]
  } | null>
  runCommand(
    arguments_: string[],
    options: { githubToken?: string; signal: AbortSignal; timeoutMs?: number },
  ): Promise<unknown>
  start(
    usedLearningId: string,
    trigger: "USAGE" | "REVIEWER_VERIFICATION" | "REVIEW_FEEDBACK",
  ): Promise<{ id: string; operationId: string; state: string }>
  verifications(): Promise<{ prototypeId: string; verifiedAt: Date }[]>
  withinBudget(): Promise<boolean>
  withLock<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T>
}): Promise<"done" | "deferred" | "paused"> {
  // Turning evaluations off means nothing more is scored, so the request is dropped.
  if (!(await dependencies.isEnabled())) {
    await dependencies.deleteRequest()
    return "done"
  }
  if (!(await dependencies.withinBudget())) return "paused"
  const store = await dependencies.prepare()
  const verifications = await dependencies.verifications()
  const feedback = await dependencies.reviewFeedback()
  const { reports } = usageSchema.parse(
    await dependencies.withLock((signal) =>
      dependencies.runCommand(["usage", "--commit", dependencies.commitSha, ...store], {
        signal,
      }),
    ),
  )
  const temporary = await mkdtemp(resolve(tmpdir(), "replica-learning-score-"))
  try {
    let diffFile: string | null | undefined
    // Prototypes whose comments couldn't be copied and will be tried again later.
    const retrying = new Set<string>()
    const attempts = reports.flatMap((report) => {
      const verified = verifications.findLast(
        (verification) =>
          report.prototypeId === undefined || verification.prototypeId === report.prototypeId,
      )
      // Review threads belong to one prototype, so a report must name it.
      const reviewed = feedback.some((item) => item.prototypeId === report.prototypeId)
        ? report.prototypeId
        : undefined
      return report.used.flatMap((used) => [
        { used, trigger: "USAGE" as const, verified: undefined, reviewed: undefined },
        ...(verified
          ? [{ used, trigger: "REVIEWER_VERIFICATION" as const, verified, reviewed }]
          : []),
        ...(reviewed ? [{ used, trigger: "REVIEW_FEEDBACK" as const, verified, reviewed }] : []),
      ])
    })
    for (const [index, { used, trigger, verified, reviewed }] of attempts.entries()) {
      const outcome = await dependencies.withLock(async (signal) => {
        // Checked under the lock before each paid call, so turning evaluations off or
        // removing the repository stops scoring, and two jobs or an update check can't
        // both spend the last of the budget.
        if (await dependencies.hasPendingUserRun()) return "deferred"
        if (!(await dependencies.isEnabled())) return "disabled"
        if (!(await dependencies.withinBudget())) return "paused"
        // A finished attempt is never scored again, so it stops before copying comments.
        const earlier = await dependencies.findRun(used.id, trigger)
        if (earlier && earlier.state !== "RUNNING") return "skipped"
        // A reviewer can withdraw source consent while earlier uses are being scored.
        const verifiedAt = verified
          ? (await dependencies.verifications()).find((v) => v.prototypeId === verified.prototypeId)
              ?.verifiedAt
          : undefined
        if (trigger === "REVIEWER_VERIFICATION" && !verifiedAt) return "skipped"
        // Copied again for each score, so it reads the newest text and never a comment
        // someone just deleted. Checked before the run starts, so a learning is never scored
        // for feedback it can't show.
        let reviewFile: string | undefined
        if (reviewed) {
          if (retrying.has(reviewed)) return "skipped"
          if ((await dependencies.reviewFeedback()).some((item) => item.prototypeId === reviewed)) {
            const refreshed = await dependencies.refreshReviewComments({
              signal,
              store,
              temporaryDirectory: temporary,
            })
            if (refreshed) {
              const threads = await dependencies.reviewThreads(reviewed)
              if (threads?.threads.length) {
                reviewFile = resolve(temporary, `review-threads-${index}.json`)
                await writeFile(reviewFile, JSON.stringify(threads), { mode: 0o600 })
              }
            } else if (await dependencies.retryReviewFeedback(reviewed)) {
              retrying.add(reviewed)
              return "skipped"
            }
          }
        }
        if (trigger === "REVIEW_FEEDBACK" && !reviewFile) return "skipped"
        const run = await dependencies.start(used.id, trigger)
        if (run.state !== "RUNNING") return "skipped"

        // A repository evaluation grant does not authorize sending session code. The
        // package rechecks this same consent at send time, even if it changes here.
        const canSendDiff = allowsSessionEvaluation(
          await dependencies.runCommand(["grants", "list", ...store], { signal }),
        )
        if (canSendDiff && diffFile === undefined) {
          const diff = await dependencies.readDiff()
          diffFile = diff === null ? null : resolve(temporary, "commit.diff")
          if (diffFile) await writeFile(diffFile, diff!, { mode: 0o600 })
        }
        // A hosted store keeps no screenshot bytes, so Hub hands over the ones whose
        // consent still holds as files named by their digest.
        const screenshots = resolve(temporary, `screenshots-${index}`)
        let hasScreenshots = false
        for (const shot of [used.before, used.after]) {
          if (!shot?.consentGrantId) continue
          // Hub stores the digest without its "sha256:" label.
          const digest = shot.sha256.slice(7)
          const bytes = await dependencies.readScreenshot(digest, shot.consentGrantId)
          if (!bytes) continue
          await mkdir(screenshots, { recursive: true, mode: 0o700 })
          await writeFile(resolve(screenshots, `${digest}.png`), bytes, { mode: 0o600 })
          hasScreenshots = true
        }
        try {
          // Installation tokens expire within an hour, so each score asks for a fresh one.
          const credential = await dependencies.credential()
          if (!credential) return "paused"
          const scored = scoredSchema.parse(
            await dependencies.runCommand(
              [
                "score",
                used.id,
                "--operation-id",
                run.operationId,
                ...(canSendDiff && diffFile ? ["--diff-file", diffFile] : []),
                ...(hasScreenshots ? ["--screenshots", screenshots] : []),
                // The package wants microsecond timestamps.
                ...(verifiedAt ? ["--reviewer-verified-at", verifiedAt.toISOString()] : []),
                ...(reviewFile ? ["--review-threads", reviewFile] : []),
                ...store,
              ],
              { ...credential, signal, timeoutMs: 10 * 60 * 1000 },
            ),
          )
          // The score must be for the learning that was used, so a wrong ID can't send
          // another learning's text to Copilot. Failing leaves the run to be retried.
          if (scored.score.memoryId !== used.memoryId)
            throw new Error("The score names a different learning than the one used.")
          // Flagged before the run closes, since a closed run is never scored again.
          await dependencies.requestUpdate(used.memoryId)
          await dependencies.finish(run.id, {
            state: "SUCCEEDED",
            scoreId: scored.score.id,
            aiCredits: formatAiCredits(scored.usage.nanoAiu),
            copilotRequests: scored.usage.requests,
            finishedAt: dependencies.now(),
          })
          return "scored"
        } catch (error) {
          // An interrupted score stays running, so the next pass retries it with the same
          // operation ID and the store doesn't charge twice for a score it already saved.
          if (!(error instanceof LearningCommandError) || error.code === "cancelled") throw error
          // Copilot being down or refusing the credential says nothing about the learning,
          // so the score stays running and the rest of the commit waits for Copilot.
          const spent = spentSchema.safeParse(error.result)
          const paid =
            spent.success && (spent.data.usage.requests > 0 || spent.data.usage.nanoAiu > 0)
          const refused = refusedCodes.includes(error.code)
          if (refused) await dependencies.refuseCredential()
          if (!paid && (refused || error.code === "unavailable")) return "paused"
          await dependencies.finish(run.id, {
            state: "FAILED",
            failureCode: error.code.slice(0, 60),
            aiCredits: spent.success ? formatAiCredits(spent.data.usage.nanoAiu) : "0",
            copilotRequests: spent.success ? spent.data.usage.requests : 0,
            finishedAt: dependencies.now(),
          })
          return "scored"
        }
      })
      if (outcome === "deferred" || outcome === "paused") return outcome
      if (outcome === "disabled") break
    }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
  await dependencies.deleteRequest()
  return "done"
}
