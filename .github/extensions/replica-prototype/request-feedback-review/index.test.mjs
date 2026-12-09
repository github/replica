import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, it } from "node:test"

import { requestFeedbackReview } from "./index.mjs"

function fixture(context = { stateFile: randomUUID(), sessionWorkspacePath: randomUUID() }) {
  const target = {
    repository: "github/example",
    branch: "prototype/review",
    hubOrigin: "https://hub.example.com",
    reviewConnectionId: "fixture-connection",
  }
  const current = { ...target, authorizedRepository: target.repository }
  const checks = []
  const sent = []
  const hub = {
    get origin() {
      return current.hubOrigin
    },
    checkout: async () => ({ repository: current.repository, branch: current.branch }),
    connectionKey: async () => current.reviewConnectionId,
    request: async (route, options) => {
      checks.push({ route, options })
      return { repository: current.authorizedRepository, canPublish: false }
    },
  }
  const session = {
    rpc: {
      skills: {
        list: async () => ({ skills: [{ name: "review-hub-feedback", enabled: true }] }),
      },
    },
    send: async (message) => sent.push(message),
  }
  return {
    target,
    current,
    hub,
    session,
    checks,
    sent,
    request: (options = {}, requestedTarget = target, requestedContext = context) =>
      requestFeedbackReview(requestedContext, session, hub, requestedTarget, options),
  }
}

