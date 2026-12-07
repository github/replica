import { describe, expect, it, vi } from "vitest"

import { request } from "."

describe("request()", () => {
  it.each([
    ["/api/improvement-notes", undefined, /load your notes/i],
    ["/api/improvement-notes", "POST", /save changes to your notes/i],
    ["/api/hub/comments/12/replies", "POST", /save your reply/i],
    ["/api/hub/share-links/create", "POST", /create a public share link/i],
  ])(
    "identifies the failed action when a connection fails: %s %s",
    async (path, method, action) => {
      const cause = new TypeError("Load failed")
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(cause))

      const pending = request(path, "local", { method })
      await expect(pending).rejects.toThrow(action)
      await expect(pending).rejects.toHaveProperty("cause", cause)
      await expect(pending).rejects.toThrow(/extension.*reopen/i)
    },
  )

  it("replaces a generic server failure but retains its recovery metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: "Load failed", code: "share_delivery_unknown" }, { status: 502 }),
        ),
    )

    const pending = request("/api/hub/share-links/create", "local", {
      method: "POST",
    })
    await expect(pending).rejects.toThrow(/create a public share link.*HTTP 502/i)
    await expect(pending).rejects.toMatchObject({
      code: "share_delivery_unknown",
      statusCode: 502,
    })
  })

  it("rejects an unreadable success response instead of returning an error as data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("<html>Unavailable</html>"))),
    )

    await expect(request("/api/hub/status", "local")).rejects.toThrow(
      /check the Hub connection.*invalid response/i,
    )
    await expect(
      request("/api/hub/share-links/create", "local", { method: "POST" }),
    ).rejects.not.toHaveProperty("statusCode")
  })

  it("identifies an HTTP failure without server details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Unavailable", { status: 503 })))

    const pending = request("/api/improvement-notes", "local")
    await expect(pending).rejects.toThrow(/load your notes.*HTTP 503/i)
    await expect(pending).rejects.toHaveProperty("statusCode", 503)
  })

  it("sends the canvas token and returns a successful response", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ name: "Demo" }),
    })
    vi.stubGlobal("fetch", fetchMock)

    await expect(request<{ name: string }>("/api/state", "local-token")).resolves.toEqual({
      name: "Demo",
    })
    expect(fetchMock).toHaveBeenCalledWith("/api/state", {
      headers: {
        "Content-Type": "application/json",
        "X-Replica-Canvas-Token": "local-token",
      },
    })
  })

  it("reports the extension error without turning it into a successful response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: "Invalid canvas request token." }),
      }),
    )

    await expect(request("/api/refresh", "expired", { method: "POST" })).rejects.toThrow(
      "Invalid canvas request token.",
    )
  })
  it("preserves sharing error codes and status for explicit recovery", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: () => Promise.resolve({ error: "Delivery unknown.", code: "share_delivery_unknown" }),
      }),
    )
    await expect(
      request("/api/hub/share-links/create", "local", { method: "POST" }),
    ).rejects.toMatchObject({
      message: "Delivery unknown.",
      code: "share_delivery_unknown",
      statusCode: 502,
    })
  })
})
