import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, onTestFinished } from "vitest"

import type { LearningSettingsInput } from "@application/hub/learnings-contracts/types"
import { deferred } from "@/test/deferred"
import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace } from "./fixtures/authenticated-workspace"
import { renderHubFlow } from "./fixtures/render-hub-flow"

const repository = { id: "2001", nameWithOwner: "github/prototype", defaultBranch: "main" }
const settings = `/repositories/${repository.id}/learnings/settings`

function response(notes: boolean, reviewComments: boolean, reading = false) {
  return Response.json({
    repository,
    ...(reading
      ? {
          enabled: false,
          monthlyBudgetCredits: "100",
          usedCredits: "4",
          screenshots: { allowed: false, changedBy: null, changedAt: null },
          permissions: { changeRepository: true, changeBudget: true },
        }
      : {}),
    notes: { allowed: notes, changedBy: null, changedAt: null },
    reviewComments: { allowed: reviewComments, changedBy: null, changedAt: null },
  })
}

describe("Learning settings", () => {
  it("opens settings for a repository whose identifier is written in uppercase", async () => {
    const uuid = { ...repository, id: "0f8fad5b-d9cb-469f-a165-70867728950e" }
    const api = stubHubFetch(
      ...authenticatedWorkspace([uuid]),
      http.get(`/api/repositories/${uuid.id}/learnings/evaluations`, async () =>
        Response.json({ ...(await response(true, false, true).json()), repository: uuid }),
      ),
    )
    await renderHubFlow(api, `/repositories/${uuid.id.toUpperCase()}/learnings/settings`)

    expect(screen.getByRole("button", { name: "Learn from Pick & polish notes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
  })

  it("shows the agent connection command for a repository whose identifier is written in uppercase", async () => {
    const uuid = { ...repository, id: "0f8fad5b-d9cb-469f-a165-70867728950e" }
    const api = stubHubFetch(
      ...authenticatedWorkspace([uuid]),
      http.get("/api/agent-connections", () => Response.json({ connections: [] })),
    )
    await renderHubFlow(api, `/repositories/${uuid.id.toUpperCase()}/learnings/agents`)

    expect(await screen.findByText(new RegExp(`/mcp/repositories/${uuid.id}"`))).toBeVisible()
  })

  it("saves each consent choice separately and shows the refreshed settings", async () => {
    let notesAllowed = false
    let commentsAllowed = true
    const changes: unknown[] = []
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository]),
      http.get(`/api/repositories/${repository.id}/learnings/evaluations`, () =>
        response(notesAllowed, commentsAllowed, true),
      ),
      http.patch(`/api${settings}`, async ({ request }) => {
        const change = (await request.json()) as LearningSettingsInput
        changes.push(change)
        notesAllowed = change.notes ?? notesAllowed
        commentsAllowed = change.reviewComments ?? commentsAllowed
        return response(notesAllowed, commentsAllowed)
      }),
    )
    const router = await renderHubFlow(api, settings)
    const header = screen
      .getByRole("heading", { name: "Learning settings", level: 1 })
      .closest("header")!
    expect(header).toHaveClass("repository-page-header")
    expect(within(header).getByRole("link", { name: "Back to learnings" })).toHaveAttribute(
      "href",
      `/repositories/${repository.id}/learnings`,
    )
    const notes = screen.getByRole("button", { name: "Learn from Pick & polish notes" })
    const comments = screen.getByRole("button", { name: "Learn from review comments" })

    await router.settle(() => fireEvent.click(notes))
    expect(changes).toEqual([{ notes: true }])
    expect(notes).toHaveAttribute("aria-pressed", "true")
    expect(comments).toHaveAttribute("aria-pressed", "true")

    await router.settle(() => fireEvent.click(comments))
    expect(changes).toEqual([{ notes: true }, { reviewComments: false }])
    expect(notes).toHaveAttribute("aria-pressed", "true")
    expect(comments).toHaveAttribute("aria-pressed", "false")
  })

  it("saves a Hub budget without allowing that administrator to change repository consent", async () => {
    const changes: unknown[] = []
    let budget = "100"
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository]),
      http.get(`/api/repositories/${repository.id}/learnings/evaluations`, () =>
        Response.json({
          repository,
          monthlyBudgetCredits: budget,
          usedCredits: "4",
          permissions: { changeRepository: false, changeBudget: true },
        }),
      ),
      http.patch("/api/learnings/evaluation-budget", async ({ request }) => {
        const change = (await request.json()) as { monthlyBudgetCredits: string }
        changes.push(change)
        budget = change.monthlyBudgetCredits
        return Response.json({ notice: "Budget saved." })
      }),
    )
    const router = await renderHubFlow(api, `/repositories/${repository.id}/learnings/evaluations`)
    expect(
      screen.queryByRole("button", { name: "Learn from Pick & polish notes" }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Learn from review comments" }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Review comments" })).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Pick & polish notes" })).not.toBeInTheDocument()
    const budgetInput = screen.getByLabelText("Shared Hub budget", { selector: "input" })
    fireEvent.change(budgetInput, { target: { value: "" } })
    await router.settle(() => fireEvent.click(screen.getByRole("button", { name: "Save" })))
    expect(changes).toEqual([])
    fireEvent.change(budgetInput, {
      target: { value: "0.000000001" },
    })
    await router.settle(() => fireEvent.click(screen.getByRole("button", { name: "Save" })))
    expect(changes).toEqual([{ monthlyBudgetCredits: "0.000000001" }])
    expect(screen.getByText("Budget saved.")).toBeInTheDocument()
  })

  it("lets a repository administrator enable evaluations before allowing screenshots", async () => {
    let enabled = false
    let screenshots = false
    const endpoint = `/api/repositories/${repository.id}/learnings/evaluations`
    const changes: unknown[] = []
    const router = await renderHubFlow(
      stubHubFetch(
        ...authenticatedWorkspace([repository]),
        http.get(endpoint, async () =>
          Response.json({
            ...(await response(false, false, true).json()),
            enabled,
            screenshots: { allowed: screenshots, changedBy: null, changedAt: null },
            permissions: { changeRepository: true, changeBudget: false },
          }),
        ),
        http.patch(endpoint, async ({ request }) => {
          const change = (await request.json()) as { enabled?: boolean; screenshots?: boolean }
          changes.push(change)
          enabled = change.enabled ?? enabled
          screenshots = enabled && (change.screenshots ?? screenshots)
          return Response.json({ notice: "Learning settings saved." })
        }),
      ),
      settings,
    )
    const evaluate = screen.getByRole("button", { name: `Evaluate ${repository.nameWithOwner}` })
    const images = screen.getByRole("button", { name: "Allow screenshots" })
    expect(screen.queryByRole("textbox", { name: "Shared Hub budget" })).not.toBeInTheDocument()
    expect(images).toHaveAttribute("aria-disabled", "true")
    await router.settle(() => fireEvent.click(evaluate))
    await router.settle(() => fireEvent.click(images))
    expect(images).toHaveAttribute("aria-pressed", "true")
    await router.settle(() => fireEvent.click(evaluate))
    expect(images).toHaveAttribute("aria-disabled", "true")
    expect(images).toHaveAttribute("aria-pressed", "false")
    expect(changes).toEqual([{ enabled: true }, { screenshots: true }, { enabled: false }])
  })

  it("blocks both switches during a save and restores the saved choices after failure", async () => {
    const pending = deferred()
    onTestFinished(() => pending.resolve())
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository]),
      http.get(`/api/repositories/${repository.id}/learnings/evaluations`, () =>
        response(false, true, true),
      ),
      http.patch(`/api${settings}`, async () => {
        await pending.promise
        return Response.json({ error: "Hub could not save this setting." }, { status: 503 })
      }),
    )
    const router = await renderHubFlow(api, settings)
    const notes = screen.getByRole("button", { name: "Learn from Pick & polish notes" })
    const comments = screen.getByRole("button", { name: "Learn from review comments" })

    fireEvent.click(notes)
    await waitFor(() => expect(notes).toHaveAttribute("aria-disabled", "true"))
    expect(comments).toHaveAttribute("aria-disabled", "true")
    await router.settle(() => pending.resolve())

    const page = within(screen.getByRole("region", { name: "Learning settings" }))
    expect(page.getByRole("alert")).toHaveTextContent("Hub could not save this setting.")
    expect(notes).toHaveAttribute("aria-pressed", "false")
    expect(comments).toHaveAttribute("aria-pressed", "true")
    expect(notes).not.toHaveAttribute("aria-disabled", "true")
    expect(comments).not.toHaveAttribute("aria-disabled", "true")
  })
})
