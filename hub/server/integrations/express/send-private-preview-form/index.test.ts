import { runInNewContext } from "node:vm"
import type { Response } from "express"
import { describe, expect, it, vi } from "vitest"

import { sendPrivatePreviewForm } from "./index.ts"

describe("sendPrivatePreviewForm()", () => {
  it("carries the page fragment to the next handoff step so the final redirect keeps it", () => {
    let html = ""
    const response = {
      setHeader: vi.fn(),
      type: () => ({ send: (body: string) => (html = body) }),
    } as unknown as Response
    sendPrivatePreviewForm(response, "https://hub.example.com", "/return", { resume: "state" })
    const script = html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)![1]!
    const form = { action: "https://hub.example.com/return", submit: vi.fn() }

    runInNewContext(script, { document: { forms: [form] }, location: { hash: "#/activity" } })

    expect(html).toContain('<input type="hidden" name="resume" value="state">')
    expect(form.action).toBe("https://hub.example.com/return#/activity")
    expect(form.submit).toHaveBeenCalledOnce()
  })
})
