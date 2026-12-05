import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { runInNewContext } from "node:vm"

import { renderCanvasHtml } from "./index.mjs"

describe("renderCanvasHtml()", () => {
  it("bootstraps Notes for the host platform and only shows explicit thread samples", () => {
    for (const enabled of [undefined, false, true]) {
      const html = renderCanvasHtml(
        {
          name: "Sample",
          normalizedUrl: "http://localhost:5173/",
          improvementThreadsSample: enabled,
        },
        "local-token",
      )
      const script = [...html.matchAll(/<script>([\s\S]*?)<\/script\s*>/gi)][0][1]
      const window = {}
      runInNewContext(script, { window })
      assert.equal(window.__REPLICA_CANVAS__.improvementThreadsSample, enabled ? true : undefined)
      assert.equal(window.__REPLICA_CANVAS__.pickAndPolish, true)
      assert.equal(window.__REPLICA_CANVAS__.slowIdleNotesPolling, process.platform === "win32")
    }
  })
})
