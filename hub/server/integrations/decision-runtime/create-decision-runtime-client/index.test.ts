import { describe, expect, it, vi } from "vitest"

import { deferred } from "../../../../test/ws/deferred"
import { createDecisionRuntimeClient } from "."

const tasksetDigest = `sha256:${"a".repeat(64)}`
const questionDigest = `sha256:${"b".repeat(64)}`
const tasksetUpload = {
  schemaVersion: "replica.decision-taskset-upload/v1" as const,
  manifest: { questionDigest },
  tasks: [{ id: "task-1", private: "taskset" }],
  images: [],
}

function credentialProvider(token = "runtime-secret") {
  return {
    configurationDigest: "configuration-digest",
    key: "customer-runtime",
    getCredential: vi.fn().mockResolvedValue({
      token,
      expiresAt: new Date(Date.now() + 60_000),
    }),
  }
}

describe("createDecisionRuntimeClient()", () => {
  it.each(["127.0.0.1", "[::1]", "localhost"])(
    "accepts the explicitly allowed HTTP loopback host %s",
    (host) => {
      expect(() =>
        createDecisionRuntimeClient({
          allowInsecureLoopback: true,
          baseUrl: `http://${host}:8010`,
          credentialProvider: credentialProvider(),
        }),
      ).not.toThrow()
    },
  )

  it.each(["127.0.0.1", "[::1]", "localhost"])(
    "rejects the HTTP loopback host %s without explicit permission",
    (host) => {
      expect(() =>
        createDecisionRuntimeClient({
          baseUrl: `http://${host}:8010`,
          credentialProvider: credentialProvider(),
        }),
      ).toThrow("explicitly allowed HTTP loopback URL")
    },
  )

  it("does not allow the insecure-loopback option to permit a non-loopback HTTP runtime", () => {
    expect(() =>
      createDecisionRuntimeClient({
        allowInsecureLoopback: true,
        baseUrl: "http://runtime.example.test",
        credentialProvider: credentialProvider(),
      }),
    ).toThrow("explicitly allowed HTTP loopback URL")
  })

  it("continues to accept HTTPS runtimes without the loopback option", () => {
    expect(() =>
      createDecisionRuntimeClient({
        baseUrl: "https://runtime.example.test",
        credentialProvider: credentialProvider(),
      }),
    ).not.toThrow()
  })

  it.each([
    "http://runtime.example.test",
    "https://user:password@runtime.example.test",
    "https://runtime.example.test?token=secret",
  ])("rejects the unsafe runtime URL %s", (baseUrl) => {
    expect(() =>
      createDecisionRuntimeClient({ baseUrl, credentialProvider: credentialProvider() }),
    ).toThrow("HTTPS URL without credentials")
  })

  it("acquires a short-lived credential for the runtime origin without copying it into taskset data", async () => {
    const provider = credentialProvider()
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify({ reference: "taskset-1", digest: tasksetDigest }), {
        headers: { "content-type": "application/json" },
      }),
    )
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test/control/",
      credentialProvider: provider,
      fetch,
    })

    await client.transferTaskset({
      upload: tasksetUpload,
      idempotencyKey: "transfer:repository-1:task-1",
      tasksetDigest,
    })

    expect(provider.getCredential).toHaveBeenCalledWith(
      expect.objectContaining({ audience: "https://runtime.example.test" }),
    )
    const [url, init] = fetch.mock.calls[0]!
    const requestedUrl = typeof url === "string" ? url : url instanceof URL ? url.href : url.url
    const headers = new Headers(init?.headers)
    expect(requestedUrl).toBe(
      `https://runtime.example.test/control/v1/tasksets/${tasksetDigest.slice("sha256:".length)}`,
    )
    expect(init?.method).toBe("PUT")
    expect(init?.body).toBe(JSON.stringify(tasksetUpload))
    expect(headers.get("authorization")).toBe("Bearer runtime-secret")
    expect(headers.get("content-type")).toBe("application/json")
    expect(headers.get("idempotency-key")).toBe("transfer:repository-1:task-1")
    expect(requestedUrl).not.toContain("runtime-secret")
    expect(init?.body).not.toContain("runtime-secret")
  })

  it("rejects an expired credential before sending private data", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const provider = credentialProvider()
    provider.getCredential.mockResolvedValue({
      token: "expired-secret",
      expiresAt: new Date(Date.now() - 1),
    })
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: provider,
      fetch,
    })

    await expect(
      client.transferTaskset({
        upload: tasksetUpload,
        idempotencyKey: "transfer-1",
        tasksetDigest,
      }),
    ).rejects.toMatchObject({ code: "authentication_failed" })
    expect(fetch).not.toHaveBeenCalled()
  })

  it("dispatches evaluation after credentials and releases the dispatch before the response", async () => {
    const events: string[] = []
    const provider = credentialProvider()
    provider.getCredential.mockImplementation(() => {
      events.push("credential")
      return Promise.resolve({ token: "runtime-secret", expiresAt: new Date(Date.now() + 60_000) })
    })
    const response = deferred<Response>()
    const dispatchFinished = deferred<void>()
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => {
      events.push("send")
      return response.promise
    })
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: provider,
      fetch,
    })

    const evaluation = client.evaluate({
      state: {},
      images: [],
      questions: {},
      idempotencyKey: "evaluation-1",
      dispatch: (send) => {
        events.push("dispatch-enter")
        const sent = send()
        events.push("dispatch-exit")
        dispatchFinished.resolve()
        return Promise.resolve(sent)
      },
    })

    try {
      await Promise.race([dispatchFinished.promise, evaluation])
      expect(events).toEqual(["credential", "dispatch-enter", "send", "dispatch-exit"])
    } finally {
      response.resolve(
        new Response(
          JSON.stringify({ candidateId: "candidate-1", promotionGeneration: 1, evaluations: [] }),
        ),
      )
    }
    await expect(evaluation).resolves.toMatchObject({ candidateId: "candidate-1", generation: 1 })
  })

  it("does not send an evaluation when dispatch denies authority", async () => {
    const denied = new Error("Repository administrator authority was revoked.")
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch,
    })

    await expect(
      client.evaluate({
        state: {},
        images: [],
        questions: {},
        idempotencyKey: "evaluation-1",
        dispatch: () => Promise.reject(denied),
      }),
    ).rejects.toBe(denied)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("submits the reserved credit limit with the bounded training job", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "job-1",
          state: "queued",
          tasksetDigest,
        }),
      ),
    )
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch,
    })

    await client.submitTraining({
      backend: "customer-gpu",
      maxUpdates: 8,
      maxSeconds: 300,
      maxCredits: "12.5",
      tasksetDigest,
      idempotencyKey: "training-1",
    })

    const [, init] = fetch.mock.calls[0]!
    if (typeof init?.body !== "string") throw new Error("Expected a JSON request body.")
    expect(init.body).toContain('"maxCredits":12.5')
    expect(init.body).toContain('"budgetMode":"hard"')
  })

  it("parses absolute, delta, and per-learning candidate metrics without changing values", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          manifest: {
            id: "candidate-1",
            tasksetDigest,
            productionEligible: true,
            usage: [
              {
                connector: "customer-gpu",
                kind: "training_credits",
                quantity: 123.45,
                unit: "credits",
                cost: 8.9,
                currency: "USD",
                source: "customer-runtime",
                metadata: {},
              },
            ],
          },
          evaluation: {
            baseline: {
              meanReward: 0.55,
              noul: {
                ece: 0.2,
                byRule: {
                  "learning-gain": { balancedAccuracy: 0.5 },
                  "learning-regression": { balancedAccuracy: 0.875 },
                },
              },
            },
            candidate: {
              meanReward: 0.7,
              noul: {
                ece: 0.12,
                byRule: {
                  "learning-gain": { balancedAccuracy: 0.75 },
                  "learning-regression": { balancedAccuracy: 0.625 },
                },
              },
            },
            evidence: {
              meanRewardDelta: 0.15,
              calibrationErrorDelta: -0.08,
            },
          },
        }),
      ),
    )
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch,
    })

    await expect(client.getCandidate("candidate-1")).resolves.toMatchObject({
      evidence: {
        baselineMeanReward: 0.55,
        candidateMeanReward: 0.7,
        meanRewardDelta: 0.15,
        baselineCalibrationError: 0.2,
        candidateCalibrationError: 0.12,
        calibrationErrorDelta: -0.08,
        learningMetrics: [
          {
            learningId: "learning-gain",
            baselineBalancedAccuracy: 0.5,
            candidateBalancedAccuracy: 0.75,
            delta: 0.25,
            direction: "gain",
          },
          {
            learningId: "learning-regression",
            baselineBalancedAccuracy: 0.875,
            candidateBalancedAccuracy: 0.625,
            delta: -0.25,
            direction: "regression",
          },
        ],
      },
      usage: [
        {
          connector: "customer-gpu",
          kind: "training_credits",
          quantity: 123.45,
          unit: "credits",
          cost: 8.9,
          currency: "USD",
          source: "customer-runtime",
          metadata: {},
        },
      ],
    })
  })

  it("rejects candidate evidence with missing absolute metrics instead of synthesizing them", async () => {
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            manifest: {
              id: "candidate-1",
              tasksetDigest,
              productionEligible: true,
            },
            evaluation: {
              baseline: {
                noul: { ece: 0.2, byRule: {} },
              },
              candidate: {
                meanReward: 0.7,
                noul: { ece: 0.12, byRule: {} },
              },
              evidence: {
                meanRewardDelta: 0.15,
                calibrationErrorDelta: -0.08,
              },
            },
          }),
        ),
      ),
    })

    await expect(client.getCandidate("candidate-1")).rejects.toMatchObject({
      code: "invalid_response",
    })
  })

  it.each([
    [401, "authentication_failed"],
    [409, "conflict"],
    [429, "rate_limited"],
    [503, "unavailable"],
  ] as const)("maps HTTP %s to the typed %s failure", async (status, code) => {
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: { code: "provider_code" } }), { status }),
        ),
    })

    await expect(client.getTrainingJob("job-1")).rejects.toMatchObject({
      name: "DecisionRuntimeError",
      code,
      message: "The decision runtime rejected the request (provider_code).",
    })
  })

  it("preserves the runtime deletion revocation code", async () => {
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: "deletion_revoked" } }), {
          status: 409,
        }),
      ),
    })

    await expect(client.getTrainingJob("job-1")).rejects.toMatchObject({
      name: "DecisionRuntimeError",
      code: "deletion_revoked",
    })
  })

  it("does not follow redirects for authenticated private requests", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response("", { status: 307, headers: { location: "http://other/" } }))
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test/prefix/",
      credentialProvider: credentialProvider(),
      fetch,
    })

    await expect(client.getTrainingJob("job-1")).rejects.toMatchObject({
      code: "runtime_failure",
    })
    expect(fetch.mock.calls[0]?.[1]?.redirect).toBe("manual")
  })

  it("classifies a non-JSON service error from its HTTP status", async () => {
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi.fn().mockResolvedValue(new Response("<html>down</html>", { status: 503 })),
    })

    await expect(client.getTrainingJob("job-1")).rejects.toMatchObject({
      code: "unavailable",
    })
  })

  it("maps a response stream failure to runtime unavailability", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.error(new Error("stream reset"))
      },
    })
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi.fn().mockResolvedValue(new Response(body)),
    })

    await expect(client.getTrainingJob("job-1")).rejects.toMatchObject({
      code: "unavailable",
    })
  })

  it("requires a generation in promotion mutation responses", async () => {
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({ candidateId: "candidate-1" }))),
    })

    await expect(
      client.promote({
        candidateId: "candidate-1",
        promotedBy: "mona",
        expectedGeneration: 0,
        idempotencyKey: "promote-1",
      }),
    ).rejects.toMatchObject({ code: "invalid_response" })
  })

  it("uses content-free disclosure and deletion receipt contracts", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              {
                id: "copy-1",
                runtimeCopyId: "copy-1",
                kind: "taskset",
                sourceTrainingExportId: "export-1",
                permittingGrantIds: ["grant-1"],
                tasksetDigest,
                useState: "active",
                storage: { connector: "local", reference: "taskset:1" },
                retention: { mode: "delete_on_withdrawal" },
              },
            ],
            nextCursor: null,
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "deletion-1",
            state: "pending",
            selectors: { grantId: "grant-1" },
            items: [],
            pendingItems: [
              {
                kind: "candidate",
                runtimeCopyId: "candidate-1",
                code: "delete_unavailable",
                retryable: true,
              },
            ],
            failures: [],
            revokedAt: "2026-11-19T18:00:00.000Z",
            updatedAt: "2026-11-19T18:00:00.000Z",
          }),
        ),
      )
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch,
    })

    await expect(
      client.listRuntimeCopies!({ selectors: { grantId: "grant-1" } }),
    ).resolves.toMatchObject({ items: [{ runtimeCopyId: "copy-1" }] })
    await expect(
      client.requestDeletion!({
        selectors: { grantId: "grant-1" },
        requestedBy: "mona",
        reason: "training consent withdrawn",
        idempotencyKey: "delete-grant-1",
      }),
    ).resolves.toMatchObject({
      id: "deletion-1",
      state: "pending",
      pendingItems: [{ retryable: true }],
    })
  })

  it("returns a typed invalid-response failure for malformed success data", async () => {
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi.fn().mockResolvedValue(new Response(JSON.stringify({ state: "running" }))),
    })

    await expect(client.getTrainingJob("job-1")).rejects.toMatchObject({
      name: "DecisionRuntimeError",
      code: "invalid_response",
    })
  })

  it("stops reading an unbounded response after two MiB", async () => {
    const client = createDecisionRuntimeClient({
      baseUrl: "https://runtime.example.test",
      credentialProvider: credentialProvider(),
      fetch: vi.fn().mockResolvedValue(new Response("x".repeat(2 * 1024 * 1024 + 1))),
    })

    await expect(client.getTrainingJob("job-1")).rejects.toMatchObject({
      code: "invalid_response",
      message: "The decision runtime returned an oversized response.",
    })
  })
})
