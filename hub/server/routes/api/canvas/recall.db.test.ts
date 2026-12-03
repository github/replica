import { expect, it } from "vitest"

import { withCanvas } from "../../../../test/canvas/with-canvas"

it("reports learnings as off for a repository without Hub-hosted learnings", async () => {
  await withCanvas(async ({ raw }) => {
    const recalled = await raw("/api/canvas/learnings/recall", { method: "POST" })
    expect(recalled.status).toBe(404)
    expect(await recalled.json()).toMatchObject({ code: "learnings_off" })
    const forged = await raw("/api/canvas/learnings/recall", {
      method: "POST",
      headers: { Authorization: "Bearer rp_forged" },
    })
    expect(forged.status).toBe(401)
  })
}, 30_000)

it("limits recalls for each connection", async () => {
  await withCanvas(async ({ raw }) => {
    for (let index = 1; index < 30; index += 1) {
      await raw("/api/canvas/learnings/recall", { method: "POST" })
    }
    const limited = await raw("/api/canvas/learnings/recall", { method: "POST" })
    expect(limited.status).toBe(404)
    const over = await raw("/api/canvas/learnings/recall", { method: "POST" })
    expect(over.status).toBe(429)
    expect(await over.json()).toMatchObject({ code: "rate_limited" })
  })
}, 30_000)
