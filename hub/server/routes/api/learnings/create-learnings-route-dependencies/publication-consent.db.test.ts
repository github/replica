import { randomUUID } from "node:crypto"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import pino from "pino"
import { expect, it, vi } from "vitest"

import {
  createLearningStore,
  createRecurrenceConsolidator,
  createSqliteMemoryProvider,
} from "../../../../../../packages/learning/index.mjs"
import {
  agent,
  designer,
  REPOSITORY,
  weekOneLabels,
  weekOneLog,
} from "../../../../../../packages/learning/conformance/index.mjs"
import { getDatabaseUrl } from "../../../../../test/database/get-database-url"
import { withLearningExecutionLock } from "../../../../integrations/postgres/with-learning-execution-lock"
import { runLearningCommand } from "../../../../integrations/learning/run-learning-command"
import { prisma } from "../../../../integrations/prisma"
import type { SharedLearning } from "../types"
import { createLearningsRouteDependencies } from "."

it("omits a source whose evidence loses publication consent after the recipient starts loading", async () => {
  const source = await prisma.repository.create({
    data: { defaultBranch: "main", githubRepositoryId: 17n, nameWithOwner: REPOSITORY },
  })
  const receiver = await prisma.repository.create({
    data: { defaultBranch: "main", githubRepositoryId: 18n, nameWithOwner: "octo/receiver" },
  })
  const root = resolve("storage", `publication-test-${randomUUID()}`)
  const directory = resolve(root, "repositories", source.id)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const store = await createLearningStore({ provider: createSqliteMemoryProvider({ directory }) })
  try {
    await writeFile(
      resolve(directory, "config.json"),
      '{"schemaVersion":"replica.learning-config/v1"}',
    )
    const scope = { host: "github.com", repository: "repositories/17" }
    // Hub establishes the legacy-to-GitHub scope mapping on its first store read.
    await runLearningCommand(
      [
        "memories",
        "--dir",
        directory,
        "--repository",
        "github.com/repositories/17",
        "--legacy-repository",
        `github.com/repositories/${source.id}`,
      ],
      { cliPath: resolve("../packages/learning/bin/replica-learning.mjs") },
    )
    const person = designer(scope)
    const principal = { ...agent(scope), sourceRepository: REPOSITORY }
    const grant = await store.addGrant(person, {
      sources: ["hub_review_comments"],
      purposes: ["review", "instruction", "publication"],
      basis: "Fixture consent.",
    })
    await store.importHubReviewComments(principal, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(principal, weekOneLabels().labels)
    const { proposals } = await store.consolidate(principal, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    const proposal = proposals[0]!
    if (!("id" in proposal)) throw new Error("The fixture proposal was not stored.")
    const record = await store.acceptMemory(person, proposal.id, {
      expectedDigest: proposal.reviewDigest,
    })
    await prisma.learningShare.create({
      data: {
        repositoryId: source.id,
        learningId: record.id,
        digest: record.digest,
        sharedAt: new Date(),
      },
    })
    const databaseUrl = getDatabaseUrl()
    const dependencies = await createLearningsRouteDependencies(
      {
        HUB_APPLICATION_ORIGIN: "https://hub.example.test",
        DATABASE_URL: databaseUrl,
        REPLICA_LEARNING_ROOT: root,
      },
      { restore: vi.fn() },
      pino({ level: "silent" }),
    )
    const overview = await dependencies.getOverview({
      repositoryId: receiver.id,
      viewer: "human:mona",
    })
    const candidates = overview.sharedCandidates ?? []
    expect(candidates).toHaveLength(1)
    async function published() {
      let records: SharedLearning[] = []
      await dependencies.withSharedLearnings(receiver.id, candidates, (current) => {
        records = current()
        return Promise.resolve()
      })
      return records
    }
    expect(await published()).toMatchObject([{ content: record.content }])

    await withLearningExecutionLock({
      databaseUrl,
      run: () => store.withdrawGrant(person, grant.id, { purposes: ["publication"] }),
    })
    expect(await published()).toEqual([])
    expect(
      await prisma.learningShare.count({ where: { repositoryId: source.id, withdrawnAt: null } }),
    ).toBe(1)
  } finally {
    await store.close()
    await rm(root, { force: true, recursive: true })
  }
})
