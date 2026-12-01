import { fireEvent, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { renderHubFlow } from "./fixtures/render-hub-flow"

describe("Agent approval", () => {
  it("shows the current account and requires a new decision after an account switch", async () => {
    const id = "7c9e6679-7425-40de-944b-e07fc1f90ae7"
    const authorization = `/api/agent-connections/authorizations/${id}`
    let account = { signedInAs: "octocat", session: "original-session" }
    const decisions: unknown[] = []
    const api = stubHubFetch(
      http.get(authorization, () =>
        Response.json({
          agent: "Local MCP client",
          redirectUri: "http://127.0.0.1:8123/callback",
          expiresAt: "2026-11-30T12:05:00Z",
          ...account,
        }),
      ),
      http.post(`${authorization}/approve`, async ({ request }) => {
        decisions.push(await request.json())
        return Response.json({ error: "The signed-in account changed." }, { status: 409 })
      }),
    )
    const router = await renderHubFlow(api, `/agents/approve/${id}`)
    expect(screen.getByText("@octocat")).toBeVisible()

    account = { signedInAs: "mona", session: "current-session" }
    await router.settle(() =>
      fireEvent.click(screen.getByRole("button", { name: "Approve access" })),
    )

    expect(decisions).toEqual([{ session: "original-session" }])
    expect(screen.getByText("@mona")).toBeVisible()
    expect(screen.getByText(/submit Pick & Polish notes/i)).toHaveTextContent(
      /only for repositories where an administrator has allowed note storage/i,
    )
    const approve = screen.getByRole<HTMLButtonElement>("button", { name: "Approve access" })
    expect(new FormData(approve.form!).get("session")).toBe("current-session")
  })
})
