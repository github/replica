import { randomUUID } from "node:crypto"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"

import { listLocalLearningActivity } from "."

describe("listLocalLearningActivity()", () => {
  it("summarizes sparse local runs by UTC day", async () => {
    const directory = join(process.cwd(), "test", `local-learning-activity-${randomUUID()}`)
    await mkdir(directory)
    onTestFinished(() => rm(directory, { recursive: true, force: true }))

    function run(startedAt: string, state: string, counts: number[]) {
      return JSON.stringify({
        startedAt,
        state,
        commentsConsidered: counts[0],
        commentsLabeled: counts[1],
        suggestions: counts[2],
      })
    }

    await writeFile(
      join(directory, "activity.jsonl"),
      [
        run("2025-12-31T23:00:00.000Z", "succeeded", [9, 9, 9]),
        run("2026-03-03T00:00:00+09:00", "failed", [1, 0, 0]),
        run("2026-03-02T09:00:00.000Z", "succeeded", [4, 3, 1]),
        "not json",
        run("2026-03-05T10:00:00.000Z", "succeeded", [2, 2, 0]),
        run("2026-03-06T00:01:00.000Z", "succeeded", [1, 0, 0]),
      ].join("\n"),
    )

    await expect(
      listLocalLearningActivity(directory, new Date("2026-01-01"), new Date("2026-03-05")),
    ).resolves.toEqual([
      {
        date: "2026-03-02",
        runState: "failed",
        startedAt: "2026-03-02T15:00:00.000Z",
        startedBy: { type: "agent" },
        commentsAnalyzed: 5,
        commentsTagged: 3,
        suggestions: 1,
      },
      {
        date: "2026-03-05",
        runState: "succeeded",
        startedAt: "2026-03-05T10:00:00.000Z",
        startedBy: { type: "agent" },
        commentsAnalyzed: 2,
        commentsTagged: 2,
        suggestions: 0,
      },
    ])
  })
})
