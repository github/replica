import { fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace } from "./fixtures/authenticated-workspace"
import { renderHubFlow } from "./fixtures/render-hub-flow"

const repository = {
  id: "11111111-1111-4111-8111-111111111111",
  nameWithOwner: "team/alpha",
  defaultBranch: "main",
}

describe("Prototype publishing settings", () => {
  it("saves one repository's switch and shows the reloaded position", async () => {
    let enabled = false
    const changes: unknown[] = []
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository], { administerHub: true }),
      http.get("/api/settings/prototype-publishing", () =>
        Response.json({
          canAdminister: true,
          available: true,
          repositories: [
            {
              id: repository.id,
              nameWithOwner: repository.nameWithOwner,
              enabled,
              lastPublishedAt: null,
            },
          ],
        }),
      ),
      http.patch(`/api/settings/prototype-publishing/${repository.id}`, async ({ request }) => {
        changes.push(await request.json())
        enabled = true
        return Response.json({ notice: "Publishing is on." })
      }),
    )
    const router = await renderHubFlow(api, "/settings/publishing")
    const toggle = screen.getByRole("switch", { name: "Publish Builds from team/alpha" })
    expect(toggle).not.toBeChecked()

    fireEvent.click(toggle)
    await waitFor(() => expect(changes).toEqual([{ enabled: true }]))
    await router.settle()

    expect(await screen.findByText("Publishing is on.")).toBeVisible()
    expect(screen.getByRole("switch", { name: "Publish Builds from team/alpha" })).toBeChecked()
  })
})
