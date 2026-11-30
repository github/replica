import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, onTestFinished } from "vitest"

import type { LearningSettingsInput } from "@application/hub/learnings-contracts/types"
import { deferred } from "@/test/deferred"
import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace } from "./fixtures/authenticated-workspace"
import { renderHubFlow } from "./fixtures/render-hub-flow"

const repository = { id: "2001", nameWithOwner: "github/prototype", defaultBranch: "main" }
const settings = `/repositories/${repository.id}/learnings/settings`

function response(notes: boolean, reviewComments: boolean) {
  return Response.json({
    repository,
    notes: { allowed: notes, changedBy: null, changedAt: null },
    reviewComments: { allowed: reviewComments, changedBy: null, changedAt: null },
  })
}

describe("Learning settings", () => {
  it("saves each consent choice separately and shows the refreshed settings", async () => {
    let notesAllowed = false
    let commentsAllowed = true
    const changes: unknown[] = []
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository]),
      http.get(`/api${settings}`, () => response(notesAllowed, commentsAllowed)),
      http.patch(`/api${settings}`, async ({ request }) => {
        const change = (await request.json()) as LearningSettingsInput
        changes.push(change)
        notesAllowed = change.notes ?? notesAllowed
        commentsAllowed = change.reviewComments ?? commentsAllowed
        return response(notesAllowed, commentsAllowed)
      }),
    )
    const router = await renderHubFlow(api, settings)
    const notes = screen.getByRole("switch", { name: "Learn from Pick & Polish notes" })
    const comments = screen.getByRole("switch", { name: "Learn from review comments" })

    await router.settle(() => fireEvent.click(notes))
    expect(changes).toEqual([{ notes: true }])
    expect(notes).toBeChecked()
    expect(comments).toBeChecked()

    await router.settle(() => fireEvent.click(comments))
    expect(changes).toEqual([{ notes: true }, { reviewComments: false }])
    expect(notes).toBeChecked()
    expect(comments).not.toBeChecked()
  })

  it("blocks both switches during a save and restores the saved choices after failure", async () => {
    const pending = deferred()
    onTestFinished(() => pending.resolve())
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository]),
      http.get(`/api${settings}`, () => response(false, true)),
      http.patch(`/api${settings}`, async () => {
        await pending.promise
        return Response.json({ error: "Hub could not save this setting." }, { status: 503 })
      }),
    )
    const router = await renderHubFlow(api, settings)
    const notes = screen.getByRole("switch", { name: "Learn from Pick & Polish notes" })
    const comments = screen.getByRole("switch", { name: "Learn from review comments" })

    fireEvent.click(notes)
    await waitFor(() => expect(notes).toBeDisabled())
    expect(comments).toBeDisabled()
    await router.settle(() => pending.resolve())

    const page = within(screen.getByRole("region", { name: "Learning settings" }))
    expect(page.getByRole("alert")).toHaveTextContent("Hub could not save this setting.")
    expect(notes).not.toBeChecked()
    expect(comments).toBeChecked()
    expect(notes).toBeEnabled()
    expect(comments).toBeEnabled()
  })
})
