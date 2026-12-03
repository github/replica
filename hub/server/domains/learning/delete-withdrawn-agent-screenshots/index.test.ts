import { expect, it, vi } from "vitest"

import { deleteWithdrawnAgentScreenshots } from "."

it("deletes each withdrawn screenshot's bytes before its record", async () => {
  const steps: string[] = []
  const list = vi
    .fn()
    .mockResolvedValueOnce([{ id: "shot-1", storageKey: "agent-screenshots/1.png" }])
    .mockResolvedValueOnce([])

  await deleteWithdrawnAgentScreenshots({
    activeGrantId: () => Promise.resolve(null),
    deleteRecord: (id) => Promise.resolve(steps.push(`record ${id}`)),
    grantId: "grant-1",
    list,
    storage: {
      delete: (key) => {
        steps.push(`bytes ${key}`)
        return Promise.resolve({ status: "ok" })
      },
    },
  })

  expect(steps).toEqual(["bytes agent-screenshots/1.png", "record shot-1"])
})

it("keeps screenshots taken under the grant the repository allows now", async () => {
  const list = vi.fn()

  await deleteWithdrawnAgentScreenshots({
    activeGrantId: () => Promise.resolve("grant-1"),
    deleteRecord: vi.fn(),
    grantId: "grant-1",
    list,
    storage: { delete: vi.fn() },
  })

  expect(list).not.toHaveBeenCalled()
})

it("keeps the record for a retry when storage cannot delete the bytes", async () => {
  const deleteRecord = vi.fn()

  const deletion = deleteWithdrawnAgentScreenshots({
    activeGrantId: () => Promise.resolve(null),
    deleteRecord,
    grantId: "grant-1",
    list: () => Promise.resolve([{ id: "shot-1", storageKey: "agent-screenshots/1.png" }]),
    storage: { delete: () => Promise.resolve({ status: "unavailable" }) },
  })

  await expect(deletion).rejects.toThrow("could not delete")
  expect(deleteRecord).not.toHaveBeenCalled()
})

it("fails explicitly when deleting records stops making progress", async () => {
  const first = { id: "shot-1", storageKey: "agent-screenshots/1.png" }
  const remaining = { id: "shot-2", storageKey: "agent-screenshots/2.png" }
  const list = vi
    .fn()
    .mockResolvedValueOnce([first, remaining])
    .mockResolvedValueOnce([remaining])
    .mockResolvedValueOnce([remaining])
    .mockRejectedValue(new Error("The test stopped an unbounded deletion loop."))

  await expect(
    deleteWithdrawnAgentScreenshots({
      activeGrantId: () => Promise.resolve(null),
      deleteRecord: () => Promise.resolve({ count: 0 }),
      grantId: "grant-1",
      list,
      storage: { delete: () => Promise.resolve({ status: "not-found" }) },
    }),
  ).rejects.toThrow(/progress/i)
  expect(list.mock.calls.length).toBeLessThanOrEqual(3)
})

it("finishes when the last allowed batch removes the final screenshot", async () => {
  let listed = 0
  const list = vi.fn(() =>
    Promise.resolve(
      listed < 1_000
        ? [{ id: `shot-${++listed}`, storageKey: `agent-screenshots/${listed}.png` }]
        : [],
    ),
  )

  await expect(
    deleteWithdrawnAgentScreenshots({
      activeGrantId: () => Promise.resolve(null),
      deleteRecord: () => Promise.resolve({ count: 1 }),
      grantId: "grant-1",
      list,
      storage: { delete: () => Promise.resolve({ status: "ok" }) },
    }),
  ).resolves.toBeUndefined()
  expect(list).toHaveBeenCalledTimes(1_001)
})
