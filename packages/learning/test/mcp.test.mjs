import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { createLearningMcpServer, LearningError } from "../src/mcp.mjs"

async function connect(backend, options) {
  const server = createLearningMcpServer(backend, options)
  const client = new Client({ name: "test", version: "1.0.0" })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return { client, server }
}

describe("createLearningMcpServer", () => {
  it("bounds guidance requests to the existing 20-learning recall budget", async () => {
    const requests = []
    const { client, server } = await connect({
      getGuidance: async (input) => {
        requests.push(input)
        return { memories: [] }
      },
    })

    try {
      const oversized = await client.callTool({
        name: "get_guidance",
        arguments: { limit: 21 },
      })
      assert.equal(oversized.isError, true)
      assert.deepEqual(requests, [])

      const atBudget = await client.callTool({
        name: "get_guidance",
        arguments: { limit: 20 },
      })
      assert.notEqual(atBudget.isError, true)
      assert.deepEqual(requests, [{ limit: 20 }])
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("only forwards relative screenshot paths inside the server directory", async () => {
    const reports = []
    const { client, server } = await connect({
      reportUsage: async (input) => {
        reports.push(input)
        return {}
      },
    })
    function report(file) {
      return client.callTool({
        name: "report_usage",
        arguments: {
          reportId: "report",
          guidanceIds: ["guidance"],
          commitSha: "a".repeat(40),
          used: [
            {
              deliveryId: "delivery",
              before: {
                file,
                route: "/",
                viewport: { width: 800, height: 600 },
                theme: "light",
                capturedAt: "2026-10-09T12:00:00.000000Z",
              },
            },
          ],
        },
      })
    }
    try {
      for (const file of ["/outside.png", "../outside.png", "C:\\outside.png"]) {
        assert.equal((await report(file)).isError, true)
      }
      assert.notEqual((await report("screenshots/before.png")).isError, true)
      assert.deepEqual(
        reports.map((input) => input.used[0].before.file),
        ["screenshots/before.png"],
      )
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("omits review support when the backend cannot show review forms", async () => {
    const { client, server } = await connect({})

    try {
      const { tools } = await client.listTools()
      assert.equal(
        tools.some(({ name }) => name === "review_learnings"),
        false,
      )
      assert.doesNotMatch(client.getInstructions(), /review_learnings|waitingForReview/)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("asks for session submission at the configured cadence", async () => {
    const atEnd = await connect({})
    const eachRequest = await connect({}, { submitEachRequest: true })

    try {
      assert.match(atEnd.client.getInstructions(), /When the session ends, call submit_session/)
      assert.doesNotMatch(atEnd.client.getInstructions(), /After you finish each request/)
      assert.match(
        eachRequest.client.getInstructions(),
        /After you finish each request, call submit_session/,
      )
      assert.doesNotMatch(
        eachRequest.client.getInstructions(),
        /When the session ends, call submit_session/,
      )
      const atEndSubmit = (await atEnd.client.listTools()).tools.find(
        ({ name }) => name === "submit_session",
      )
      assert.match(atEndSubmit.description, /When the session ends, call submit_session/)
    } finally {
      await Promise.all([
        atEnd.client.close(),
        atEnd.server.close(),
        eachRequest.client.close(),
        eachRequest.server.close(),
      ])
    }
  })

  it("keeps conversation submission enabled by default for local Solo", async () => {
    const submitted = []
    const { client, server } = await connect({
      submitSession: async (input) => {
        submitted.push(input)
        return { stored: true }
      },
    })

    try {
      const { tools } = await client.listTools()
      const submit = tools.find(({ name }) => name === "submit_session")
      assert.ok(submit.inputSchema.properties.messages)
      assert.match(client.getInstructions(), /call submit_session with the conversation/)

      const submission = {
        sessionId: "solo-session",
        messages: [{ role: "user", text: "Keep the labels visible." }],
      }
      const result = await client.callTool({
        name: "submit_session",
        arguments: submission,
      })
      assert.notEqual(result.isError, true)
      assert.deepEqual(submitted, [submission])
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("limits hosted session submissions to Pick & polish notes", async () => {
    const submitted = []
    const { client, server } = await connect(
      {
        submitSession: async (input) => {
          submitted.push(input)
          return { stored: true }
        },
      },
      { submitSessionMode: "notes-only" },
    )

    try {
      const { tools } = await client.listTools()
      const submit = tools.find(({ name }) => name === "submit_session")
      assert.deepEqual(Object.keys(submit.inputSchema.properties).sort(), [
        "pickAndPolishNotes",
        "sessionId",
      ])
      const transcriptInstructions =
        /call submit_session with (?:the )?conversation|submit the conversation|send the conversation|messages are matched by position|for long conversations/i
      assert.doesNotMatch(client.getInstructions(), transcriptInstructions)
      assert.doesNotMatch(submit.description, transcriptInstructions)

      const submission = {
        sessionId: "hosted-session",
        pickAndPolishNotes: [{ localId: "note-one", body: "Keep the labels visible." }],
      }
      const conversation = await client.callTool({
        name: "submit_session",
        arguments: { ...submission, messages: [{ role: "user", text: "Private conversation" }] },
      })
      assert.equal(conversation.isError, true)
      assert.deepEqual(submitted, [])
      const result = await client.callTool({
        name: "submit_session",
        arguments: submission,
      })
      assert.notEqual(result.isError, true)
      assert.deepEqual(submitted, [submission])
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("preserves and validates Pick & polish thread offsets", async () => {
    const submitted = []
    const { client, server } = await connect({
      submitSession: async (input) => {
        submitted.push(input)
        return { stored: true }
      },
    })

    try {
      const result = await client.callTool({
        name: "submit_session",
        arguments: {
          sessionId: "pick-polish-session",
          messages: [],
          pickAndPolishNotes: [
            {
              localId: "note-one",
              thread: { messageOffset: 5000, messages: [] },
            },
          ],
        },
      })
      assert.notEqual(result.isError, true)
      assert.equal(submitted[0].pickAndPolishNotes[0].thread.messageOffset, 5000)

      const invalid = await client.callTool({
        name: "submit_session",
        arguments: {
          sessionId: "pick-polish-session",
          messages: [],
          pickAndPolishNotes: [
            {
              localId: "note-two",
              thread: { messageOffset: -1, messages: [] },
            },
          ],
        },
      })
      assert.equal(invalid.isError, true)
      assert.equal(submitted.length, 1)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("masks unexpected backend errors and passes the original error to onError", async () => {
    const backendError = new Error("database credentials at /private/store.db")
    let reportedError
    const { client, server } = await connect(
      {
        getGuidance: async () => {
          throw backendError
        },
      },
      {
        onError: (error) => {
          reportedError = error
        },
      },
    )

    try {
      const result = await client.callTool({
        name: "get_guidance",
        arguments: {},
      })
      assert.equal(result.isError, true)
      assert.equal(result.content[0].text, "The learning store could not complete this request.")
      assert.strictEqual(reportedError, backendError)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("keeps LearningError details from the agent and reports them to the host", async () => {
    const knownError = new LearningError(
      "invalid_input",
      "Bad file at /Users/ana/private/learning.db.",
    )
    const unknownError = new LearningError(
      "custom_secret_code",
      "Private path: /Users/ana/private/learning.db.",
    )
    const errors = [knownError, unknownError]
    const reportedErrors = []
    const { client, server } = await connect(
      {
        getGuidance: async () => {
          throw errors.shift()
        },
      },
      {
        onError: (error) => {
          reportedErrors.push(error)
        },
      },
    )

    try {
      const known = await client.callTool({
        name: "get_guidance",
        arguments: {},
      })
      assert.equal(known.content[0].text, "invalid_input: The request was invalid.")
      assert.strictEqual(reportedErrors[0], knownError)

      const unknown = await client.callTool({
        name: "get_guidance",
        arguments: {},
      })
      assert.equal(unknown.content[0].text, "The learning store could not complete this request.")
      assert.strictEqual(reportedErrors[1], unknownError)
      assert.equal(reportedErrors.length, 2)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it("uses the host's fixed recovery message instead of the thrown error text", async () => {
    const recovery = new LearningError(
      "grant_inactive",
      "Private note body that must not reach the agent.",
      { safeForAgent: true },
    )
    const { client, server } = await connect(
      {
        getGuidance: async () => {
          throw recovery
        },
      },
      {
        errorMessages: {
          grant_inactive:
            "A repository administrator can enable Pick & polish notes in Hub settings.",
        },
      },
    )

    try {
      const result = await client.callTool({
        name: "get_guidance",
        arguments: {},
      })
      assert.equal(
        result.content[0].text,
        "grant_inactive: A repository administrator can enable Pick & polish notes in Hub settings.",
      )
    } finally {
      await client.close()
      await server.close()
    }
  })
})
