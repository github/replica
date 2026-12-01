import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { findLearningStore } from "../find-learning-store/index.ts"
import { learningStoreArguments } from "../learning-store-arguments/index.ts"

const memorySchema = z
  .object({
    withheld: z.boolean(),
    reviewBefore: z.iso.datetime().nullable(),
    record: z
      .object({
        id: z.string().min(1),
        digest: z
          .string()
          .regex(/^sha256:[0-9a-f]{64}$/)
          .optional(),
        state: z.string(),
        title: z.string().optional(),
        content: z.string().optional(),
      })
      .loose(),
    status: z.object({ recallEligible: z.boolean(), problems: z.array(z.string()) }).loose(),
  })
  .loose()

/**
 * Reads the learnings a repository could share: accepted, intact and given to its own
 * agents. Only the explicitly shared version may leave its source repository.
 */
export async function readShareableLearnings(input: {
  applicationRoot?: string
  cliPath: string
  learningDatabaseUrl?: string
  learningIds: string[]
  nodePath: string
  repositoryId: string
  repositoryScope: string
  root: string
  staticDirectories: string[]
  signal?: AbortSignal
  timeoutMs?: number
}) {
  if (!input.learningIds.length) return []
  const directory = await findLearningStore(input)
  if (!directory) {
    return []
  }
  const raw = await runLearningCommand(
    [
      "memories",
      "--purpose",
      "publication",
      "--state",
      "accepted",
      ...learningStoreArguments({
        directory,
        repositoryId: input.repositoryId,
        repositoryScope: input.repositoryScope,
      }),
    ],
    {
      cliPath: input.cliPath,
      nodePath: input.nodePath,
      signal: input.signal,
      ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}),
      ...(input.learningDatabaseUrl ? { learningDatabaseUrl: input.learningDatabaseUrl } : {}),
    },
  )
  const wanted = new Set(input.learningIds)
  return z
    .array(memorySchema)
    .parse(raw)
    .filter(
      (item) =>
        wanted.has(item.record.id) &&
        item.record.state === "accepted" &&
        item.record.content !== undefined &&
        item.record.digest !== undefined &&
        !item.withheld &&
        item.status.recallEligible &&
        item.status.problems.length === 0,
    )
    .map(({ record, reviewBefore }) => ({
      id: record.id,
      digest: record.digest,
      title: record.title ?? null,
      content: record.content ?? null,
      reviewBefore,
    }))
}
