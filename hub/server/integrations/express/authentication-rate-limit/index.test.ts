import type { Request, Response } from "express"
import { describe, expect, it, vi } from "vitest"

import { rateLimit } from "."

describe("rateLimit()", () => {
  it("logs the limited operation when its denial audit fails", async () => {
    const error = vi.fn()
    const request = { ip: "203.0.113.10", log: { error } } as unknown as Request
    const json = vi.fn()
    const status = vi.fn(() => ({ json }))
    const response = { status } as unknown as Response
    const next = vi.fn()
    const handler = rateLimit(
      { checkRateLimit: () => Promise.resolve({ allowed: false, auditFailed: true }) },
      "callback",
    )

    await handler(request, response, next)

    expect(status).toHaveBeenCalledWith(429)
    expect(next).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledExactlyOnceWith(
      { operation: "callback" },
      "Authentication rate-limit denial audit failed",
    )
  })
})
