import { writeFile } from "node:fs/promises"
import { resolve } from "node:path"

import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { GRANT_LIST_SCHEMA, IMPORT_SCHEMA } from "./constants.ts"

/**
 * Copies a repository's newest review comments into its learning store, so a score after
 * review feedback reads what people just said. It only uses review comment consent a
 * person already gave, and never adds any. When there's no such consent or the copy
 * fails, it says why instead of throwing, so the caller can log it and try again later.
 * Only cancellation is thrown, so a stopping worker stops.
 */
export async function refreshReviewComments(dependencies: {
  capture(): Promise<{ collection: unknown }>
  consent(): Promise<{
    turnedOff: boolean
    hubAdministrator: string | null
    repositoryGrantId: string | null
  }>
  runCommand(arguments_: string[], options: { signal: AbortSignal }): Promise<unknown>
  signal: AbortSignal
  store: string[]
  temporaryDirectory: string
}): Promise<{ refreshed: true } | { refreshed: false; reason: string; problems?: string[] }> {
  try {
    const consent = await dependencies.consent()
    if (consent.turnedOff || (!consent.hubAdministrator && !consent.repositoryGrantId))
      return { refreshed: false, reason: "no_consent" }
    const grantIds = GRANT_LIST_SCHEMA.parse(
      await dependencies.runCommand(["grants", "list", ...dependencies.store], {
        signal: dependencies.signal,
      }),
    )
      .filter(
        ({ grant, activePurposes, expired }) =>
          grant.sources.length === 1 &&
          grant.sources[0] === "hub_review_comments" &&
          grant.grantedBy.kind === "human" &&
          (consent.hubAdministrator || grant.id === consent.repositoryGrantId) &&
          !expired &&
          activePurposes.includes("review"),
      )
      .map(({ grant }) => grant.id)
    if (!grantIds.length) return { refreshed: false, reason: "no_grant" }
    const { collection } = await dependencies.capture()
    const collectionPath = resolve(dependencies.temporaryDirectory, "review-collection.json")
    await writeFile(collectionPath, JSON.stringify(collection), { mode: 0o600 })
    const imported = IMPORT_SCHEMA.parse(
      await dependencies.runCommand(
        [
          "import",
          "hub-comments",
          collectionPath,
          ...grantIds.flatMap((grantId) => ["--grant", grantId]),
          "--actor",
          "system:replica-hub",
          "--redact-deleted",
          ...dependencies.store,
        ],
        { signal: dependencies.signal },
      ),
    )
    if (!imported.complete)
      return { refreshed: false, reason: "incomplete", problems: imported.problems ?? [] }
    return { refreshed: true }
  } catch (error) {
    if (
      dependencies.signal.aborted ||
      (error instanceof LearningCommandError && error.code === "cancelled")
    )
      throw error
    // Only the kind of failure is kept, since a message may quote stored text.
    if (error instanceof LearningCommandError) return { refreshed: false, reason: error.code }
    return { refreshed: false, reason: error instanceof Error ? error.name : "UnknownError" }
  }
}
