import { render, screen, waitFor } from "@testing-library/react"
import { createMemoryRouter, RouterProvider } from "react-router"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"
import type { WorkspaceResponse } from "@application/hub/contracts/types"

import { useWorkspaceRepositoryPermissions } from "."

describe("useWorkspaceRepositoryPermissions()", () => {
  it.each(["uppercase", "unmatched", "default"] as const)(
    "checks only the selected repository for an %s request",
    async (selection) => {
      const firstId = "11111111-1111-4111-8111-111111111111"
      const selectedId = "abcdef01-abcd-4abc-8abc-abcdef012345"
      const missingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
      const workspace: WorkspaceResponse = {
        viewer: { id: "octocat", login: "octocat", name: null, avatarUrl: null },
        repositoryPermissionsAvailable: true,
        repositories: [firstId, selectedId].map((id) => ({
          id,
          nameWithOwner: id === firstId ? "github/first" : "github/selected",
          defaultBranch: "main",
          capabilities: {
            reviewPrototypes: false,
            manageSharing: false,
            administerRepository: false,
            manageAnalytics: false,
            managePrototypeListings: false,
          },
        })),
      }
      const requested =
        selection === "uppercase"
          ? selectedId.toUpperCase()
          : selection === "unmatched"
            ? missingId
            : null
      const requests = vi.fn()
      const api = stubHubFetch(
        http.get("/api/workspace", ({ request }) => {
          const checked = new URL(request.url).searchParams.get("repositoryId")
          requests(checked)
          return Response.json({
            ...workspace,
            repositories: workspace.repositories.map((repository) => ({
              ...repository,
              capabilities: {
                ...repository.capabilities,
                administerRepository: true,
                manageAnalytics: true,
                managePrototypeListings: true,
              },
            })),
          })
        }),
      )
      function Permissions() {
        const result = useWorkspaceRepositoryPermissions(workspace, requested)
        return (
          <output aria-label="Repository permissions">
            {JSON.stringify(
              result.workspace.repositories.map(({ id, capabilities }) => ({
                id,
                allowed: capabilities?.administerRepository,
              })),
            )}
          </output>
        )
      }
      const router = createMemoryRouter([{ path: "/", Component: Permissions }])
      onTestFinished(() => router.dispose())
      render(<RouterProvider router={router} />)

      const expectedId = selection === "uppercase" ? selectedId : firstId
      if (selection === "unmatched") {
        expect(api.requests).toHaveLength(0)
        expect(JSON.parse(screen.getByLabelText("Repository permissions").textContent)).toEqual([
          { id: firstId, allowed: false },
          { id: selectedId, allowed: false },
        ])
      } else {
        await waitFor(() => {
          expect(JSON.parse(screen.getByLabelText("Repository permissions").textContent)).toEqual(
            [firstId, selectedId].map((id) => ({ id, allowed: id === expectedId })),
          )
        })
        expect(requests).toHaveBeenCalledExactlyOnceWith(expectedId)
      }
    },
  )
})