describe("requestFeedbackReview()", () => {
  it("authorizes a reader despite repository casing differences and leaves the connection ID out of chat", async () => {
    const test = fixture()
    test.current.authorizedRepository = "GitHub/Example"
    const { reviewConnectionId, ...chatTarget } = test.target

    assert.deepEqual(await test.request(), { requested: true })

    assert.equal(test.checks.length, 1)
    assert.equal(test.checks[0].route, "/api/canvas/connection")
    assert.equal(test.checks[0].options.interactive, true)
    assert.deepEqual(test.checks[0].options.expectedTarget, {
      repository: test.target.repository,
      branch: test.target.branch,
    })
    assert.deepEqual(test.checks[0].options.connectionScope, { identity: reviewConnectionId })
    assert.equal(test.sent.length, 1)
    assert.match(test.sent[0].prompt, /\/review-hub-feedback\b/)
    const target = test.sent[0].prompt.split("\n\n").find((part) => {
      try {
        return JSON.parse(part).repository === test.target.repository
      } catch {
        return false
      }
    })
    assert.ok(target, "The chat request includes the verified target as JSON.")
    assert.deepEqual(JSON.parse(target), chatTarget)
  })

  const qualified = "replica-prototype:review-hub-feedback"
  for (const [label, skill, command] of [
    ["a qualified skill name", { name: qualified }, qualified],
    [
      "a qualified command name",
      { name: "replica:review-hub-feedback", commandName: qualified },
      qualified,
    ],
    [
      "a bare command name",
      { name: "replica:review-hub-feedback", commandName: "review-hub-feedback" },
      "review-hub-feedback",
    ],
    [
      "a supported command name over the skill name",
      { name: "review-hub-feedback", commandName: qualified },
      qualified,
    ],
  ])
    it(`invokes ${label} exactly as listed`, async () => {
      const test = fixture()
      test.session.rpc.skills.list = async () => ({ skills: [{ ...skill, enabled: true }] })

      await test.request()

      assert.equal(test.sent.length, 1)
      assert.match(test.sent[0].prompt, new RegExp(`/${command}(?=\\s)`))
    })

  for (const [label, catalog] of [
    ["missing", { skills: [] }],
    ["disabled", { skills: [{ name: "review-hub-feedback", enabled: false }] }],
    ["not explicitly enabled", { skills: [{ name: "review-hub-feedback" }] }],
    ["a partial name", { skills: [{ name: "review-hub-feedback-extra", enabled: true }] }],
    ["another plugin's name", { skills: [{ name: "replica:review-hub-feedback", enabled: true }] }],
    ["a malformed catalog", { skills: {} }],
    ["a malformed entry", { skills: [null] }],
  ])
    it(`does not send when skill discovery returns ${label}`, async () => {
      const test = fixture()
      test.session.rpc.skills.list = async () => catalog

      await assert.rejects(test.request())

      assert.deepEqual(test.sent, [])
      assert.deepEqual(test.checks, [])
    })

  it("does not send when skill discovery fails", async () => {
    const test = fixture()
    test.session.rpc.skills.list = async () => {
      throw new Error("Skill discovery unavailable")
    }

    await assert.rejects(test.request(), /Skill discovery unavailable/)

    assert.deepEqual(test.sent, [])
  })

  for (const [label, authorization] of [
    ["no repository", {}],
    ["a non-string repository", { repository: 123 }],
    ["another repository", { repository: "github/other" }],
  ])
    it(`does not send when Hub verifies ${label}`, async () => {
      const test = fixture()
      test.hub.request = async () => authorization

      await assert.rejects(test.request(), { statusCode: 403 })

      assert.deepEqual(test.sent, [])
    })

  for (const statusCode of [401, 403, 503, undefined])
    it(`fails closed without retrying when access checking fails (${statusCode ?? "network"})`, async () => {
      const test = fixture()
      const error = Object.assign(new Error("Access check failed"), { statusCode })
      let attempts = 0
      test.hub.request = async () => {
        attempts += 1
        throw error
      }

      await assert.rejects(test.request(), (actual) => actual === error)

      assert.equal(attempts, 1)
      assert.deepEqual(test.sent, [])
    })

  it("requires the displayed connection before checking access or sending", async () => {
    const test = fixture()
    const { repository, branch, hubOrigin } = test.target

    await assert.rejects(test.request({}, { repository, branch, hubOrigin }), { statusCode: 422 })

    assert.deepEqual(test.checks, [])
    assert.deepEqual(test.sent, [])
  })

  it("does not check access or send if Hub is no longer connected", async () => {
    const test = fixture()
    test.current.reviewConnectionId = null

    await assert.rejects(test.request(), { statusCode: 401 })

    assert.deepEqual(test.checks, [])
    assert.deepEqual(test.sent, [])
  })

  for (const field of ["repository", "branch", "hubOrigin", "reviewConnectionId"]) {
    it(`does not check access or send if the current ${field} no longer matches`, async () => {
      const test = fixture()
      test.current[field] = "changed"

      await assert.rejects(test.request(), { statusCode: 409 })

      assert.deepEqual(test.checks, [])
      assert.deepEqual(test.sent, [])
    })

    for (const phase of ["skill discovery", "authorization"])
      it(`does not send if ${field} changes during ${phase}`, async () => {
        const test = fixture()
        if (phase === "skill discovery")
          test.session.rpc.skills.list = async () => {
            test.current[field] = "changed"
            return { skills: [{ name: "review-hub-feedback", enabled: true }] }
          }
        else
          test.hub.request = async () => {
            test.current[field] = "changed"
            return { repository: test.target.repository }
          }

        await assert.rejects(test.request(), { statusCode: 409 })

        assert.deepEqual(test.sent, [])
        if (phase === "skill discovery") assert.deepEqual(test.checks, [])
      })
  }

  for (const phase of ["skill discovery", "authorization"])
    it(`honors a changed canvas or selected Hub after ${phase}`, async () => {
      const test = fixture()
      let changed = false
      const method = phase === "skill discovery" ? test.session.rpc.skills : test.hub
      const key = phase === "skill discovery" ? "list" : "request"
      const original = method[key]
      method[key] = async (...args) => {
        const result = await original(...args)
        changed = true
        return result
      }

      await assert.rejects(
        test.request({
          verifyCurrent: () => {
            if (changed) throw new Error("The canvas or selected Hub changed")
          },
        }),
        /canvas or selected Hub changed/,
      )

      assert.deepEqual(test.sent, [])
    })

  it("does not send if the connection changes while reading the checkout after authorization", async () => {
    const test = fixture()
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const checkout = test.hub.checkout
    test.hub.checkout = async () => {
      if (test.checks.length > 0) {
        entered.resolve()
        await release.promise
      }
      return checkout()
    }

    const pending = test.request()
    await Promise.race([entered.promise, pending])
    test.current.reviewConnectionId = "another-connection"
    release.resolve()

    await assert.rejects(pending, { statusCode: 409 })
    assert.deepEqual(test.sent, [])
  })

  it("does not send if the selected Hub changes during the final credential read", async () => {
    const test = fixture()
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const readConnection = test.hub.connectionKey
    test.hub.connectionKey = async (...args) => {
      const connection = await readConnection(...args)
      if (test.checks.length > 0) {
        entered.resolve()
        await release.promise
      }
      return connection
    }
    let selectedHub = test.target.hubOrigin
    const pending = test.request({
      verifyCurrent: () => {
        if (selectedHub !== test.target.hubOrigin)
          throw Object.assign(new Error("The selected Hub changed"), { statusCode: 409 })
      },
    })
    await Promise.race([entered.promise, pending])
    selectedHub = "https://other-hub.example.com"
    release.resolve()

    await assert.rejects(pending, { statusCode: 409, message: "The selected Hub changed" })
    assert.deepEqual(test.sent, [])
  })

  for (const scope of ["session ID", "workspace path"])
    it(`coalesces matching reviews across preview state files by ${scope} and rejects conflicting targets`, async () => {
      const context = {
        ...(scope === "session ID" ? { sessionId: randomUUID() } : {}),
        sessionWorkspacePath: randomUUID(),
        stateFile: randomUUID(),
      }
      const otherPreview = {
        ...context,
        sessionWorkspacePath: context.sessionId ? randomUUID() : context.sessionWorkspacePath,
        stateFile: randomUUID(),
      }
      const test = fixture(context)
      const entered = Promise.withResolvers()
      const release = Promise.withResolvers()
      const authorize = test.hub.request
      test.hub.request = async (...args) => {
        const authorization = await authorize(...args)
        if (test.checks.length === 1) {
          entered.resolve()
          await release.promise
        }
        return authorization
      }
      const first = test.request()
      await Promise.race([entered.promise, first])
      const second = test.request({}, test.target, otherPreview)
      const conflicts = [
        test.request({}, { ...test.target, branch: "prototype/other" }, otherPreview),
        test.request({}, { ...test.target, reviewConnectionId: "new-connection" }, otherPreview),
      ]
      release.resolve()
      const [results] = await Promise.all([
        Promise.all([first, second]),
        ...conflicts.map((pending) =>
          assert.rejects(pending, { statusCode: 409, message: /already in progress/ }),
        ),
      ])

      assert.deepEqual(results, [{ requested: true }, { requested: true }])
      assert.equal(test.checks.length, 1)
      assert.equal(test.sent.length, 1)
    })

  it("warns that a failed send may have reached chat and never retries it", async () => {
    const test = fixture()
    let attempts = 0
    test.session.send = async () => {
      attempts += 1
      throw new Error("Connection lost after dispatch")
    }

    await assert.rejects(test.request(), /may have (?:already )?reached (?:the )?chat/i)

    assert.equal(attempts, 1)
  })
})
