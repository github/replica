import { constants } from "node:fs"
import { open } from "node:fs/promises"
import { resolve } from "node:path"
import { z } from "zod"

import type { LearningActivityDay } from "../types.ts"

const count = z.number().int().nonnegative()
const runSchema = z
  .object({
    startedAt: z.iso.datetime({ offset: true }),
    state: z.enum(["succeeded", "failed"]),
    commentsConsidered: count,
    commentsLabeled: count,
    suggestions: count,
  })
  .strict()

/** Summarizes Solo analysis records for the local Learnings activity grid. */
export async function listLocalLearningActivity(
  directory: string,
  from: Date,
  through: Date,
): Promise<LearningActivityDay[]> {
  const path = resolve(directory, "activity.jsonl")
  let text: string
  let file: Awaited<ReturnType<typeof open>> | undefined
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const info = await file.stat()
    if (!info.isFile() || info.nlink !== 1) return []
    text = await file.readFile("utf8")
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT" || code === "ELOOP" || code === "EMLINK") return []
    throw error
  } finally {
    await file?.close()
  }

  const days = new Map<string, LearningActivityDay>()
  const lastDate = through.toISOString().slice(0, 10)
  for (const line of text.split("\n")) {
    const run = parseRun(line)
    if (!run) continue
    const startedAt = new Date(run.startedAt).toISOString()
    if (new Date(startedAt) < from) continue
    const date = startedAt.slice(0, 10)
    if (date > lastDate) continue
    const day = days.get(date)
    const latest = !day || startedAt >= day.startedAt
    days.set(date, {
      date,
      runState: latest ? run.state : day.runState,
      startedAt: latest ? startedAt : day.startedAt,
      startedBy: { type: "agent" },
      commentsAnalyzed: (day?.commentsAnalyzed ?? 0) + run.commentsConsidered,
      commentsTagged: (day?.commentsTagged ?? 0) + run.commentsLabeled,
      suggestions: (day?.suggestions ?? 0) + run.suggestions,
    })
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
}

function parseRun(line: string) {
  try {
    const run = runSchema.safeParse(JSON.parse(line))
    return run.success ? run.data : null
  } catch {
    return null
  }
}
