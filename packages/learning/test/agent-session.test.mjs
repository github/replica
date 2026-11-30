import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { designer } from "../conformance/index.mjs"
import { createRecurrenceConsolidator } from "../src/consolidators/recurrence.mjs"
import { labelComments } from "../src/labeling.mjs"
import { createInMemoryProvider } from "../src/providers/in-memory.mjs"
import { createSqliteMemoryProvider } from "../src/providers/sqlite.mjs"
import { migrateRepositoryScope } from "../src/scope-migration.mjs"
import { createLearningStore } from "../src/store.mjs"

const SCOPE = { repository: "acme/checkout-prototypes" }
const COPILOT = { scope: SCOPE, principal: { kind: "agent", id: "agent:copilot" } }
const WINDOW = { from: "2026-10-01T00:00:00.000000Z", to: "2026-10-09T12:00:00.000000Z" }

describe("agent sessions", () => {
  it("reuses a session episode when its scope migrates during an import", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "learning-agent-session-"))
    const provider = createSqliteMemoryProvider({ directory })
    function clock() {
      return Date.parse("2026-10-09T12:00:00Z")
    }
    const firstScope = { host: "github.com", repository: "acme/first-name" }
    const oldScope = { host: "github.com", repository: "acme/old-name" }
    const newScope = { host: "github.com", repository: "repositories/123456" }
    const source = await createLearningStore({ provider, clock })
    const grantInput = {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "Allow review of agent sessions.",
    }

    try {
      const currentGrant = await source.addGrant(designer(firstScope), grantInput)
      const oldGrant = await source.addGrant(designer(oldScope), grantInput)
      const firstMessage = { role: "user", text: "Make the buttons bigger." }
      const original = await source.importAgentSession(
        { ...COPILOT, scope: oldScope },
        { sessionId: "migrating-session", messages: [firstMessage] },
        { grantIds: [oldGrant.id] },
      )
      await migrateRepositoryScope({ provider, oldScope: firstScope, newScope, clock })
      let attempts = 0
      const forwarding = {
        ...provider,
        async appendBatch(batch, options) {
          if (attempts++ === 0)
            await migrateRepositoryScope({ provider, oldScope, newScope, clock })
          return provider.appendBatch(batch, options)
        },
      }
      const importer = await createLearningStore({ provider: forwarding, clock })

      const result = await importer.importAgentSession(
        { ...COPILOT, scope: newScope },
        {
          sessionId: "migrating-session",
          messages: [firstMessage, { role: "agent", text: "The buttons are bigger now." }],
        },
        { grantIds: [currentGrant.id] },
      )

      assert.equal(attempts, 2)
      assert.equal(result.episodeId, original.episodeId)
      assert.equal(result.addedEpisodes, 0)
      assert.equal(result.addedEvents, 1)
      const episodes = await provider.readRecords("episodes", { scope: newScope })
      const events = await provider.readRecords("events", { scope: newScope })
      assert.deepEqual(
        episodes.map(({ id }) => id),
        [original.episodeId],
      )
      assert.deepEqual(
        events.map(({ episodeId, payload }) => [episodeId, payload.text]),
        [
          [original.episodeId, firstMessage.text],
          [original.episodeId, "The buttons are bigger now."],
        ],
      )
    } finally {
      await provider.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it("does not save session text or its audit when consent is withdrawn before the append", async () => {
    const provider = createInMemoryProvider()
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "Allow review of agent sessions.",
    })
    const appendBatch = provider.appendBatch.bind(provider)
    let auditAfterWithdrawal
    provider.appendBatch = async (batch, options) => {
      if (!auditAfterWithdrawal && batch.events?.length) {
        await store.withdrawGrant(designer(), grant.id, { purposes: ["review"] })
        auditAfterWithdrawal = await provider.readRecords("audit", { scope: SCOPE })
      }
      return appendBatch(batch, options)
    }

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        { sessionId: "withdrawal-race", messages: [{ role: "user", text: "Private session." }] },
        { grantIds: [grant.id] },
      ),
      { code: "grant_inactive" },
    )
    assert.ok(auditAfterWithdrawal)
    assert.equal((await provider.readRecords("withdrawals", { scope: SCOPE })).length, 1)
    assert.deepEqual(await provider.readRecords("episodes", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("events", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("audit", { scope: SCOPE }), auditAfterWithdrawal)
  })

  it("does not save session text or its audit when consent expires before the append", async () => {
    const provider = createInMemoryProvider()
    let now = Date.parse("2026-10-09T12:00:00Z")
    const expiresAt = "2026-10-10T00:00:00.000000Z"
    const store = await createLearningStore({ provider, clock: () => now })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "Allow review of agent sessions.",
      expiresAt,
    })
    const audit = await provider.readRecords("audit", { scope: SCOPE })
    const appendBatch = provider.appendBatch.bind(provider)
    let commitAttempted = false
    provider.appendBatch = async (batch, options) => {
      if (batch.events?.length) {
        commitAttempted = true
        now = Date.parse(expiresAt)
      }
      return appendBatch(batch, options)
    }

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        { sessionId: "expiry-race", messages: [{ role: "user", text: "Private session." }] },
        { grantIds: [grant.id] },
      ),
      { code: "grant_inactive" },
    )
    assert.equal(commitAttempted, true)
    assert.deepEqual(await provider.readRecords("episodes", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("events", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("audit", { scope: SCOPE }), audit)
  })

  it("refuses a stale session instead of undoing a correction saved during its import", async () => {
    const provider = createInMemoryProvider()
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "Allow review of agent sessions.",
    })
    const original = { role: "user", text: "Make the button blue." }
    const corrected = { role: "user", text: "Make the button green." }
    await store.importAgentSession(
      COPILOT,
      { sessionId: "correction-race", messages: [original] },
      { grantIds: [grant.id] },
    )
    const appendBatch = provider.appendBatch.bind(provider)
    let corrections = 0
    provider.appendBatch = async (batch, options) => {
      // A newer copy of the session corrects the first message while this one is saving.
      if (corrections === 0 && batch.events?.length) {
        corrections++
        await store.importAgentSession(
          COPILOT,
          { sessionId: "correction-race", messages: [corrected] },
          { grantIds: [grant.id] },
        )
      }
      return appendBatch(batch, options)
    }

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        {
          sessionId: "correction-race",
          messages: [original, { role: "agent", text: "Done." }],
        },
        { grantIds: [grant.id] },
      ),
      { code: "conflict" },
    )
    const events = await provider.readRecords("events", { scope: SCOPE })
    const userMessages = events.filter((event) => event.type === "user_message")
    assert.equal(userMessages.at(-1).payload.text, corrected.text)
  })

  it("refuses session imports when the provider cannot guard the batch", async () => {
    const provider = { ...createInMemoryProvider() }
    delete provider.atomicObservationFence
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "Allow review of agent sessions.",
    })
    const audit = await provider.readRecords("audit", { scope: SCOPE })

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        { sessionId: "unguarded", messages: [{ role: "user", text: "Private session." }] },
        { grantIds: [grant.id] },
      ),
      { code: "provider_incompatible" },
    )
    assert.deepEqual(await provider.readRecords("episodes", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("events", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("audit", { scope: SCOPE }), audit)
  })

  it("refuses session imports when the provider cannot commit behind its fence", async () => {
    const provider = { ...createInMemoryProvider() }
    delete provider.atomicObservationCommit
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "Allow review of agent sessions.",
    })
    const audit = await provider.readRecords("audit", { scope: SCOPE })

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        { sessionId: "uncommittable", messages: [{ role: "user", text: "Private session." }] },
        { grantIds: [grant.id] },
      ),
      { code: "provider_incompatible" },
    )
    assert.deepEqual(await provider.readRecords("episodes", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("events", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("audit", { scope: SCOPE }), audit)
  })

  it("refuses a whole import when a retained message is outside the named grants", async () => {
    const provider = createInMemoryProvider()
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const first = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      evidenceFrom: "2026-10-01T00:00:00.000000Z",
      evidenceUntil: "2026-10-03T00:00:00.000000Z",
      basis: "Allow the first period.",
    })
    const second = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      evidenceFrom: "2026-10-04T00:00:00.000000Z",
      evidenceUntil: "2026-10-06T00:00:00.000000Z",
      basis: "Allow the second period.",
    })
    await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "A grant that this import does not name.",
    })
    const audit = await provider.readRecords("audit", { scope: SCOPE })
    let writes = 0
    const appendBatch = provider.appendBatch.bind(provider)
    provider.appendBatch = async (...args) => {
      writes++
      return appendBatch(...args)
    }
    const messages = [
      { role: "user", text: "Covered.", at: "2026-10-01T00:00:00Z" },
      { role: "agent", text: "Outside.", at: "2026-10-03T00:00:00Z" },
    ]

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        { sessionId: "gap", messages },
        { grantIds: [first.id, second.id] },
      ),
      { code: "purpose_not_granted" },
    )
    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        {
          sessionId: "end",
          messages: [messages[0], { ...messages[1], at: "2026-10-06T00:00:00Z" }],
        },
        { grantIds: [first.id, second.id] },
      ),
      { code: "purpose_not_granted" },
    )
    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        {
          sessionId: "before",
          messages: [messages[0], { ...messages[1], at: "2026-09-30T23:59:59Z" }],
        },
        { grantIds: [first.id, second.id] },
      ),
      { code: "purpose_not_granted" },
    )
    assert.equal(writes, 0)
    assert.deepEqual(await provider.readRecords("episodes", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("events", { scope: SCOPE }), [])
    assert.deepEqual(await provider.readRecords("audit", { scope: SCOPE }), audit)
  })

  it("imports dated messages covered by the union of the named grants", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const first = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      evidenceFrom: "2026-10-01T00:00:00.000000Z",
      evidenceUntil: "2026-10-03T00:00:00.000000Z",
      basis: "Allow the first period.",
    })
    const second = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      evidenceFrom: "2026-10-04T00:00:00.000000Z",
      evidenceUntil: "2026-10-06T00:00:00.000000Z",
      basis: "Allow the second period.",
    })

    const imported = await store.importAgentSession(
      COPILOT,
      {
        sessionId: "covered-periods",
        messages: [
          { role: "user", text: "First start.", at: "2026-10-01T00:00:00Z" },
          { role: "tool", text: "Not retained.", at: "2026-10-03T00:00:00Z" },
          { role: "agent", text: "Second start.", at: "2026-10-04T00:00:00Z" },
          { role: "user", text: "Before the end.", at: "2026-10-05T23:59:59Z" },
        ],
      },
      { grantIds: [first.id, second.id] },
    )
    assert.equal(imported.addedEvents, 3)
    const { events } = await store.queryObservations(designer(), { purpose: "review" })
    assert.deepEqual(
      events.map((event) => event.payload.text),
      ["First start.", "Second start.", "Before the end."],
    )
  })

  it("requires unbounded consent for undated messages but accepts covered dates", async () => {
    const provider = createInMemoryProvider()
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grants = []
    for (const bounds of [
      { evidenceFrom: "2026-10-01T00:00:00.000000Z" },
      { evidenceUntil: "2026-10-10T00:00:00.000000Z" },
    ]) {
      const grant = await store.addGrant(designer(), {
        purposes: ["review"],
        sources: ["agent_session"],
        ...bounds,
        basis: "Only dated chats in this period may be reviewed.",
      })
      grants.push(grant)
      for (const role of ["user", "agent"]) {
        await assert.rejects(
          store.importAgentSession(
            COPILOT,
            { sessionId: `undated-${role}`, messages: [{ role, text: "Keep labels visible." }] },
            { grantIds: [grant.id] },
          ),
        )
      }
    }
    assert.deepEqual(await provider.readRecords("events", { scope: SCOPE }), [])
    const imported = await store.importAgentSession(
      COPILOT,
      {
        sessionId: "dated",
        messages: [{ role: "user", text: "Keep labels visible.", at: "2026-10-05T12:00:00Z" }],
      },
      { grantIds: [grants[0].id] },
    )
    assert.equal(imported.addedEvents, 1)
    assert.equal(
      (await store.queryObservations(designer(), { purpose: "review" })).events.length,
      1,
    )
  })

  it("keeps the first event time when an undated message is corrected later", async () => {
    let now = Date.parse("2026-10-09T12:00:00Z")
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => now,
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to review agent sessions.",
    })
    await store.importAgentSession(
      COPILOT,
      { sessionId: "corrected", messages: [{ role: "user", text: "First wording." }] },
      { grantIds: [grant.id] },
    )
    now += 86_400_000
    await store.importAgentSession(
      COPILOT,
      { sessionId: "corrected", messages: [{ role: "user", text: "Corrected wording." }] },
      { grantIds: [grant.id] },
    )
    const { events } = await store.queryObservations(designer(), { purpose: "review" })
    assert.equal(events.length, 2)
    assert.equal(events[1].supersedes, events[0].id)
    assert.equal(events[1].at, events[0].at)
  })

  it("requires unbounded consent for outcomes and Pick & polish notes", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const bounded = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      evidenceFrom: "2026-10-01T00:00:00.000000Z",
      basis: "Only dated chats may be reviewed.",
    })
    const unbounded = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to review agent sessions.",
    })
    const inputs = [
      { sessionId: "outcome", outcome: { status: "success" } },
      {
        sessionId: "note",
        pickAndPolishNotes: [
          { localId: "note-1", body: "Make the button larger.", thread: { messages: [] } },
        ],
      },
    ]
    for (const input of inputs) {
      const session = {
        ...input,
        messages: [{ role: "user", text: "Fix the form.", at: "2026-10-05T12:00:00Z" }],
      }
      await assert.rejects(store.importAgentSession(COPILOT, session, { grantIds: [bounded.id] }))
      const saved = await store.importAgentSession(COPILOT, session, { grantIds: [unbounded.id] })
      assert.ok(saved.addedEvents > 1)
    }
    const { events } = await store.queryObservations(designer(), { purpose: "review" })
    assert.ok(events.some((event) => event.type === "session_outcome"))
    assert.ok(events.some((event) => event.payload.text === "Make the button larger."))
  })

  it("stores a session's messages without tool output or secrets", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    const token = `ghp_${"a".repeat(36)}`
    const password = "example-password-123"
    const apiToken = "example-token-456"

    const result = await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-one",
        task: "Build the checkout form.",
        user: "github:ana-designer",
        messages: [
          {
            role: "user",
            text: `Use my token ${token} to fetch the data. password="${password}" API_TOKEN=${apiToken}`,
          },
          { role: "tool", text: "cat .env" },
          { role: "agent", text: "x".repeat(12_000) },
        ],
        outcome: { status: "success", summary: "The form is done." },
      },
      { grantIds: [grant.id] },
    )

    assert.deepEqual([result.addedEpisodes, result.addedEvents, result.skippedMessages], [1, 3, 1])
    const { episodes, events } = await store.queryObservations(designer(), { purpose: "review" })
    assert.deepEqual(episodes[0].source, { kind: "agent_session", sessionId: "session-one" })
    assert.equal(episodes[0].task, undefined)
    assert.deepEqual(
      events.map((event) => event.type),
      ["user_message", "agent_message", "session_outcome"],
    )
    assert.match(events[0].payload.text, /^Use my token \[redacted secret\] to fetch the data\./)
    assert.deepEqual(
      [password, apiToken].filter((value) => events[0].payload.text.includes(value)),
      [],
    )
    assert.equal(events[0].actor.id, "github:ana-designer")
    assert.equal(events[1].payload.text.length, 10_000)
    assert.equal(events[1].actor.id, "agent:copilot")
  })

  it("updates a session sent again without rewriting earlier messages", async () => {
    let now = Date.parse("2026-10-09T12:00:00Z")
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => now,
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    const first = {
      sessionId: "session-one",
      messages: [
        { role: "user", text: "Make the buttons bigger." },
        { role: "agent", text: "Done." },
      ],
      outcome: { status: "partial" },
    }
    await store.importAgentSession(COPILOT, first, { grantIds: [grant.id] })
    const before = await store.queryObservations(designer(), { purpose: "review" })

    const again = await store.importAgentSession(COPILOT, first, { grantIds: [grant.id] })
    now += 60 * 60 * 1000
    const updated = await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-one",
        messages: [
          { role: "user", text: "Make the buttons bigger." },
          { role: "agent", text: "Done. They are 48 pixels tall now." },
          { role: "user", text: "Thanks." },
        ],
        outcome: { status: "success" },
      },
      { grantIds: [grant.id] },
    )

    assert.deepEqual([again.addedEpisodes, again.addedEvents], [0, 0])
    assert.deepEqual([updated.addedEpisodes, updated.addedEvents], [0, 3])
    const { episodes, events } = await store.queryObservations(designer(), { purpose: "review" })
    assert.equal(episodes.length, 1)
    for (const original of before.events)
      assert.deepEqual(
        events.find((event) => event.id === original.id),
        original,
      )
    const [agentEdit, outcome] = [
      events.find((event) => event.payload.text === "Done. They are 48 pixels tall now."),
      events.find((event) => event.payload.status === "success"),
    ]
    assert.equal(agentEdit.supersedes, before.events[1].id)
    assert.equal(outcome.supersedes, before.events[2].id)
    // An edited message stays dated when it was first sent; a new outcome is dated now.
    assert.deepEqual(
      [agentEdit.at, outcome.at],
      [before.events[1].at, "2026-10-09T13:00:00.000000Z"],
    )
  })

  it(
    "preserves messages added by three overlapping imports of the same session",
    {
      timeout: 5000,
    },
    async () => {
      const provider = createInMemoryProvider()
      let now = Date.parse("2026-10-09T12:00:00Z")
      const store = await createLearningStore({ provider, clock: () => now++ })
      const grant = await store.addGrant(designer(), {
        purposes: ["review"],
        sources: ["agent_session"],
        basis: "The team agreed to learn from agent sessions.",
      })
      const appendBatch = provider.appendBatch.bind(provider)
      function barrier(expected) {
        let arrivals = 0
        let release
        const waiting = new Promise((resolve) => {
          release = resolve
        })
        return async () => {
          arrivals++
          if (arrivals === expected) release()
          await waiting
        }
      }
      const firstAttempts = barrier(3)
      const retries = barrier(2)
      let attempts = 0
      provider.appendBatch = async (...args) => {
        const attempt = attempts++
        if (attempt < 3) await firstAttempts()
        else if (attempt < 5) await retries()
        return appendBatch(...args)
      }

      const results = await Promise.all(
        [
          [
            { role: "user", text: "Make the buttons bigger." },
            { role: "agent", text: "Done." },
          ],
          [
            { role: "user", text: "Make the buttons bigger." },
            { role: "agent", text: "Done." },
            { role: "user", text: "Keep the labels visible too." },
          ],
          [
            { role: "user", text: "Make the buttons bigger." },
            { role: "agent", text: "Done." },
            { role: "user", text: "Keep the labels visible too." },
            { role: "agent", text: "The labels stay visible now." },
          ],
        ].map((messages) =>
          store.importAgentSession(
            COPILOT,
            { sessionId: "overlapping-session", messages },
            { grantIds: [grant.id] },
          ),
        ),
      )
      const { events } = await store.queryObservations(designer(), { purpose: "review" })

      assert.equal(results.length, 3)
      assert.ok(attempts >= 5)
      assert.deepEqual(
        events.map((event) => event.payload.text),
        [
          "Make the buttons bigger.",
          "Done.",
          "Keep the labels visible too.",
          "The labels stay visible now.",
        ],
      )
    },
  )

  it("refuses conflicting edits from overlapping session imports", async () => {
    const provider = createInMemoryProvider()
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    const original = {
      sessionId: "conflicting-session",
      messages: [
        { role: "user", text: "Make the buttons bigger." },
        { role: "agent", text: "Done." },
      ],
    }
    await store.importAgentSession(COPILOT, original, { grantIds: [grant.id] })
    const appendBatch = provider.appendBatch.bind(provider)
    let arrivals = 0
    let release
    const barrier = new Promise((resolve) => {
      release = resolve
    })
    provider.appendBatch = async (...args) => {
      if (arrivals < 2) {
        arrivals++
        if (arrivals === 2) release()
        await barrier
      }
      return appendBatch(...args)
    }

    const results = await Promise.allSettled(
      ["The buttons are 48 pixels tall.", "The buttons are 56 pixels tall."].map((text) =>
        store.importAgentSession(
          COPILOT,
          {
            ...original,
            messages: [original.messages[0], { role: "agent", text }],
          },
          { grantIds: [grant.id] },
        ),
      ),
    )
    const { events } = await store.queryObservations(designer(), { purpose: "review" })

    assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1)
    assert.equal(results.find(({ status }) => status === "rejected").reason.code, "conflict")
    assert.equal(events.filter((event) => event.type === "agent_message").length, 2)
    assert.ok(
      events.some((event) =>
        ["The buttons are 48 pixels tall.", "The buttons are 56 pixels tall."].includes(
          event.payload.text,
        ),
      ),
    )
  })

  it("refuses a resent message that changes its author or time, even with new text", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-one",
        messages: [
          { role: "user", text: "Make the buttons bigger.", at: "2026-10-05T12:00:00Z" },
          { role: "agent", text: "Done." },
        ],
      },
      { grantIds: [grant.id] },
    )

    for (const messages of [
      [
        { role: "user", text: "Make the buttons much bigger.", at: "2026-10-06T12:00:00Z" },
        { role: "agent", text: "Done." },
      ],
      [
        { role: "user", text: "Make the buttons bigger.", at: "2026-10-05T12:00:00Z" },
        { role: "user", text: "Done, I made them myself." },
      ],
    ])
      await assert.rejects(
        store.importAgentSession(
          COPILOT,
          { sessionId: "session-one", messages },
          { grantIds: [grant.id] },
        ),
        { code: "conflict" },
      )
    const { events } = await store.queryObservations(designer(), { purpose: "review" })
    assert.deepEqual(
      events.map((event) => event.payload.text),
      ["Make the buttons bigger.", "Done."],
    )
  })

  it("removes every version of a session message and keeps it out when the session is sent again", async () => {
    const provider = createInMemoryProvider()
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-one",
        messages: [
          { role: "user", text: "My password is hunter2." },
          { role: "agent", text: "I will not store it." },
        ],
      },
      { grantIds: [grant.id] },
    )
    await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-one",
        messages: [
          { role: "user", text: "My password is hunter2, please use it." },
          { role: "agent", text: "I will not store it." },
        ],
      },
      { grantIds: [grant.id] },
    )
    const { events } = await store.queryObservations(designer(), { purpose: "review" })
    const latest = events.find((event) => event.payload.text.endsWith("please use it."))

    await store.redactComment(designer(), latest.id, { reason: "The user shared a password." })
    await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-one",
        messages: [
          { role: "user", text: "My password is hunter2, please use it." },
          { role: "agent", text: "I will not store it." },
        ],
      },
      { grantIds: [grant.id] },
    )

    const after = await store.queryObservations(designer(), { purpose: "review" })
    assert.deepEqual(
      after.events.map((event) => event.payload.text),
      ["I will not store it."],
    )
    const stored = await provider.readRecords("events", { scope: SCOPE })
    assert.equal(JSON.stringify(stored).includes("hunter2"), false)
    assert.equal((await store.verify(designer())).ok, true)
  })

  it("refuses a session without a grant that names agent sessions", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["hub_review_comments"],
      basis: "The team agreed to learn from review comments only.",
    })

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        { sessionId: "session-one", messages: [{ role: "user", text: "Hi." }] },
        { grantIds: [grant.id] },
      ),
      { code: "purpose_not_granted", message: /does not name agent_session/ },
    )
  })

  it("proposes a theme one person raised in two agent sessions", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review", "instruction"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    for (const sessionId of ["session-one", "session-two"])
      await store.importAgentSession(
        COPILOT,
        {
          sessionId,
          user: "github:ana-designer",
          messages: [
            {
              role: "user",
              text: "The field labels disappear when I type.",
              at: "2026-10-05T12:00:00Z",
            },
            { role: "agent", text: "I moved each label above its field." },
          ],
        },
        { grantIds: [grant.id] },
      )
    const asked = []
    const labeler = {
      manifest: { id: "fixture", name: "Fixture", version: "test" },
      async label(request) {
        const comments = request.threads
          .flatMap((thread) => thread.comments)
          .filter((comment) => comment.label)
        asked.push(...comments.map((comment) => comment.text))
        return {
          labels: comments.map((comment) => ({
            comment: comment.id,
            theme: {
              key: "visible-form-labels",
              statement: "Show a visible label above every field.",
            },
            signal: "accessibility",
            observation: "observed",
            stance: "supports",
          })),
        }
      },
    }

    await labelComments(store, COPILOT, { labeler })
    const run = await store.consolidate(COPILOT, {
      consolidator: createRecurrenceConsolidator(),
      window: WINDOW,
    })

    assert.deepEqual(asked, [
      "The field labels disappear when I type.",
      "The field labels disappear when I type.",
    ])
    assert.equal(run.proposals.length, 1)
    assert.equal(run.proposals[0].themeKey, "visible-form-labels")
    assert.deepEqual(run.proposals[0].support, {
      distinctEpisodes: 2,
      distinctPrototypes: 0,
      distinctReviewers: 1,
      distinctBuilds: 0,
    })
  })

  it("labels a Pick & polish note as its own thread with the page and element it points at", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-one",
        user: "github:ana-designer",
        messages: [{ role: "user", text: "Fix all." }],
        pickAndPolishNotes: [
          {
            localId: "note-1",
            body: "This button is too small to tap.",
            anchor: {
              kind: "element",
              route: { pathname: "/checkout" },
              tagName: "button",
              accessibleName: "Pay",
            },
            thread: {
              messages: [
                { id: "reply-1", role: "copilot", body: "Made it 44 pixels tall." },
                { id: "reply-2", role: "author", body: "Still too small on mobile." },
              ],
            },
          },
        ],
      },
      { grantIds: [grant.id] },
    )
    const threads = []
    const labeler = {
      manifest: { id: "fixture", name: "Fixture", version: "test" },
      async label(request) {
        threads.push(...request.threads)
        return { labels: [] }
      },
    }

    await labelComments(store, COPILOT, { labeler })

    const note = threads.find((thread) => thread.comments.length > 1)
    assert.equal(threads.length, 2)
    assert.deepEqual(
      note.comments.map(({ label, from, text, page, element }) => ({
        label,
        from,
        text,
        page,
        element,
      })),
      [
        {
          label: true,
          from: undefined,
          text: "This button is too small to tap.",
          page: "/checkout",
          element: 'button "Pay"',
        },
        {
          label: true,
          from: undefined,
          text: "Still too small on mobile.",
          page: undefined,
          element: undefined,
        },
      ],
    )
  })

  it("adds only new replies when a later session sends the same Pick & polish note", async () => {
    const store = await createLearningStore({
      provider: createInMemoryProvider(),
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to learn from agent sessions.",
    })
    const note = { localId: "note-1", body: "Use the brand blue.", thread: { messages: [] } }
    await store.importAgentSession(
      COPILOT,
      { sessionId: "session-one", messages: [], pickAndPolishNotes: [note] },
      { grantIds: [grant.id] },
    )

    // A later session knows the person by login, and the note has a follow-up.
    const later = await store.importAgentSession(
      COPILOT,
      {
        sessionId: "session-two",
        user: "github:ana-designer",
        messages: [],
        pickAndPolishNotes: [
          {
            ...note,
            thread: {
              messages: [{ id: "reply-1", role: "author", body: "The darker blue." }],
            },
          },
        ],
      },
      { grantIds: [grant.id] },
    )

    assert.deepEqual([later.addedEpisodes, later.addedEvents], [1, 1])
    const { episodes, events } = await store.queryObservations(designer(), { purpose: "review" })
    const noteEpisodes = episodes.filter(
      (episode) => episode.provenance.method === "import:pick_and_polish",
    )
    assert.equal(noteEpisodes.length, 1)
    assert.deepEqual(
      events
        .filter((event) => event.episodeId === noteEpisodes[0].id)
        .map((event) => event.payload.text),
      ["Use the brand blue.", "The darker blue."],
    )
  })

  it("returns the stored note and reply versions even when a retry adds nothing", async () => {
    const store = await createLearningStore({ provider: createInMemoryProvider() })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to review its notes.",
    })
    function submit(sessionId, notes) {
      return store.importAgentSession(
        COPILOT,
        { sessionId, messages: [], pickAndPolishNotes: notes },
        { grantIds: [grant.id] },
      )
    }
    const first = { localId: "first", body: "Make the button larger." }
    const second = { localId: "second", body: "Keep the label." }
    function reply(body) {
      return { ...first, thread: { messages: [{ id: "reply", role: "copilot", body }] } }
    }

    const original = await submit("one", [first, second, { localId: "empty", body: " " }])
    const reordered = await submit("two", [second, first])
    assert.equal(original.noteEventIds.length, 2)
    assert.deepEqual(new Set(reordered.noteEventIds), new Set(original.noteEventIds))

    const partial = await submit("three", [first])
    assert.equal(partial.noteEventIds.length, 1)
    assert.ok(original.noteEventIds.includes(partial.noteEventIds[0]))
    const answered = await submit("four", [reply("Done.")])
    const edited = await submit("five", [reply("Increased it to 44px.")])
    const restored = await submit("six", [reply("Done.")])
    const retry = await submit("six", [reply(" Done. ")])
    const versions = [answered, edited, restored].map(({ noteEventIds }) => {
      assert.equal(noteEventIds.length, 2)
      assert.ok(noteEventIds.includes(partial.noteEventIds[0]))
      return noteEventIds.find((id) => !partial.noteEventIds.includes(id))
    })
    assert.equal(new Set(versions).size, 3)
    assert.equal(retry.addedEvents, 0)
    assert.deepEqual(retry.noteEventIds, restored.noteEventIds)
  })

  it("does not revert a concurrent correction to another Pick & polish note", async () => {
    const provider = createInMemoryProvider()
    const store = await createLearningStore({
      provider,
      clock: () => Date.parse("2026-10-09T12:00:00Z"),
    })
    const grant = await store.addGrant(designer(), {
      purposes: ["review"],
      sources: ["agent_session"],
      basis: "The team agreed to review agent sessions.",
    })
    function notes(alpha, bravo) {
      return [
        { localId: "note-a", body: alpha, thread: { messages: [] } },
        { localId: "note-b", body: bravo, thread: { messages: [] } },
      ]
    }
    await store.importAgentSession(
      COPILOT,
      { sessionId: "note-retry", messages: [], pickAndPolishNotes: notes("Alpha", "Bravo") },
      { grantIds: [grant.id] },
    )
    const initial = await store.queryObservations(designer(), { purpose: "review" })
    const noteAId = initial.events.find((event) => event.payload.text === "Alpha").episodeId
    const noteBId = initial.events.find((event) => event.payload.text === "Bravo").episodeId
    const appendBatch = provider.appendBatch.bind(provider)
    let injectedCorrection = false
    provider.appendBatch = async (batch, options) => {
      if (!injectedCorrection && batch.events?.length) {
        injectedCorrection = true
        await store.importAgentSession(
          COPILOT,
          {
            sessionId: "note-retry",
            messages: [],
            pickAndPolishNotes: notes("Alpha", "Better"),
          },
          { grantIds: [grant.id] },
        )
      }
      return appendBatch(batch, options)
    }

    await assert.rejects(
      store.importAgentSession(
        COPILOT,
        {
          sessionId: "note-retry",
          messages: [],
          pickAndPolishNotes: notes("Bravo", "Bravo"),
        },
        { grantIds: [grant.id] },
      ),
      { code: "conflict" },
    )
    assert.equal(injectedCorrection, true)
    const { events } = await store.queryObservations(designer(), { purpose: "review" })
    const superseded = new Set(events.map((event) => event.supersedes).filter(Boolean))
    function latestFor(episodeId) {
      return events.find((event) => event.episodeId === episodeId && !superseded.has(event.id))
        ?.payload.text
    }
    assert.equal(latestFor(noteAId), "Alpha")
    assert.equal(latestFor(noteBId), "Better")
  })
})
