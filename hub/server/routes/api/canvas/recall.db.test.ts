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
