import { describe, expect, it } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"
import { ApiContractError } from "../api-contract-error"
import { ApiRequestError } from "../api-request-error"
import { getCurrentHubSession } from "."

describe("getCurrentHubSession()", () => {
  it("reports an ended session as an HTTP 401 request error", async () => {
    const url = new URL("https://hub.example.test/settings/administrators")
    stubHubFetch(
      http.get("https://hub.example.test/api/auth/session", () =>
        Response.json({ authenticated: false }, { status: 401 }),
      ),
    )

    const result = getCurrentHubSession(new Request(url))

    await expect(result).rejects.toBeInstanceOf(ApiRequestError)
    await expect(result).rejects.toMatchObject({ status: 401, message: "Sign in to continue." })
  })

  it.each([
    ["a non-JSON body", () => new Response("<html>Proxy error</html>", { status: 401 })],
    ["an unrecognized JSON body", () => Response.json({ message: "Denied" }, { status: 401 })],
  ])("keeps a 401 with %s as an API contract failure", async (_label, response) => {
    const url = new URL("https://hub.example.test/settings/administrators")
    stubHubFetch(http.get("https://hub.example.test/api/auth/session", response))

    await expect(getCurrentHubSession(new Request(url))).rejects.toBeInstanceOf(ApiContractError)
  })
})
