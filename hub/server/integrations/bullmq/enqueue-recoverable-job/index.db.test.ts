import pino from "pino"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { z } from "zod"

import { openQueue } from "../../../../test/jobs/open-queue"
import { getDatabaseUrl } from "../../../../test/database/get-database-url"
import { createJobProcessor } from "../create-job-processor"
import { createJobWorker } from "../create-job-worker"
import { enqueueJob } from "../enqueue-job"
import { enqueueRecoverableJob } from "."

describe("enqueueRecoverableJob()", () => {
  it.each(["failed", "completed"] as const)(
    "converges independent producers on one retained %s job with a fresh attempt budget",
    async (state) => {
      const firstProducer = openQueue("scheduled")
      const secondProducer = openQueue("scheduled")
      const definition = {
        name: "concurrent-recovery",
        schema: z.object({ value: z.number() }),
        options: { attempts: 1 },
      }
      const original = await enqueueJob(
        firstProducer,
        definition,
        { value: 1 },
        { jobId: "retained-recovery" },
      )
      const worker = createJobWorker({
        name: "scheduled",
        databaseUrl: getDatabaseUrl(),
        logger: pino({ level: "silent" }),
        processors: [
          createJobProcessor(definition, () => {
            if (state === "failed") return Promise.reject(new Error("Synthetic failed attempt"))
            return Promise.resolve("finished")
          }),
        ],
      })
      let running = Promise.resolve()
      onTestFinished(async () => {
        await worker.close()
        await running
      })
      await worker.waitUntilReady()
      running = worker.run()
      await vi.waitFor(async () => expect(await original.getState()).toBe(state), {
        timeout: 5_000,
      })
      await worker.close()
      await running
      const retained = await firstProducer.getJob(original.id!)
      expect(retained?.attemptsMade).toBe(1)
      expect(retained?.attemptsStarted).toBe(1)

      let reads = 0
      let release!: () => void
      const bothRead = new Promise<void>((resolve) => {
        release = resolve
      })
      for (const queue of [firstProducer, secondProducer]) {
        const getJob = queue.getJob.bind(queue)
        vi.spyOn(queue, "getJob").mockImplementation(async (id) => {
          const job = await getJob(id)
          if (job && reads < 2) {
            const getState = job.getState.bind(job)
            vi.spyOn(job, "getState").mockImplementationOnce(async () => {
              const observed = await getState()
              reads += 1
              if (reads === 2) release()
              await bothRead
              return observed
            })
          }
          return job
        })
      }

      await Promise.all([
        enqueueRecoverableJob(firstProducer, definition, { value: 2 }, original.id!),
        enqueueRecoverableJob(secondProducer, definition, { value: 3 }, original.id!),
      ])

      const recovered = await firstProducer.getJob(original.id!)
      expect(await recovered?.getState()).toBe("waiting")
      expect(recovered).toMatchObject({
        data: { value: 1 },
        timestamp: original.timestamp,
        attemptsMade: 0,
        attemptsStarted: 0,
      })
      expect(await firstProducer.getJobCountByTypes("waiting", "prioritized", "active")).toBe(1)
    },
    15_000,
  )

  it("upgrades a retained waiting job from default to automatic priority", async () => {
    const queue = openQueue("scheduled")
    const definition = {
      name: "recover-priority",
      schema: z.object({ value: z.number() }),
    }
    const existing = await enqueueJob(
      queue,
      definition,
      { value: 1 },
      { jobId: "legacy-automatic" },
    )

    await expect(
      enqueueRecoverableJob(queue, definition, { value: 1 }, "legacy-automatic", { priority: 10 }),
    ).resolves.toMatchObject({ id: existing.id })

    const updated = await queue.getJob("legacy-automatic")
    expect(updated?.priority).toBe(10)
    expect(await updated?.getState()).toBe("prioritized")
  })
})
