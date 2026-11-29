import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import type { PublicShareObjectReader, PublicShareObjectReadResult } from "../types"
import { createPublicShareStateReader } from "."

const start = Date.parse("2026-11-29T08:00:00.000Z")

function stored(value: unknown): PublicShareObjectReadResult {
  return { status: "ok", bytes: Buffer.from(JSON.stringify(value)) }
}

function policy(shareId: string, changes: Record<string, unknown> = {}) {
  return stored({
    version: 1,
    shareId,
    state: "active",
    expiresAt: new Date(start + 60_000).toISOString(),
    password: null,
    ...changes,
  })
}

// Returns an export storage reader for one share, with either object replaced.
function exportStorage(
  shareId: string,
  objects: { policy?: PublicShareObjectReadResult; manifest?: PublicShareObjectReadResult } = {},
): PublicShareObjectReader {
  const manifest = stored({
    version: 1,
    shareId,
    mount: "/previews/github/901/1201/",
    entry: "/",
    files: { "index.html": { sha256: "a".repeat(64), size: 12 } },
  })
  return (key) =>
    Promise.resolve(
      key.endsWith("policy.json")
        ? (objects.policy ?? policy(shareId))
        : (objects.manifest ?? manifest),
    )
}

describe("createPublicShareStateReader()", () => {
  it("shares one policy read between concurrent requests until the cache window ends", async () => {
    const shareId = randomUUID()
    let clock = start
    const storage = exportStorage(shareId)
    const readObject = vi.fn<PublicShareObjectReader>(async (key, maximumBytes, signal) => {
      const result = await storage(key, maximumBytes, signal)
      // A slow policy read must not extend the cache window.
      if (key.endsWith("policy.json")) clock += 500
      return result
    })
    const readShare = createPublicShareStateReader({
      readObject,
      policyCacheMilliseconds: 1_000,
      now: () => clock,
    })
    function policyReads() {
      return readObject.mock.calls.filter(([key]) => key === `shares/${shareId}/policy.json`).length
    }

    const states = await Promise.all([readShare(shareId), readShare(shareId), readShare(shareId)])
    expect(states.map(({ status }) => status)).toEqual(["active", "active", "active"])
    expect(policyReads()).toBe(1)

    clock = start + 999
    await readShare(shareId)
    expect(policyReads()).toBe(1)

    clock = start + 1_000
    await readShare(shareId)
    expect(policyReads()).toBe(2)
  })

  it.each<[string, (shareId: string) => PublicShareObjectReadResult]>([
    ["a missing policy", () => ({ status: "not-found" })],
    ["a revoked policy", (shareId) => policy(shareId, { state: "revoked" })],
    [
      "a policy that expires now",
      (shareId) => policy(shareId, { expiresAt: new Date(start).toISOString() }),
    ],
  ])("treats %s as an inactive link", async (_name, policyFor) => {
    const shareId = randomUUID()
    const readShare = createPublicShareStateReader({
      readObject: exportStorage(shareId, { policy: policyFor(shareId) }),
      now: () => start,
    })

    await expect(readShare(shareId)).resolves.toEqual({ status: "inactive" })
  })

  it.each<[string, Parameters<typeof exportStorage>[1]]>([
    ["unavailable policy storage", { policy: { status: "unavailable" } }],
    ["a policy that isn't JSON", { policy: { status: "ok", bytes: Buffer.from("{") } }],
    ["a policy for another share", { policy: policy(randomUUID()) }],
    ["an active policy without its manifest", { manifest: { status: "not-found" } }],
  ])("treats %s as temporarily unavailable", async (_name, objects) => {
    const shareId = randomUUID()
    const readShare = createPublicShareStateReader({
      readObject: exportStorage(shareId, objects),
      now: () => start,
    })

    await expect(readShare(shareId)).resolves.toEqual({ status: "unavailable" })
  })

  it.each([
    ["expires", 60_000, {}],
    ["is revoked after its cached policy goes stale", 5_000, { state: "revoked" }],
  ])(
    "treats a link that %s while its manifest loads as inactive",
    async (_name, delay, changes) => {
      const shareId = randomUUID()
      let clock = start
      let storedPolicy = policy(shareId)
      const storage = exportStorage(shareId)
      const readShare = createPublicShareStateReader({
        readObject: async (key, maximumBytes, signal) => {
          if (key.endsWith("policy.json")) return storedPolicy
          const manifest = await storage(key, maximumBytes, signal)
          clock += delay
          storedPolicy = policy(shareId, changes)
          return manifest
        },
        policyCacheMilliseconds: 5_000,
        now: () => clock,
      })

      await expect(readShare(shareId)).resolves.toEqual({ status: "inactive" })
    },
  )

  it("reads within the shared byte allowance and is unavailable when it is full", async () => {
    const shareId = randomUUID()
    const held = new Set<object>()
    const reserve = vi.fn<(byteLength: number) => (() => void) | null>(() => {
      const reservation = {}
      held.add(reservation)
      return () => void held.delete(reservation)
    })
    const readObject = vi.fn(exportStorage(shareId))

    await expect(
      createPublicShareStateReader({ readObject, reserve, now: () => start })(shareId),
    ).resolves.toMatchObject({ status: "active" })
    expect(reserve.mock.calls.map(([byteLength]) => byteLength)).toEqual([
      expect.any(Number),
      expect.any(Number),
    ])
    reserve.mock.calls.forEach(([byteLength], index) =>
      expect(byteLength).toBeGreaterThanOrEqual(readObject.mock.calls[index]![1]),
    )
    expect(held.size).toBe(0)

    readObject.mockClear()
    await expect(
      createPublicShareStateReader({ readObject, reserve: () => null, now: () => start })(shareId),
    ).resolves.toEqual({ status: "unavailable" })
    expect(readObject).not.toHaveBeenCalled()
  })

  it("treats a storage read that throws as temporarily unavailable", async () => {
    const readShare = createPublicShareStateReader({
      readObject: () => Promise.reject(new Error("Storage timed out.")),
    })

    await expect(readShare(randomUUID())).resolves.toEqual({ status: "unavailable" })
  })
})
