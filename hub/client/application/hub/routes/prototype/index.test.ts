import { describe, expect, it, vi } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"
import { clientAction, clientLoader } from "."

describe("prototype route", () => {
  it("rejects an invalid prototype ID before making a request", async () => {
    const send = vi.fn()
    vi.stubGlobal("fetch", send)
    const request = new Request(
      new URL("/repositories/2001/prototypes/bad", window.location.origin),
    )

    await expect(
      clientLoader({ request, params: { repositoryId: "2001", prototypeId: "bad" } }),
    ).rejects.toMatchObject({ status: 400 })
    expect(send).not.toHaveBeenCalled()
  })

  it("does not confirm a save when the API returns an invalid success response", async () => {
    const url = new URL("/api/repositories/2001/prototypes/1", window.location.origin)
    const respond = vi.fn(() => Response.json({ unexpected: "Not a prototype response." }))
    stubHubFetch(http.patch(url.href, respond))
    const request = new Request(
      new URL("/repositories/2001/prototypes/1", window.location.origin),
      {
        method: "POST",
        body: new URLSearchParams({
          name: "Welcome revised",
          description: "A revised welcome flow.",
        }),
      },
    )

    const result = await clientAction({
      request,
      params: { repositoryId: "2001", prototypeId: "1" },
    })

    expect(respond).toHaveBeenCalledOnce()
    expect(result.data.saved).toBe(false)
    expect(result.data.saved ? null : result.data.error).toMatch(/\S/)
    expect(result.init?.status).toBe(502)
  })

  it("returns to the repository gallery after deleting the prototype", async () => {
    const url = new URL("/api/repositories/2001/prototype-management/1", window.location.origin)
    const respond = vi.fn(() => Response.json({ notice: "Deleted Welcome and its branch." }))
    stubHubFetch(http.delete(url.href, respond))
    const request = new Request(
      new URL("/repositories/2001/prototypes/1", window.location.origin),
      { method: "DELETE" },
    )

    const redirect = await clientAction({
      request,
      params: { repositoryId: "2001", prototypeId: "1" },
    }).catch((error: unknown) => error)

    expect(respond).toHaveBeenCalledOnce()
    expect(redirect).toBeInstanceOf(Response)
    expect((redirect as Response).headers.get("Location")).toBe("/repositories/2001")
  })

  it("shows the listing warning after a deletion whose share link revocation is pending", async () => {
    const url = new URL("/api/repositories/2001/prototype-management/1", window.location.origin)
    stubHubFetch(
      http.delete(url.href, () =>
        Response.json({ notice: "Deleted Welcome and its branch.", revocationPending: true }),
      ),
    )
    const request = new Request(
      new URL("/repositories/2001/prototypes/1", window.location.origin),
      { method: "DELETE" },
    )

    const redirect = await clientAction({
      request,
      params: { repositoryId: "2001", prototypeId: "1" },
    }).catch((error: unknown) => error)

    expect((redirect as Response).headers.get("Location")).toBe(
      "/repositories/2001/prototypes/manage?revocation=pending",
    )
  })

  it("keeps the prototype page and its message when Hub refuses the deletion", async () => {
    const url = new URL("/api/repositories/2001/prototype-management/1", window.location.origin)
    stubHubFetch(
      http.delete(url.href, () =>
        Response.json({ error: "GitHub refused: protected branch." }, { status: 409 }),
      ),
    )
    const request = new Request(
      new URL("/repositories/2001/prototypes/1", window.location.origin),
      { method: "DELETE" },
    )

    const result = await clientAction({
      request,
      params: { repositoryId: "2001", prototypeId: "1" },
    })

    expect(result.data).toEqual({ saved: false, error: "GitHub refused: protected branch." })
    expect(result.init?.status).toBe(409)
  })
})
