import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, it } from "node:test"

import { requestFeedbackReview } from "./index.mjs"

function fixture() {
  const target = {
    repository: "github/example",
    branch: "prototype/review",
    hubOrigin: "https://hub.example.com",
  }
  const context = { stateFile: randomUUID() }
  const current = { ...target, identity: "fixture-connection" }
  const checks = []
  const sent = []
  const hub = {
    get origin() {
      return current.hubOrigin
    },
    checkout: async () => ({ repository: current.repository, branch: current.branch }),
    connectionKey: async () => current.identity,
    request: async (route, options) => {
      checks.push({ route, options })
      return { repository: target.repository, canPublish: false }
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
    request: (options = {}, requestedTarget = target) =>
      requestFeedbackReview(context, session, hub, requestedTarget, options),
  }
}

describe("requestFeedbackReview()", () => {
  it("authorizes a reader with the captured identity before sending to the current chat", async () => {
    const test = fixture()

    assert.deepEqual(await test.request(), { requested: true })

    assert.equal(test.checks.length, 1)
    assert.equal(test.checks[0].route, "/api/canvas/connection")
    assert.equal(test.checks[0].options.interactive, true)
    assert.deepEqual(test.checks[0].options.expectedTarget, {
      repository: test.target.repository,
      branch: test.target.branch,
    })
    assert.deepEqual(test.checks[0].options.connectionScope, { identity: "fixture-connection" })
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
    assert.deepEqual(JSON.parse(target), test.target)
  })

  it("recognizes the exact canonical command name in a namespaced skill catalog", async () => {
    const test = fixture()
    test.session.rpc.skills.list = async () => ({
      skills: [
        {
          name: "replica:review-hub-feedback",
          commandName: "review-hub-feedback",
          enabled: true,
        },
      ],
    })

    await test.request()

    assert.equal(test.sent.length, 1)
  })

  for (const [label, catalog] of [
    ["missing", { skills: [] }],
    ["disabled", { skills: [{ name: "review-hub-feedback", enabled: false }] }],
    ["not explicitly enabled", { skills: [{ name: "review-hub-feedback" }] }],
    ["a partial name", { skills: [{ name: "review-hub-feedback-extra", enabled: true }] }],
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

  for (const field of ["repository", "branch", "hubOrigin", "identity"]) {
    it(`does not check access or send if the current ${field} no longer matches`, async () => {
      const test = fixture()
      test.current[field] = field === "identity" ? null : "changed"

      await assert.rejects(test.request())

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
          verifyCurrent: async () => {
            if (changed) throw new Error("The canvas or selected Hub changed")
          },
        }),
        /canvas or selected Hub changed/,
      )

      assert.deepEqual(test.sent, [])
    })

  it("coalesces same-target overlap but rejects a different target", async () => {
    const test = fixture()
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    test.hub.request = async () => {
      entered.resolve()
      await release.promise
      return { repository: test.target.repository }
    }
    const first = test.request()
    await entered.promise
    const second = test.request()
    await assert.rejects(test.request({}, { ...test.target, branch: "prototype/other" }), {
      statusCode: 409,
    })
    release.resolve()
    const results = await Promise.all([first, second])

    assert.deepEqual(results, [{ requested: true }, { requested: true }])
    assert.equal(results[0], results[1])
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
