import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { openBrowser } from "./index.mjs"

describe("openBrowser()", () => {
  it("passes the entire browser preview link as one URL argument", async () => {
    const target = new URL("http://127.0.0.1:4321/settings?view=compact#details")
    target.searchParams.set("rc.page.title", JSON.stringify("A & B #100%"))
    const wrapper = new URL("http://127.0.0.1:54321/browser?document=browser-only")
    wrapper.searchParams.set("url", target.href)
    const url = wrapper.href
    for (const [platform, command, args] of [
      ["darwin", "open", [url]],
      ["win32", "rundll32", ["url.dll,FileProtocolHandler", url]],
      ["linux", "xdg-open", [url]],
    ]) {
      let calls = 0
      const result = await openBrowser(url, {
        platform,
        run: async (actualCommand, actualArgs) => {
          calls += 1
          assert.equal(actualCommand, command)
          assert.deepEqual(actualArgs, args)
          return { ok: true, stdout: "" }
        },
      })
      assert.equal(calls, 1)
      assert.equal(result.ok, true)
    }
  })

  it("reports browser launch failure and rejects unsafe URLs before launching", async () => {
    const failure = { ok: false, error: "No browser available." }
    assert.deepEqual(
      await openBrowser("https://hub.example.com/canvas/pair/ABCD", {
        run: async () => failure,
      }),
      failure,
    )
    async function rejectLaunch() {
      assert.fail("Invalid URLs must not reach the browser launcher.")
    }
    await assert.rejects(
      openBrowser("file:///preview.html", { run: rejectLaunch }),
      /HTTP or HTTPS/,
    )
    await assert.rejects(
      openBrowser("https://user:password@hub.example.com", { run: rejectLaunch }),
      /without credentials/,
    )
  })
})
