import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { REPOSITORY, weekOneLabels, weekOneLog } from "../conformance/fixtures.mjs"
import { createRecurrenceConsolidator } from "../src/consolidators/recurrence.mjs"
import { createInMemoryProvider } from "../src/providers/in-memory.mjs"
import { createScreenshotStore, screenshotDigest } from "../src/screenshots.mjs"
import { createLearningStore } from "../src/store.mjs"

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const SCOPE = { repository: "github.com/repositories/123456" }

describe("screenshot store", () => {
  it("reads bytes stored by putSync under their digest", async (t) => {
    const directory = await mkdtemp(path.join(process.cwd(), ".screenshot-put-sync-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const store = createScreenshotStore(directory)

    const digest = store.putSync(PNG, SCOPE)

    assert.equal(digest, screenshotDigest(PNG))
    assert.deepEqual(await store.read(digest), PNG)
  })

  it("refuses damaged bytes on read and replaces them when the image is stored again", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const store = createScreenshotStore(directory)

    const digest = await store.put(PNG, SCOPE)
    assert.deepEqual(await store.read(digest), PNG)
    const file = (await readdir(directory)).find((name) => name.endsWith(".png"))
    await writeFile(path.join(directory, file), Buffer.concat([PNG, Buffer.from([4])]))

    await assert.rejects(store.read(digest), { code: "storage_corrupt" })
    assert.equal(await store.put(PNG, SCOPE), digest)
    assert.deepEqual(await store.read(digest), PNG)
    await store.remove(digest, [SCOPE])
    assert.equal(await store.read(digest), null)
  })

  it("keeps an image another repository in the same directory still uses", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const store = createScreenshotStore(directory)
    const other = { repository: "github.com/repositories/654321" }
    const digest = await store.put(PNG, SCOPE)
    await store.put(PNG, other)

    await store.remove(digest, [SCOPE])
    assert.deepEqual(await store.read(digest), PNG)
    await store.remove(digest, [other])
    assert.equal(await store.read(digest), null)
    assert.deepEqual(await readdir(directory), [])
  })

  it("does not keep screenshots when consent ends before the report is saved", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    const provider = createInMemoryProvider()
    const shots = createScreenshotStore(directory)
    const store = await createLearningStore({ provider, screenshots: shots })
    t.after(async () => {
      await store.close()
      await rm(directory, { recursive: true, force: true })
    })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const reviewGrant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Allow screenshot evaluation.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [reviewGrant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    const capture = {
      route: "/checkout",
      viewport: { width: 1280, height: 800 },
      theme: "light",
      capturedAt: "2026-10-09T12:00:00.000000Z",
    }
    const report = {
      guidanceIds: [recalled.guidanceId],
      consentGrantId: screenshotGrant.id,
      used: [{ deliveryId: recalled.memories[0].deliveryId, before: { ...capture, bytes: PNG } }],
    }
    await store.reportUsage(agent, { ...report, reportId: "existing", commitSha: "a".repeat(40) })
    const streams = ["usageReports", "usedLearnings", "screenshots"]
    const existing = {}
    for (const stream of streams) {
      existing[stream] = (await provider.readRecords(stream, { scope })).map(({ id }) => id)
      assert.equal(existing[stream].length, 1)
    }
    const newImage = Buffer.concat([PNG, Buffer.from([4])])
    const appendBatch = provider.appendBatch.bind(provider)
    let withdrawn = false
    provider.appendBatch = async (batch, options) => {
      if (!withdrawn && batch.screenshots?.length) {
        await store.withdrawGrant(designer, screenshotGrant.id, { purposes: ["evaluation"] })
        withdrawn = true
      }
      return appendBatch(batch, options)
    }

    await assert.rejects(
      store.reportUsage(agent, {
        ...report,
        reportId: "withdrawal-race",
        commitSha: "b".repeat(40),
        used: [
          {
            ...report.used[0],
            after: { ...capture, bytes: newImage },
          },
        ],
      }),
      { code: "unsupported" },
    )

    assert.equal(withdrawn, true)
    assert.equal((await provider.readRecords("withdrawals", { scope })).length, 1)
    for (const stream of streams)
      assert.deepEqual(
        (await provider.readRecords(stream, { scope })).map(({ id }) => id),
        existing[stream],
      )
    assert.deepEqual(
      {
        existingImage: await shots.read(screenshotDigest(PNG)),
        newImage: await shots.read(screenshotDigest(newImage)),
      },
      { existingImage: PNG, newImage: null },
    )
  })

  it("stores a screenshot report once when another grant changes during the write", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    const provider = createInMemoryProvider()
    const shots = createScreenshotStore(directory)
    const store = await createLearningStore({ provider, screenshots: shots })
    t.after(async () => {
      await store.close()
      await rm(directory, { recursive: true, force: true })
    })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const reviewGrant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Allow screenshot evaluation.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [reviewGrant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    const report = {
      reportId: "grant-race",
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      consentGrantId: screenshotGrant.id,
      used: [
        {
          deliveryId: recalled.memories[0].deliveryId,
          after: {
            route: "/checkout",
            viewport: { width: 1280, height: 800 },
            theme: "light",
            capturedAt: "2026-10-09T12:00:00.000000Z",
            bytes: PNG,
          },
        },
      ],
    }
    const appendBatch = provider.appendBatch.bind(provider)
    let fenceChanged = false
    provider.appendBatch = async (batch, options) => {
      if (!fenceChanged && batch.screenshots?.length) {
        fenceChanged = true
        await store.addGrant(designer, {
          purposes: ["evaluation"],
          sources: ["agent_screenshots"],
          basis: "Another agreement.",
        })
        assert.notEqual(await provider.decisionFence(scope), options.expectedObservationFence.token)
      }
      return appendBatch(batch, options)
    }

    const first = await store.reportUsage(agent, report)
    const again = await store.reportUsage(agent, report)

    assert.equal(fenceChanged, true)
    assert.deepEqual([first.stored, again.stored], [true, false])
    for (const stream of ["usageReports", "usedLearnings", "screenshots"])
      assert.equal((await provider.readRecords(stream, { scope })).length, 1)
    assert.deepEqual(await shots.read(screenshotDigest(PNG)), PNG)
  })

  it("refuses different content when a report ID is taken during a consent race", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    const provider = createInMemoryProvider()
    const shots = createScreenshotStore(directory)
    const store = await createLearningStore({ provider, screenshots: shots })
    t.after(async () => {
      await store.close()
      await rm(directory, { recursive: true, force: true })
    })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const reviewGrant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Allow screenshot evaluation.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [reviewGrant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    const capture = {
      route: "/checkout",
      viewport: { width: 1280, height: 800 },
      theme: "light",
      capturedAt: "2026-10-09T12:00:00.000000Z",
    }
    const report = {
      reportId: "contested",
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      consentGrantId: screenshotGrant.id,
      used: [{ deliveryId: recalled.memories[0].deliveryId, after: { ...capture, bytes: PNG } }],
    }
    // Screenshot reports in one repository take turns, so the competing report has none.
    const winner = {
      reportId: report.reportId,
      guidanceIds: report.guidanceIds,
      commitSha: "b".repeat(40),
      used: [{ deliveryId: report.used[0].deliveryId }],
    }
    const appendBatch = provider.appendBatch.bind(provider)
    let winnerStored = false
    provider.appendBatch = async (batch, options) => {
      if (!winnerStored && batch.screenshots?.length) {
        winnerStored = true
        await store.addGrant(designer, {
          purposes: ["evaluation"],
          sources: ["agent_screenshots"],
          basis: "Another agreement.",
        })
        assert.notEqual(await provider.decisionFence(scope), options.expectedObservationFence.token)
        assert.equal((await store.reportUsage(agent, winner)).stored, true)
      }
      return appendBatch(batch, options)
    }

    await assert.rejects(store.reportUsage(agent, report), { code: "conflict" })

    assert.equal(winnerStored, true)
    const reports = await provider.readRecords("usageReports", { scope })
    assert.equal(reports.length, 1)
    assert.equal(reports[0].commitSha, winner.commitSha)
    assert.equal((await provider.readRecords("usedLearnings", { scope })).length, 1)
    assert.deepEqual(await provider.readRecords("screenshots", { scope }), [])
    assert.equal(await shots.read(screenshotDigest(PNG)), null)
  })

  it("refuses screenshots when the provider cannot guard the image write", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    const provider = createInMemoryProvider()
    const shots = createScreenshotStore(directory)
    const store = await createLearningStore({
      provider,
      screenshots: shots,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    t.after(async () => {
      await store.close()
      await rm(directory, { recursive: true, force: true })
    })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const reviewGrant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Allow screenshot evaluation.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [reviewGrant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    delete provider.atomicObservationCommit

    await assert.rejects(
      store.reportUsage(agent, {
        reportId: "fail-closed",
        guidanceIds: [recalled.guidanceId],
        commitSha: "a".repeat(40),
        consentGrantId: screenshotGrant.id,
        used: [
          {
            deliveryId: recalled.memories[0].deliveryId,
            after: {
              route: "/checkout",
              viewport: { width: 1280, height: 800 },
              theme: "light",
              capturedAt: "2026-10-09T12:00:00.000000Z",
              bytes: PNG,
            },
          },
        ],
      }),
      { code: "unsupported" },
    )

    for (const stream of ["usageReports", "usedLearnings", "screenshots"])
      assert.deepEqual(await provider.readRecords(stream, { scope }), [])
    assert.equal(await shots.read(screenshotDigest(PNG)), null)
  })

  it("refuses screenshots when consent expires before the report is saved", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    const provider = createInMemoryProvider()
    const shots = createScreenshotStore(directory)
    let now = Date.parse("2026-10-09T12:00:00Z")
    const store = await createLearningStore({ provider, screenshots: shots, clock: () => now })
    t.after(async () => {
      await store.close()
      await rm(directory, { recursive: true, force: true })
    })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const reviewGrant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const expiresAt = "2026-10-10T00:00:00.000000Z"
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Allow screenshot evaluation.",
      expiresAt,
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [reviewGrant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    const appendBatch = provider.appendBatch.bind(provider)
    let commitAttempted = false
    provider.appendBatch = async (batch, options) => {
      if (batch.screenshots?.length) {
        commitAttempted = true
        now = Date.parse(expiresAt)
      }
      return appendBatch(batch, options)
    }

    await assert.rejects(
      store.reportUsage(agent, {
        reportId: "fail-closed",
        guidanceIds: [recalled.guidanceId],
        commitSha: "a".repeat(40),
        consentGrantId: screenshotGrant.id,
        used: [
          {
            deliveryId: recalled.memories[0].deliveryId,
            after: {
              route: "/checkout",
              viewport: { width: 1280, height: 800 },
              theme: "light",
              capturedAt: "2026-10-09T12:00:00.000000Z",
              bytes: PNG,
            },
          },
        ],
      }),
      { code: "unavailable" },
    )

    assert.equal(commitAttempted, true)
    for (const stream of ["usageReports", "usedLearnings", "screenshots"])
      assert.deepEqual(await provider.readRecords(stream, { scope }), [])
    assert.equal(await shots.read(screenshotDigest(PNG)), null)
  })

  it("removes an image a renamed repository saved under its old name when it is deleted", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const oldName = { repository: "acme/old-checkout-prototypes" }
    const digest = await shots.put(PNG, oldName)
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      legacyScopes: [oldName],
      screenshots: shots,
    })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const grant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    await store.reportUsage(agent, {
      reportId: "change-1",
      consentGrantId: screenshotGrant.id,
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      used: [
        {
          deliveryId: recalled.memories[0].deliveryId,
          after: {
            route: "/checkout",
            viewport: { width: 1280, height: 800 },
            theme: "light",
            capturedAt: "2026-10-09T12:00:00.000000Z",
            bytes: PNG,
          },
        },
      ],
    })

    await store.deleteRepository(designer)

    assert.equal(await shots.read(digest), null)
    assert.deepEqual(await readdir(directory), [])
  })

  it("removes unrecorded images for current and old names without removing another repository's image", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const oldName = { repository: "acme/old-checkout-prototypes" }
    const other = { repository: "github.com/repositories/654321" }
    const scope = { repository: REPOSITORY }
    const orphan = await shots.put(PNG, scope)
    const shared = await shots.put(Buffer.concat([PNG, Buffer.from([4])]), oldName)
    await shots.put(Buffer.concat([PNG, Buffer.from([4])]), other)
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      legacyScopes: [oldName],
      screenshots: shots,
    })
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }

    await store.deleteRepository(designer)

    assert.deepEqual(await shots.read(shared), Buffer.concat([PNG, Buffer.from([4])]))
    await shots.remove(shared, [other])
    assert.deepEqual(
      { orphan: await shots.read(orphan), files: await readdir(directory) },
      { orphan: null, files: [] },
    )
  })

  it("finishes interrupted deletion and restores an image another repository still uses", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const scope = { repository: REPOSITORY }
    const other = { repository: "acme/other-prototypes" }
    const shared = await shots.put(PNG, scope)
    const orphan = await shots.put(Buffer.concat([PNG, Buffer.from([4])]), scope)
    const sharedHex = shared.slice("sha256:".length)
    const ownMarker = (await readdir(directory)).find(
      (name) => name.startsWith(`${sharedHex}.`) && name.endsWith(".owner"),
    )
    const owner = ownMarker.slice(sharedHex.length + 1, -".owner".length)
    await shots.put(PNG, other)
    for (const digest of [shared, orphan]) {
      const hex = digest.slice("sha256:".length)
      await rename(
        path.join(directory, `${hex}.${owner}.owner`),
        path.join(directory, `${hex}.${owner}.deleting`),
      )
      await rename(
        path.join(directory, `${hex}.png`),
        path.join(directory, `.${owner}.${hex}.0123456789abcdef.removing`),
      )
    }
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      screenshots: shots,
    })
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }

    await store.deleteRepository(designer)

    assert.deepEqual(await shots.read(shared), PNG)
    assert.equal(await shots.read(orphan), null)
    assert.deepEqual(
      (await readdir(directory)).filter(
        (name) => name.endsWith(".deleting") || name.endsWith(".removing"),
      ),
      [],
    )
    await shots.remove(shared, [other])
    assert.deepEqual(await readdir(directory), [])
  })

  it("removes interrupted screenshot writes only for the deleted repository", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const scope = { repository: REPOSITORY }
    const other = { repository: "acme/other-prototypes" }
    await shots.put(PNG, scope)
    const ownMarker = (await readdir(directory)).find((name) => name.endsWith(".owner"))
    await shots.put(PNG, other)
    const otherMarker = (await readdir(directory)).find(
      (name) => name.endsWith(".owner") && name !== ownMarker,
    )
    const ownTemporary = `.${ownMarker.split(".")[1]}.0123456789abcdef.tmp`
    const otherTemporary = `.${otherMarker.split(".")[1]}.0123456789abcdef.tmp`
    await writeFile(path.join(directory, ownTemporary), PNG)
    await writeFile(path.join(directory, otherTemporary), PNG)
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      screenshots: shots,
    })
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }

    await store.deleteRepository(designer)

    assert.deepEqual(
      (await readdir(directory)).filter((name) => name.endsWith(".tmp")),
      [otherTemporary],
    )
    assert.deepEqual(await readFile(path.join(directory, otherTemporary)), PNG)
  })

  it("keeps an image still recorded under the old name when deleting the current scope", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const provider = createInMemoryProvider()
    const oldName = { host: "github.com", repository: REPOSITORY }
    const oldDesigner = { scope: oldName, principal: { kind: "human", id: "github:ana-designer" } }
    const oldAgent = { scope: oldName, principal: { kind: "agent", id: "agent:copilot" } }
    const oldStore = await createLearningStore({ provider, screenshots: shots })
    const grant = await oldStore.addGrant(oldDesigner, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await oldStore.addGrant(oldDesigner, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    await oldStore.importHubReviewComments(oldAgent, weekOneLog(), { grantIds: [grant.id] })
    await oldStore.annotate(oldAgent, weekOneLabels().labels)
    const { proposals } = await oldStore.consolidate(oldAgent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await oldStore.acceptMemory(oldDesigner, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await oldStore.recall(oldAgent)
    const input = {
      reportId: "old-report",
      consentGrantId: screenshotGrant.id,
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      used: [
        {
          deliveryId: recalled.memories[0].deliveryId,
          after: {
            route: "/checkout",
            viewport: { width: 1280, height: 800 },
            theme: "light",
            capturedAt: "2026-10-09T12:00:00.000000Z",
            bytes: PNG,
          },
        },
      ],
    }
    await oldStore.reportUsage(oldAgent, input)
    const scope = { host: "github.com", repository: "acme/new-checkout-prototypes" }
    const store = await createLearningStore({
      provider,
      legacyScopes: [oldName],
      screenshots: shots,
    })
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const currentGrant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const currentScreenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    const currentLog = weekOneLog()
    for (const call of currentLog.calls) {
      call.result.target.repository = scope.repository
      if (call.input.target) call.input.target.repository = scope.repository
    }
    await store.importHubReviewComments(agent, currentLog, { grantIds: [currentGrant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const currentProposals = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, currentProposals.proposals[0].id, {
      expectedDigest: currentProposals.proposals[0].reviewDigest,
    })
    const currentRecall = await store.recall(agent)
    await store.reportUsage(agent, {
      ...input,
      reportId: "current-report",
      consentGrantId: currentScreenshotGrant.id,
      guidanceIds: [currentRecall.guidanceId],
      used: [{ ...input.used[0], deliveryId: currentRecall.memories[0].deliveryId }],
    })

    await store.deleteRepository(designer)

    assert.equal(
      (await oldStore.usageForCommit(oldAgent, { commitSha: input.commitSha })).length,
      1,
    )
    await shots.remove(screenshotDigest(PNG), [scope])
    assert.deepEqual(await shots.read(screenshotDigest(PNG)), PNG)
    await oldStore.deleteRepository(oldDesigner)
    assert.equal(await shots.read(screenshotDigest(PNG)), null)
  })

  it("leaves no image for a failed report while preserving another repository's image", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = {
      ...createScreenshotStore(directory),
      // A store that asks for no consent saves images before the report, the path
      // this test covers.
      requiresGrant: false,
    }
    const provider = createInMemoryProvider()
    const appendBatch = provider.appendBatch
    let fail = false
    provider.appendBatch = async (batch, options) => {
      if (fail && batch.usageReports) throw new Error("Report write failed")
      return appendBatch(batch, options)
    }
    const store = await createLearningStore({ provider, screenshots: shots })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const grant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    const other = { repository: "github.com/repositories/654321" }
    const sharedBytes = Buffer.concat([PNG, Buffer.from([4])])
    const shared = await shots.put(sharedBytes, other)
    const screenshot = {
      route: "/checkout",
      viewport: { width: 1280, height: 800 },
      theme: "light",
      capturedAt: "2026-10-09T12:00:00.000000Z",
      bytes: sharedBytes,
    }
    const successful = {
      reportId: "successful",
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      used: [{ deliveryId: recalled.memories[0].deliveryId, after: screenshot }],
    }
    await store.reportUsage(agent, successful)
    fail = true
    const failed = {
      ...successful,
      reportId: "failed",
      used: [
        {
          deliveryId: recalled.memories[0].deliveryId,
          before: screenshot,
          after: { ...screenshot, bytes: PNG },
        },
      ],
    }

    await assert.rejects(store.reportUsage(agent, failed), /Report write failed/)
    assert.equal(await shots.read(screenshotDigest(PNG)), null)
    assert.deepEqual(await shots.read(shared), sharedBytes)
    assert.equal((await provider.readRecords("screenshots", { scope })).length, 1)
    await shots.remove(shared, [other])
    assert.deepEqual(await shots.read(shared), sharedBytes)
    await shots.put(sharedBytes, other)

    await store.deleteRepository(designer)

    assert.deepEqual(await shots.read(shared), sharedBytes)
    await shots.remove(shared, [other])
    assert.deepEqual(
      { orphan: await shots.read(screenshotDigest(PNG)), files: await readdir(directory) },
      { orphan: null, files: [] },
    )
  })

  it("does not call putSync when consent is withdrawn before the provider commit", async () => {
    const provider = createInMemoryProvider()
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const screenshotBytes = new Map()
    let putCalls = 0
    let putSyncCalls = 0
    const shots = {
      requiresGrant: true,
      async put(bytes) {
        putCalls += 1
        const digest = screenshotDigest(bytes)
        screenshotBytes.set(digest, Buffer.from(bytes))
        return digest
      },
      putSync(bytes) {
        putSyncCalls += 1
        const digest = screenshotDigest(bytes)
        screenshotBytes.set(digest, Buffer.from(bytes))
        return digest
      },
      async remove(digest) {
        screenshotBytes.delete(digest)
      },
    }
    let store
    let screenshotGrant
    let withdrewBeforeAppend = false
    const appendBatch = provider.appendBatch
    provider.appendBatch = async (batch, options) => {
      if (batch.usageReports?.length) {
        await store.withdrawGrant(designer, screenshotGrant.id, { purposes: ["evaluation"] })
        withdrewBeforeAppend = true
      }
      return appendBatch(batch, options)
    }
    store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
      screenshots: shots,
    })
    const grant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)

    await assert.rejects(
      store.reportUsage(agent, {
        reportId: "withdrawn-before-commit",
        consentGrantId: screenshotGrant.id,
        guidanceIds: [recalled.guidanceId],
        commitSha: "a".repeat(40),
        used: [
          {
            deliveryId: recalled.memories[0].deliveryId,
            after: {
              route: "/checkout",
              viewport: { width: 1280, height: 800 },
              theme: "light",
              capturedAt: "2026-10-09T12:00:00.000000Z",
              bytes: PNG,
            },
          },
        ],
      }),
    )

    assert.equal(withdrewBeforeAppend, true)
    assert.equal(putCalls, 0)
    assert.equal(putSyncCalls, 0)
    assert.deepEqual(await provider.readRecords("usageReports", { scope }), [])
    assert.deepEqual(await provider.readRecords("screenshots", { scope }), [])
    assert.equal(screenshotBytes.size, 0)
  })

  it("does not call putSync when consent expires before the provider commit", async () => {
    const provider = createInMemoryProvider()
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const screenshotBytes = new Map()
    let putCalls = 0
    let putSyncCalls = 0
    const shots = {
      requiresGrant: true,
      async put(bytes) {
        putCalls += 1
        const digest = screenshotDigest(bytes)
        screenshotBytes.set(digest, Buffer.from(bytes))
        return digest
      },
      putSync(bytes) {
        putSyncCalls += 1
        const digest = screenshotDigest(bytes)
        screenshotBytes.set(digest, Buffer.from(bytes))
        return digest
      },
      async remove(digest) {
        screenshotBytes.delete(digest)
      },
    }
    let now = Date.parse("2026-10-09T12:00:00Z")
    const expiresAt = "2026-10-09T12:01:00.000000Z"
    let reachedAppend = false
    const appendBatch = provider.appendBatch
    provider.appendBatch = async (batch, options) => {
      if (batch.usageReports?.length) {
        now = Date.parse(expiresAt)
        reachedAppend = true
      }
      return appendBatch(batch, options)
    }
    const store = await createLearningStore({
      provider,
      clock: () => now,
      screenshots: shots,
    })
    const grant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
      expiresAt,
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)

    await assert.rejects(
      store.reportUsage(agent, {
        reportId: "expired-before-commit",
        consentGrantId: screenshotGrant.id,
        guidanceIds: [recalled.guidanceId],
        commitSha: "a".repeat(40),
        used: [
          {
            deliveryId: recalled.memories[0].deliveryId,
            after: {
              route: "/checkout",
              viewport: { width: 1280, height: 800 },
              theme: "light",
              capturedAt: "2026-10-09T12:00:00.000000Z",
              bytes: PNG,
            },
          },
        ],
      }),
    )

    assert.equal(reachedAppend, true)
    assert.equal(putCalls, 0)
    assert.equal(putSyncCalls, 0)
    assert.deepEqual(await provider.readRecords("usageReports", { scope }), [])
    assert.deepEqual(await provider.readRecords("screenshots", { scope }), [])
    assert.equal(screenshotBytes.size, 0)
  })

  it("keeps a failed report's image when the report is retried successfully", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const provider = createInMemoryProvider()
    const appendBatch = provider.appendBatch
    let fail = true
    provider.appendBatch = async (batch, options) => {
      if (fail && batch.usageReports) {
        fail = false
        throw new Error("Report write failed")
      }
      return appendBatch(batch, options)
    }
    const store = await createLearningStore({ provider, screenshots: shots })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const grant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    const input = {
      reportId: "retry",
      consentGrantId: screenshotGrant.id,
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      used: [
        {
          deliveryId: recalled.memories[0].deliveryId,
          after: {
            route: "/checkout",
            viewport: { width: 1280, height: 800 },
            theme: "light",
            capturedAt: "2026-10-09T12:00:00.000000Z",
            bytes: PNG,
          },
        },
      ],
    }

    await assert.rejects(store.reportUsage(agent, input), /Report write failed/)
    assert.equal((await store.reportUsage(agent, input)).stored, true)
    assert.deepEqual(await shots.read(screenshotDigest(PNG)), PNG)
    assert.equal((await store.usageForCommit(agent, { commitSha: input.commitSha })).length, 1)
    await store.deleteRepository(designer)
    assert.deepEqual(await readdir(directory), [])
  })

  it("keeps another learning's image when its report races with deletion", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const appendReady = Promise.withResolvers()
    const resumeAppend = Promise.withResolvers()
    const deletionLockAttempted = Promise.withResolvers()
    t.after(() => resumeAppend.resolve())
    let pauseReportAppend = false
    let reportHoldsScreenshotLock = false
    const withScopeLock = shots.withScopeLock.bind(shots)
    const pausedShots = {
      ...shots,
      async withScopeLock(scope, work) {
        if (reportHoldsScreenshotLock) deletionLockAttempted.resolve()
        return withScopeLock(scope, work)
      },
    }
    const provider = createInMemoryProvider()
    const appendBatch = provider.appendBatch
    provider.appendBatch = async (batch, options) => {
      if (pauseReportAppend && batch.usageReports?.length) {
        reportHoldsScreenshotLock = true
        appendReady.resolve()
        await resumeAppend.promise
        try {
          return await appendBatch(batch, options)
        } finally {
          reportHoldsScreenshotLock = false
        }
      }
      return appendBatch(batch, options)
    }
    const store = await createLearningStore({ provider, screenshots: pausedShots })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const grant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    const first = proposals[0]
    const second = await store.proposeMemory(designer, {
      schemaVersion: "replica.memory-proposal/v1",
      kind: "rule",
      content: "Keep field labels visible.",
      evidence: first.evidence,
      rationale: {
        recurrence: "Repeated feedback.",
        expectedBenefit: "Clearer fields.",
        falsification: "Reviewers still report problems.",
      },
      lifecycle: { action: "new" },
      consolidator: { id: "manual", version: "1" },
    })
    for (const proposal of [first, second])
      await store.acceptMemory(designer, proposal.id, { expectedDigest: proposal.reviewDigest })
    const recalled = await store.recall(agent)
    const screenshot = {
      route: "/checkout",
      viewport: { width: 1280, height: 800 },
      theme: "light",
      capturedAt: "2026-10-09T12:00:00.000000Z",
      bytes: PNG,
    }
    await store.reportUsage(agent, {
      reportId: "first",
      consentGrantId: screenshotGrant.id,
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      used: [
        {
          deliveryId: recalled.memories.find((memory) => memory.id === first.id).deliveryId,
          after: screenshot,
        },
      ],
    })
    const secondReport = {
      reportId: "second",
      consentGrantId: screenshotGrant.id,
      guidanceIds: [recalled.guidanceId],
      commitSha: "b".repeat(40),
      used: [
        {
          deliveryId: recalled.memories.find((memory) => memory.id === second.id).deliveryId,
          after: screenshot,
        },
      ],
    }

    pauseReportAppend = true
    const reporting = store.reportUsage(agent, secondReport)
    await Promise.race([
      appendReady.promise,
      reporting.then(() => {
        throw new Error("The report finished before its provider append was paused.")
      }),
    ])
    let deletionFinished = false
    const deleting = store
      .deleteMemory(designer, first.id, { reason: "Remove this learning." })
      .then((result) => {
        deletionFinished = true
        return result
      })
    await deletionLockAttempted.promise
    assert.equal(deletionFinished, false)
    resumeAppend.resolve()
    const [result] = await Promise.all([reporting, deleting])

    assert.equal(result.stored, true)
    const reports = await store.usageForCommit(agent, { commitSha: secondReport.commitSha })
    assert.equal(reports.length, 1)
    assert.equal(reports[0].used[0].memoryId, second.id)
    assert.equal(reports[0].used[0].after.sha256, screenshotDigest(PNG))
    assert.deepEqual(await shots.read(screenshotDigest(PNG)), PNG)
  })

  it("removes a report's image when repository deletion waits for its commit", async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-shots-"))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const shots = createScreenshotStore(directory)
    const appendReady = Promise.withResolvers()
    const resumeAppend = Promise.withResolvers()
    const deletionLockAttempted = Promise.withResolvers()
    t.after(() => resumeAppend.resolve())
    let reportHoldsScreenshotLock = false
    const withScopeLock = shots.withScopeLock.bind(shots)
    const pausedShots = {
      ...shots,
      async withScopeLock(scope, work) {
        if (reportHoldsScreenshotLock) deletionLockAttempted.resolve()
        return withScopeLock(scope, work)
      },
    }
    const provider = createInMemoryProvider()
    const appendBatch = provider.appendBatch
    provider.appendBatch = async (batch, options) => {
      if (batch.usageReports?.length) {
        reportHoldsScreenshotLock = true
        appendReady.resolve()
        await resumeAppend.promise
        try {
          return await appendBatch(batch, options)
        } finally {
          reportHoldsScreenshotLock = false
        }
      }
      return appendBatch(batch, options)
    }
    const store = await createLearningStore({ provider, screenshots: pausedShots })
    const scope = { repository: REPOSITORY }
    const designer = { scope, principal: { kind: "human", id: "github:ana-designer" } }
    const agent = { scope, principal: { kind: "agent", id: "agent:copilot" } }
    const grant = await store.addGrant(designer, {
      purposes: ["review", "instruction"],
      sources: ["hub_review_comments"],
      basis: "Test agreement.",
    })
    const screenshotGrant = await store.addGrant(designer, {
      purposes: ["evaluation"],
      sources: ["agent_screenshots"],
      basis: "Test agreement.",
    })
    await store.importHubReviewComments(agent, weekOneLog(), { grantIds: [grant.id] })
    await store.annotate(agent, weekOneLabels().labels)
    const { proposals } = await store.consolidate(agent, {
      consolidator: createRecurrenceConsolidator(),
      window: { from: "2026-09-29T00:00:00.000000Z", to: "2026-10-05T18:00:00.000000Z" },
    })
    await store.acceptMemory(designer, proposals[0].id, {
      expectedDigest: proposals[0].reviewDigest,
    })
    const recalled = await store.recall(agent)
    const input = {
      reportId: "concurrent",
      consentGrantId: screenshotGrant.id,
      guidanceIds: [recalled.guidanceId],
      commitSha: "a".repeat(40),
      used: [
        {
          deliveryId: recalled.memories[0].deliveryId,
          after: {
            route: "/checkout",
            viewport: { width: 1280, height: 800 },
            theme: "light",
            capturedAt: "2026-10-09T12:00:00.000000Z",
            bytes: PNG,
          },
        },
      ],
    }
    const reporting = store.reportUsage(agent, input)
    await Promise.race([
      appendReady.promise,
      reporting.then(() => {
        throw new Error("The report finished before its provider append was paused.")
      }),
    ])
    let deletionFinished = false
    const deleting = store.deleteRepository(designer).then((result) => {
      deletionFinished = true
      return result
    })
    await deletionLockAttempted.promise
    assert.equal(deletionFinished, false)
    resumeAppend.resolve()
    const [result, deletion] = await Promise.all([reporting, deleting])

    assert.equal(result.stored, true)
    assert.equal(deletion.records.usageReports, 1)
    assert.deepEqual(await provider.readRecords("usageReports", { scope }), [])
    assert.deepEqual(await provider.readRecords("screenshots", { scope }), [])
    assert.equal(await shots.read(screenshotDigest(PNG)), null)
  })
})
