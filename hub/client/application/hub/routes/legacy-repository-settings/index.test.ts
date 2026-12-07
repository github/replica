import { describe, expect, it, vi } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { clientLoader } from "."

describe("legacy repository settings clientLoader()", () => {
  it("redirects an uppercase UUID to the matching repository and preserves other URL context", async () => {
    const repositoryId = "abcdef01-abcd-4abc-8abc-abcdef012345"
    const requested = repositoryId.toUpperCase()
    const readWorkspace = vi.fn()
    stubHubFetch(
      http.get("https://hub.example.test/api/workspace", ({ request }) => {
        readWorkspace(new URL(request.url).searchParams)
        return Response.json({
          viewer: { id: "octocat", login: "octocat", name: null, avatarUrl: null },
          repositories: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              nameWithOwner: "github/other",
              defaultBranch: "main",
            },
            { id: repositoryId, nameWithOwner: "github/prototype", defaultBranch: "main" },
          ],
        })
      }),
    )
    const request = new Request(
      `https://hub.example.test/settings/analytics?repositoryId=${requested}&period=month#activity`,
    )

    const response: unknown = await clientLoader({
      request,
      params: { section: "analytics" },
    }).catch((error: unknown) => error)

    expect(response).toBeInstanceOf(Response)
    expect(response).toMatchObject({ status: 302 })
    expect((response as Response).headers.get("Location")).toBe(
      `/repositories/${repositoryId}/analytics?period=month#activity`,
    )
    expect(readWorkspace).toHaveBeenCalledTimes(1)
  })
})
