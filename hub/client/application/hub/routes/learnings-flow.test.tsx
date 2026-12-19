import { fireEvent, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace } from "./fixtures/authenticated-workspace"
import { emptyLearnings } from "./fixtures/empty-learnings"
import { renderHubFlow } from "./fixtures/render-hub-flow"
import { meta } from "./settings-learnings"

const digest = `sha256:${"a".repeat(64)}`

function learningsWorkspace() {
  const { repository } = emptyLearnings()
  return authenticatedWorkspace([
    repository,
    { ...repository, id: "2002", nameWithOwner: "github/empty" },
  ])
}

function learningsResponse() {
  return {
    accessDenied: false as const,
    repository: {
      id: "2001",
      nameWithOwner: "github/prototype",
      defaultBranch: "main",
    },
    capabilities: { administerHub: false, administerRepository: true as const },
    permissions: { viewEvidence: true, decide: true, requestRun: true },
    copilot: { state: "connected" as const, connectedBy: "hub-admin" },
    automaticRunsEnabled: false,
    solo: false,
    localLearningSetupNeeded: false,
    activity: [],
    today: "2026-11-10",
    usageCredits: "0.0945",
    runAvailable: true,
    firstRunNeeded: false,
    loadError: null,
    identityReviewCount: 1,
    suggestions: [
      {
        id: "mem_suggestion",
        title: null,
        content: "Show a visible label above every form field.",
        reviewDigest: digest,
        support: { reviewers: 2, prototypes: 2 },
        replaces: [
          { id: "mem_old", content: "Use a label when a field is unclear." },
          { id: "mem_withheld", content: null },
        ],
        evidence: [
          {
            eventId: "evt_support",
            commentId: 17,
            body: "The email field needs a visible label.",
            authorLogin: "mona",
            authorAvatarUrl: null,
            prototypeId: "1",
            prototypeName: "Welcome",
            createdAt: "2026-11-09T20:00:00.000Z",
          },
        ],
        otherEvidenceCount: 1,
        contradictions: [
          {
            eventId: "evt_opposed",
            commentId: 18,
            body: "The existing visible labels already explain these fields.",
            authorLogin: "hubot",
            authorAvatarUrl: null,
            prototypeId: "2",
            prototypeName: "Navigation",
            createdAt: "2026-11-09T21:00:00.000Z",
          },
        ],
        otherContradictionsCount: 2,
      },
    ],
    learnings: [
      {
        id: "mem_accepted",
        title: null,
        content: "Use one primary button per form.",
        digest,
        acceptedBy: "octocat",
        acceptedAt: "2026-11-08T20:00:00.000Z",
        edited: true,
        status: "recalled" as const,
        shareable: true,
      },
      {
        id: "mem_damaged",
        title: null,
        content: null,
        digest: null,
        acceptedBy: null,
        acceptedAt: null,
        edited: false,
        status: "damaged" as const,
      },
    ],
    rejected: [],
    recall: {
      text: "Approved team learnings\n1. Use one primary button per form.",
      count: 1,
    },
    runs: [
      {
        id: 8,
        startedAt: "2026-11-10T12:00:00.000Z",
        startedBy: { type: "user" as const, login: "octocat" },
        state: "succeeded" as const,
        result: {
          type: "succeeded" as const,
          commentsConsidered: 4,
          commentsLabeled: 2,
          commentsRemaining: 1,
          suggestions: 1,
          suggestionsRemaining: 1,
        },
        usage: { credits: "0.021", requests: 1 },
      },
      {
        id: 7,
        startedAt: "2026-11-09T12:00:00.000Z",
        startedBy: { type: "daily" as const },
        state: "failed" as const,
        result: { type: "failed" as const, summary: "Copilot did not return a result." },
        usage: null,
      },
    ],
  }
}

function emptyHistory() {
  return http.get("/api/repositories/2001/learnings/:learningId/history", () =>
    Response.json({
      outcomes: [],
      earlierGuidance: [],
      updates: [],
      decisions: [],
      evidence: [],
      otherEvidenceCount: 0,
      contradictions: [],
      otherContradictionsCount: 0,
    }),
  )
}

async function prepareDecisionDialog(
  open: string,
  fields: Record<string, string>,
  {
    role,
    title = open,
    submit = open,
  }: { role: "dialog" | "alertdialog"; title?: string; submit?: string },
) {
  fireEvent.click(await screen.findByRole("button", { name: open }))
  const dialog = within(screen.getByRole(role, { name: title }))
  for (const [name, value] of Object.entries(fields)) {
    // Primer appends its required indicator to required field labels.
    function label(accessibleName: string) {
      return accessibleName.replace(/\*$/, "") === name
    }
    fireEvent.change(dialog.getByRole("textbox", { name: label }), { target: { value } })
  }
  const button = dialog.getByRole<HTMLButtonElement>("button", { name: submit })
  const footer = button.closest<HTMLElement>('[data-component="Dialog.Footer"]')
  if (!footer) throw new Error("The learning decision control must be in the dialog footer.")
  const cancel = within(footer).getByRole("button", { name: "Cancel" })
  expect(within(footer).getAllByRole("button")).toEqual([cancel, button])
  const form = button.form
  if (!form) throw new Error("The learning decision control must belong to a form.")
  expect(button).toHaveAttribute("form", form.id)
  return button
}

describe("Learnings frontend integration", () => {
  it("includes the repository in the document title", () => {
    expect(meta({ loaderData: learningsResponse() })).toEqual([
      { title: "Learnings - github/prototype - Replica Hub" },
    ])
    expect(meta({})).toEqual([{ title: "Replica Hub" }])
  })

  it("lists suggestions first without loading any history", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/2001/learnings`, () => Response.json(learningsResponse())),
    )
    await renderHubFlow(server, "/repositories/2001/learnings")

    expect(
      await screen.findByRole("link", { name: "Show a visible label above every form field." }),
    ).toHaveAttribute(
      "href",
      "/repositories/2001/learnings?status=suggested&learning=mem_suggestion",
    )
    expect(screen.getByRole("link", { name: /^Active\s*\(?2\)?$/ })).toBeVisible()
    expect(screen.queryByRole("button", { name: /connect copilot/i })).not.toBeInTheDocument()
    expect(
      server.requests
        .map(({ method, url }) => `${method} ${new URL(url).pathname}`)
        .filter((request) => request.includes("/learnings")),
    ).toEqual(["GET /api/repositories/2001/learnings"])
  })

  it("opens a learning with its evidence, replacements, and decision history", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/2001/learnings`, () => Response.json(learningsResponse())),
      http.get("/api/repositories/2001/learnings/mem_accepted/history", () =>
        Response.json({
          outcomes: [],
          earlierGuidance: [],
          updates: [],
          decisions: [
            {
              version: 1,
              state: "accepted",
              change: "accepted",
              by: "octocat",
              at: "2026-11-08T20:00:00.000Z",
              reason: null,
            },
          ],
          evidence: [],
          otherEvidenceCount: 3,
          contradictions: learningsResponse().suggestions[0]!.contradictions,
          otherContradictionsCount: 1,
        }),
      ),
      emptyHistory(),
    )
    const router = await renderHubFlow(
      server,
      "/repositories/2001/learnings?learning=mem_suggestion",
    )

    expect(await screen.findByText("Raised by 2 reviewers on 2 prototypes")).toBeVisible()
    expect(screen.getByText("The email field needs a visible label.")).toBeVisible()
    expect(screen.getByRole("region", { name: "Conflicting evidence" })).toHaveTextContent(
      "2 more conflicting evidence sources that Hub cannot show here",
    )
    expect(screen.getByRole("region", { name: "Accepting this replaces" })).toHaveTextContent(
      "This learning's wording is not available for review.",
    )

    await router.settle(() => router.navigate("/repositories/2001/learnings?learning=mem_accepted"))

    expect(await screen.findByText(/Accepted by @octocat .* with edits/)).toBeVisible()
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus()
    expect(screen.getByRole("region", { name: "Decision history" })).toHaveTextContent(
      "Accepted by @octocat",
    )
    expect(screen.getByText("3 more evidence sources that Hub cannot show here")).toBeVisible()
    const opposing = screen.getByRole("region", { name: "Conflicting evidence" })
    expect(opposing).toHaveTextContent("The existing visible labels already explain these fields.")
    expect(opposing).toHaveTextContent("1 more conflicting evidence source")
  })

  it("restores the search field when going back to an earlier search", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/2001/learnings`, () => Response.json(learningsResponse())),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?q=label")
    const search = await screen.findByRole("searchbox", { name: "Search learnings" })
    fireEvent.change(search, { target: { value: "button" } })
    await router.settle(() => router.navigate("/repositories/2001/learnings?q=button"))

    await router.settle(() => router.navigate(-1))

    expect(screen.getByRole("searchbox", { name: "Search learnings" })).toHaveValue("label")
  })

  it("hides a learning when access to its repository is lost while it opens", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/2001/learnings`, () => Response.json(learningsResponse())),
      http.get("/api/repositories/2001/learnings/mem_accepted/history", () =>
        Response.json(
          { code: "repository_not_found", error: "Repository not found." },
          { status: 404 },
        ),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")

    expect(await screen.findByRole("heading", { name: "Page or record not found" })).toBeVisible()
    expect(screen.queryByText(/Accepted by @octocat/)).not.toBeInTheDocument()
  })

  it("shows a non-JSON history 404 instead of treating it as a missing learning", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get("/api/repositories/2001/learnings", () => Response.json(learningsResponse())),
      http.get(
        "/api/repositories/2001/learnings/mem_accepted/history",
        () => new Response("<html>Not found</html>", { status: 404 }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")

    expect(await screen.findByRole("heading", { name: "Page or record not found" })).toBeVisible()
    expect(screen.getByText("The Hub API request failed (HTTP 404).")).toBeVisible()
    expect(screen.queryByText(/Accepted by @octocat/)).not.toBeInTheDocument()
  })

  it("shows Hub's generic history 404 instead of treating it as a missing learning", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get("/api/repositories/2001/learnings", () => Response.json(learningsResponse())),
      http.get("/api/repositories/2001/learnings/mem_accepted/history", () =>
        Response.json({ error: "Not found" }, { status: 404 }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")

    expect(await screen.findByRole("heading", { name: "Page or record not found" })).toBeVisible()
    expect(screen.queryByText(/Accepted by @octocat/)).not.toBeInTheDocument()
  })

  it("opens a repository whose identifier is written in uppercase", async () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e"
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/${id}/learnings`, () => {
        const response = learningsResponse()
        return Response.json({ ...response, repository: { ...response.repository, id } })
      }),
    )
    await renderHubFlow(server, `/repositories/${id.toUpperCase()}/learnings`)

    expect(
      await screen.findByRole("link", { name: "Show a visible label above every form field." }),
    ).toBeVisible()
  })

  it("keeps the list available when a selected learning disappears", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get("/api/repositories/2001/learnings", () => Response.json(learningsResponse())),
      http.get("/api/repositories/2001/learnings/mem_accepted/history", () =>
        Response.json(
          { code: "not_found", error: "That learning no longer exists." },
          { status: 404 },
        ),
      ),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")

    expect(await screen.findByText(/Accepted by @octocat/)).toBeVisible()
    expect(
      screen.queryByRole("heading", { name: "Page or record not found" }),
    ).not.toBeInTheDocument()
    await router.settle(() => router.navigate("/repositories/2001/learnings"))
    expect(
      await screen.findByRole("link", { name: "Show a visible label above every form field." }),
    ).toBeVisible()
  })

  it("keeps the first-run consent action available when Hub has daily runs", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/2001/learnings`, () =>
        Response.json({ ...learningsResponse(), automaticRunsEnabled: true }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings")

    expect(
      await screen.findByRole("link", { name: "Show a visible label above every form field." }),
    ).toBeVisible()
    expect(await screen.findByRole("button", { name: "Find learnings now" })).toBeVisible()
    expect(screen.queryByText(/Recent runs/)).not.toBeInTheDocument()
  })

  it("shows migration redaction follow-ups to the repository administrator after reload", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const notice =
      "Rebuild learning mem_111111111111111111111111. Follow up on export exp_222222222222222222222222 at private/exports/team.json."
    let loads = 0
    server.use(
      http.get("/api/repositories/2001/learnings", () => {
        loads++
        return Response.json({
          ...learningsResponse(),
          loadError: notice,
        })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings")

    expect(await screen.findByText(notice)).toBeVisible()
    await router.settle(() => router.revalidate())
    expect(loads).toBe(2)
    expect(screen.getByText(notice)).toBeVisible()
  })

  it("asks before allowing current and future review-comment imports", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const runRequests = vi.fn()
    server.use(
      http.get(`/api/repositories/2001/learnings`, () => Response.json(learningsResponse())),
      http.post(`/api/repositories/2001/learnings/runs`, async ({ request }) => {
        runRequests({
          contentType: request.headers.get("content-type"),
          text: await request.text(),
        })
        return Response.json({ notice: "Hub will look for learnings shortly." })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings")

    const run = screen.getByRole("button", { name: "Find learnings now" })
    fireEvent.click(run)
    const confirmation = screen.getByRole("alertdialog")
    expect(confirmation).toHaveTextContent("github/prototype")
    expect(confirmation).toHaveTextContent(/review comments.*this run and future runs/i)
    fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }))
    await router.settle()
    expect(runRequests).not.toHaveBeenCalled()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()

    fireEvent.click(run)
    await router.settle(() =>
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm and run" }),
      ),
    )

    expect(runRequests).toHaveBeenCalledExactlyOnceWith({ contentType: null, text: "" })
    expect(await screen.findByText("Hub will look for learnings shortly.")).toBeVisible()
  })

  it("accepts a suggestion and keeps it open as an active learning", async () => {
    const original = learningsResponse()
    const suggestionRecord = original.suggestions[0]!
    const decision = vi.fn()
    let accepted = false
    const server = stubHubFetch(
      ...learningsWorkspace(),
      http.get("/api/repositories/2001/learnings", () =>
        Response.json(
          accepted
            ? {
                ...original,
                suggestions: [],
                learnings: [
                  {
                    id: suggestionRecord.id,
                    title: null,
                    content: suggestionRecord.content,
                    digest,
                    acceptedBy: "octocat",
                    acceptedAt: "2026-11-10T12:00:00Z",
                    edited: false,
                    status: "recalled",
                  },
                ],
              }
            : original,
        ),
      ),
      emptyHistory(),
      http.post(
        `/api/repositories/2001/learnings/${suggestionRecord.id}/decision`,
        async ({ request }) => {
          decision(await request.json())
          accepted = true
          return Response.json({ notice: "Learning accepted." })
        },
      ),
    )
    const router = await renderHubFlow(
      server,
      `/repositories/2001/learnings?learning=${suggestionRecord.id}`,
    )
    const acceptForm = (await screen.findByRole("button", { name: "Accept learning" })).closest(
      "form",
    )
    if (!acceptForm) throw new Error("The acceptance control must belong to a form.")
    await router.settle(() => fireEvent.submit(acceptForm))

    expect(decision).toHaveBeenCalledExactlyOnceWith({ decision: "accept", digest })
    expect(await screen.findByText("Agents get this learning.")).toBeVisible()
    expect(screen.getByRole("button", { name: "Edit learning" })).toBeVisible()
  })

  it("applies edited wording from a suggested update and shows it in the history", async () => {
    const original = learningsResponse()
    const learning = {
      ...original.learnings[0]!,
      title: "One primary button",
      content: "Use one primary button per form.",
    }
    const build = { prototypeId: "1", prototypeName: "Checkout", number: 4 }
    const score = {
      id: "score_12345678",
      source: "automated",
      efficiency: 2,
      followed: "followed",
      reasoning: "The button was placed inconsistently.",
      issue: "The guidance does not say where the button goes.",
      scoredAt: "2026-11-09T20:00:00.000Z",
      build,
    }
    const update = {
      id: "update_1234567890abcdef",
      issue: score.issue,
      title: "Place the primary button",
      content: "Put one primary button at the bottom of each form.",
      reasoning: "Naming the position removes the guess.",
      support: [build, build],
    }
    const decision = vi.fn()
    let applied = false
    const server = stubHubFetch(
      ...learningsWorkspace(),
      http.get("/api/repositories/2001/learnings", () =>
        Response.json({
          ...original,
          learnings: [
            applied
              ? {
                  ...learning,
                  title: "Place the main button",
                  content: "Put the primary button below each form.",
                  digest: `sha256:${"b".repeat(64)}`,
                  acceptedBy: "octocat",
                  acceptedAt: "2026-11-10T12:00:00.000Z",
                }
              : learning,
          ],
        }),
      ),
      http.get("/api/repositories/2001/learnings/mem_accepted/history", () =>
        Response.json({
          decisions: [
            {
              version: 2,
              state: "accepted",
              change: "accepted",
              by: "octocat",
              at: "2026-11-08T20:00:00.000Z",
              reason: null,
            },
            ...(applied
              ? [
                  {
                    version: 3,
                    state: "accepted",
                    change: "edited",
                    by: "octocat",
                    at: "2026-11-10T12:00:00.000Z",
                    reason: "Make the placement clear.",
                  },
                ]
              : []),
          ],
          evidence: [],
          otherEvidenceCount: 0,
          contradictions: [],
          otherContradictionsCount: 0,
          outcomes: applied ? [] : [score],
          earlierGuidance: applied
            ? [{ version: 2, title: learning.title, content: learning.content, outcomes: [score] }]
            : [],
          updates: applied ? [] : [update],
          updateNeedsMoreEvidence: false,
        }),
      ),
      http.post("/api/repositories/2001/learnings/mem_accepted/decision", async ({ request }) => {
        decision(await request.json())
        applied = true
        return Response.json({ notice: "Learning updated." })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")
    const suggestion = await screen.findByRole("region", { name: "Suggested update" })

    expect(suggestion.querySelector("del")).toBeInTheDocument()
    expect(suggestion.querySelector("ins")).toBeInTheDocument()
    expect(within(suggestion).getAllByRole("link", { name: "Checkout, Build 4" })).toHaveLength(1)
    expect(within(suggestion).getByRole("link", { name: "Checkout, Build 4" })).toHaveAttribute(
      "href",
      "/repositories/2001/prototypes/1?build=4",
    )

    const submit = await prepareDecisionDialog(
      "Apply update",
      {
        Title: "Place the main button",
        Guidance: "Put the primary button below each form.",
        "Why apply it?": "Make the placement clear.",
      },
      { role: "alertdialog" },
    )
    await router.settle(() => fireEvent.click(submit))

    expect(decision).toHaveBeenCalledExactlyOnceWith({
      decision: "apply_update",
      proposalId: update.id,
      title: "Place the main button",
      content: "Put the primary button below each form.",
      reason: "Make the placement clear.",
    })
    expect(screen.getByRole("heading", { name: "Place the main button" })).toBeVisible()
    expect(screen.getByText("Put the primary button below each form.")).toBeVisible()
    expect(screen.getByRole("region", { name: "Decision history" })).toHaveTextContent(
      "Edited by @octocat",
    )
    expect(screen.getByRole("region", { name: "Decision history" })).toHaveTextContent(
      "Make the placement clear.",
    )
    expect(screen.getByRole("region", { name: "Earlier guidance" })).toHaveTextContent(
      learning.content,
    )
    expect(screen.queryByRole("region", { name: "Suggested update" })).not.toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("keeps a failed dismissal for retry and removes it without changing the learning", async () => {
    const original = learningsResponse()
    const learning = original.learnings[0]!
    const update = {
      id: "update_1234567890abcdef",
      issue: "The guidance does not say where the button goes.",
      title: null,
      content: "Put one primary button at the bottom of each form.",
      reasoning: "Naming the position removes the guess.",
      support: [{ prototypeId: "1", prototypeName: "Checkout", number: 4 }],
    }
    const bodies: unknown[] = []
    let dismissed = false
    const server = stubHubFetch(
      ...learningsWorkspace(),
      http.get("/api/repositories/2001/learnings", () => Response.json(original)),
      http.get("/api/repositories/2001/learnings/mem_accepted/history", () =>
        Response.json({
          decisions: [],
          evidence: [],
          otherEvidenceCount: 0,
          contradictions: [],
          otherContradictionsCount: 0,
          outcomes: [],
          earlierGuidance: [],
          updates: dismissed ? [] : [update],
          updateNeedsMoreEvidence: false,
        }),
      ),
      http.post("/api/repositories/2001/learnings/mem_accepted/decision", async ({ request }) => {
        bodies.push(await request.json())
        if (bodies.length === 1) {
          return Response.json({ error: "Decisions are temporarily unavailable." }, { status: 503 })
        }
        dismissed = true
        return Response.json({ notice: "Suggested update dismissed." })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")
    const submit = await prepareDecisionDialog(
      "Dismiss",
      { "Why dismiss it?": "The position depends on the form." },
      { role: "alertdialog", title: "Dismiss suggested update" },
    )
    await router.settle(() => fireEvent.click(submit))

    const dialog = screen.getByRole("alertdialog", { name: "Dismiss suggested update" })
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Decisions are temporarily unavailable.",
    )
    expect(within(dialog).getByRole("textbox", { name: /^Why dismiss it\?/ })).toHaveValue(
      "The position depends on the form.",
    )
    await router.settle(() =>
      fireEvent.click(within(dialog).getByRole("button", { name: "Dismiss" })),
    )

    expect(bodies).toEqual([
      {
        decision: "dismiss_update",
        proposalId: update.id,
        reason: "The position depends on the form.",
      },
      {
        decision: "dismiss_update",
        proposalId: update.id,
        reason: "The position depends on the form.",
      },
    ])
    expect(screen.getByText(learning.content!, { selector: "p" })).toBeVisible()
    expect(screen.queryByRole("region", { name: "Suggested update" })).not.toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("shows a changed suggestion's current wording after a stale-digest response", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const original = learningsResponse()
    const decision = vi.fn()
    let changed = false
    server.use(
      http.get(`/api/repositories/2001/learnings`, () =>
        Response.json(
          changed
            ? {
                ...original,
                suggestions: original.suggestions.map((suggestion) => ({
                  ...suggestion,
                  content: "Show a persistent visible label above every form field.",
                  reviewDigest: `sha256:${"b".repeat(64)}`,
                })),
              }
            : original,
        ),
      ),
      emptyHistory(),
      http.post(`/api/repositories/2001/learnings/mem_suggestion/decision`, async ({ request }) => {
        decision(await request.json())
        changed = true
        return Response.json(
          { error: "This suggestion changed. Review its current wording and evidence." },
          { status: 409 },
        )
      }),
    )
    const router = await renderHubFlow(
      server,
      "/repositories/2001/learnings?learning=mem_suggestion",
    )
    const submit = await prepareDecisionDialog(
      "Reject suggestion",
      { "Why reject it?": "My stale reason." },
      { role: "alertdialog" },
    )
    await router.settle(() => fireEvent.click(submit))

    expect(decision).toHaveBeenCalledExactlyOnceWith({
      decision: "reject",
      digest,
      reason: "My stale reason.",
    })
    expect(
      await screen.findByText("This suggestion changed. Review its current wording and evidence."),
    ).toBeVisible()
    expect(
      screen.getByRole("heading", {
        name: "Show a persistent visible label above every form field.",
      }),
    ).toBeVisible()
    expect(screen.queryByDisplayValue("My stale reason.")).not.toBeInTheDocument()
  })

  it("sends the exact edit and keeps it visible when the save fails", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const guidance = "a".repeat(3999) + "🙂"
    const response = learningsResponse()
    response.learnings[0]!.content = guidance
    const bodies: unknown[] = []
    server.use(
      http.get(`/api/repositories/2001/learnings`, () => Response.json(response)),
      emptyHistory(),
      http.post(`/api/repositories/2001/learnings/:learningId/decision`, async ({ request }) => {
        bodies.push(await request.json())
        return Response.json({ error: "Decisions are temporarily unavailable." }, { status: 503 })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")
    const submit = await prepareDecisionDialog(
      "Edit learning",
      {
        Title: "One primary button",
        "Why change it?": "Say what to name it.",
      },
      { role: "alertdialog", submit: "Save changes" },
    )
    await router.settle(() => fireEvent.click(submit))

    const dialog = screen.getByRole("alertdialog", { name: "Edit learning" })
    expect(await screen.findByText("Decisions are temporarily unavailable.")).toBeVisible()
    expect(dialog).toBeVisible()
    expect(screen.getByRole("textbox", { name: /^Why change it\?/ })).toHaveValue(
      "Say what to name it.",
    )
    expect(bodies).toEqual([
      {
        decision: "edit",
        digest,
        title: "One primary button",
        content: guidance,
        reason: "Say what to name it.",
      },
    ])
  })

  it("sends the exact rejection of an active learning without a digest", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const bodies: unknown[] = []
    server.use(
      http.get(`/api/repositories/2001/learnings`, () => Response.json(learningsResponse())),
      emptyHistory(),
      http.post(`/api/repositories/2001/learnings/:learningId/decision`, async ({ request }) => {
        bodies.push(await request.json())
        return Response.json({ error: "Decisions are temporarily unavailable." }, { status: 503 })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")
    const submit = await prepareDecisionDialog(
      "Reject learning",
      { "Why reject it?": "This guidance no longer applies." },
      { role: "alertdialog" },
    )
    await router.settle(() => fireEvent.click(submit))

    expect(await screen.findByText("Decisions are temporarily unavailable.")).toBeVisible()
    expect(screen.getByRole("alertdialog", { name: "Reject learning" })).toBeVisible()
    expect(bodies).toEqual([{ decision: "retire", reason: "This guidance no longer applies." }])
  })

  it("accepts a rejected learning again with the digest and a reason", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const bodies: unknown[] = []
    server.use(
      http.get(`/api/repositories/2001/learnings`, () =>
        Response.json({
          ...learningsResponse(),
          rejected: [
            {
              id: "mem_rejected",
              title: "Open links in a new tab",
              content: "Open every link in a new tab.",
              digest,
              state: "rejected",
              replaces: [{ id: "mem_links", content: "Open links in the same tab." }],
              decidedBy: "hubot",
              decidedAt: "2026-11-08T20:00:00.000Z",
              reason: "It breaks the back button.",
            },
          ],
        }),
      ),
      emptyHistory(),
      http.post(`/api/repositories/2001/learnings/:learningId/decision`, async ({ request }) => {
        bodies.push(await request.json())
        return Response.json({ error: "Decisions are temporarily unavailable." }, { status: 503 })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_rejected")
    expect(await screen.findByText("It breaks the back button.")).toBeVisible()
    expect(screen.getByRole("region", { name: "Accepting this replaces" })).toHaveTextContent(
      "Open links in the same tab.",
    )
    const submit = await prepareDecisionDialog(
      "Accept learning",
      { "Why accept it now?": "External links only." },
      { role: "alertdialog" },
    )
    await router.settle(() => fireEvent.click(submit))

    expect(await screen.findByText("Decisions are temporarily unavailable.")).toBeVisible()
    expect(screen.getByRole("alertdialog", { name: "Accept learning" })).toBeVisible()
    expect(bodies).toEqual([{ decision: "reinstate", digest, reason: "External links only." }])
  })

  it("asks to share a learning and shows why Hub could not save it", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const bodies: unknown[] = []
    server.use(
      http.get(`/api/repositories/2001/learnings`, () =>
        Response.json({
          ...learningsResponse(),
          permissions: { viewEvidence: true, decide: true, requestRun: true, share: true },
        }),
      ),
      emptyHistory(),
      http.post(`/api/repositories/2001/learnings/mem_accepted/share`, async ({ request }) => {
        bodies.push(await request.json())
        return Response.json({ error: "Sharing is temporarily unavailable." }, { status: 503 })
      }),
    )
    const router = await renderHubFlow(server, "/repositories/2001/learnings?learning=mem_accepted")
    const toggle = await screen.findByRole("button", { name: "Share across Hub" })
    await router.settle(() => fireEvent.click(toggle))

    expect(await screen.findByText("Sharing is temporarily unavailable.")).toBeVisible()
    expect(bodies).toEqual([{ shared: true, digest }])
  })

  it("withdraws a saved share without reinstating or revealing a retired learning", async () => {
    let shared = true
    const bodies: unknown[] = []
    const server = stubHubFetch(
      ...learningsWorkspace(),
      http.get("/api/repositories/2001/learnings", () =>
        Response.json({
          ...learningsResponse(),
          permissions: { viewEvidence: true, decide: true, requestRun: true, share: true },
          rejected: [
            {
              id: "mem_old",
              state: "retired",
              shared,
              content: null,
              title: null,
              digest: null,
              replaces: [],
              reason: null,
              decidedBy: null,
              decidedAt: null,
            },
          ],
        }),
      ),
      emptyHistory(),
      http.post("/api/repositories/2001/learnings/mem_old/share", async ({ request }) => {
        bodies.push(await request.json())
        shared = false
        return Response.json({ notice: "Stopped sharing across Hub." })
      }),
    )
    const router = await renderHubFlow(
      server,
      "/repositories/2001/learnings?status=rejected&learning=mem_old",
    )
    const remove = await screen.findByRole("button", { name: "Remove saved share" })
    expect(screen.queryByRole("button", { name: "Accept learning" })).not.toBeInTheDocument()
    await router.settle(() => fireEvent.click(remove))
    expect(bodies).toEqual([{ shared: false }])
    expect(screen.queryByRole("button", { name: "Remove saved share" })).not.toBeInTheDocument()
    expect(
      screen.getByText("This learning's wording is not available for review.", { selector: "p" }),
    ).toBeVisible()
  })

  it("shows a learning another repository shared as read-only", async () => {
    const historyRequests = vi.fn()
    const server = stubHubFetch(
      ...learningsWorkspace(),
      http.get("/api/repositories/2001/learnings", () =>
        Response.json({
          ...learningsResponse(),
          shared: [
            {
              id: "mem_shared",
              title: "Keep labels visible",
              content: "Show a label above every field.",
              source: "github/design-guidelines",
              sharedBy: "mona",
              sharedAt: "2026-11-07T20:00:00.000Z",
              status: "recalled",
            },
          ],
        }),
      ),
      http.get("/api/repositories/2001/learnings/:learningId/history", historyRequests),
    )
    await renderHubFlow(
      server,
      "/repositories/2001/learnings?learning=shared%3Agithub%2Fdesign-guidelines%3Amem_shared",
    )

    expect(
      await screen.findByText(
        "Shared from github/design-guidelines · Read-only in this repository.",
      ),
    ).toBeVisible()
    expect(
      screen.getByText("Agents in this repository don't get shared learnings yet."),
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Edit learning" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Share across Hub" })).not.toBeInTheDocument()
    expect(historyRequests).not.toHaveBeenCalled()
  })

  it("shows a Hub administrator without repository authority a read-only library", async () => {
    const server = stubHubFetch(
      ...learningsWorkspace(),
      http.get("/api/repositories/2001/learnings", () =>
        Response.json({
          ...learningsResponse(),
          capabilities: { administerHub: true, administerRepository: false },
          permissions: { viewEvidence: true, decide: false, requestRun: false },
          usageCredits: null,
          runAvailable: false,
          runs: [],
        }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings")

    expect(await screen.findByRole("heading", { name: "Browse learnings" })).toBeVisible()
    expect(screen.getByRole("group", { name: "Daily learning activity for 2026" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Find learnings now" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument()
  })

  it("shows access denied without exposing learning data or decision controls", async () => {
    const server = stubHubFetch(
      ...learningsWorkspace(),
      http.get("/api/repositories/2001/learnings", () =>
        Response.json({
          accessDenied: true,
          repository: emptyLearnings().repository,
          capabilities: { administerHub: false, administerRepository: false },
        }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings")

    expect(
      await screen.findByText("You do not have permission to view this repository's learnings."),
    ).toBeVisible()
    expect(screen.queryByRole("navigation", { name: "Learning status" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Find learnings now" })).not.toBeInTheDocument()
  })

  it("warns a repository administrator who cannot connect Copilot without offering that action", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    const response = learningsResponse()
    server.use(
      http.get(`/api/repositories/2001/learnings`, () =>
        Response.json({
          ...response,
          copilot: { state: "not-connected" },
          runAvailable: false,
        }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings")

    expect(
      await screen.findByText("Learnings stays off until a Hub administrator connects Copilot."),
    ).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Show a visible label above every form field." }),
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Find learnings now" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /connect copilot/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /connect copilot/i })).not.toBeInTheDocument()
  })

  it("rejects a malformed repository identifier before requesting learnings", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    await renderHubFlow(server, "/repositories/not-a-repository/learnings")

    expect(await screen.findByRole("heading", { name: "Invalid address" })).toBeVisible()
    expect(screen.getByText("400")).toBeVisible()
    expect(server.requests.some(({ url }) => new URL(url).pathname.includes("/learnings"))).toBe(
      false,
    )
  })

  it("shows a malformed API response through the route error boundary", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/2001/learnings`, () =>
        Response.json({ accessDenied: false, suggestions: "not-an-array" }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings")

    expect(await screen.findByRole("heading", { name: "Unexpected API response" })).toBeVisible()
    expect(screen.getByText("The API returned data in an unexpected shape.")).toBeVisible()
  })

  it("shows a Learnings request failure through the route error boundary", async () => {
    const server = stubHubFetch(...learningsWorkspace())
    server.use(
      http.get(`/api/repositories/2001/learnings`, () =>
        Response.json({ error: "Learnings are temporarily unavailable." }, { status: 503 }),
      ),
    )
    await renderHubFlow(server, "/repositories/2001/learnings")

    expect(await screen.findByRole("heading", { name: "Unable to load Hub" })).toBeVisible()
    expect(screen.getByText("Learnings are temporarily unavailable.")).toBeVisible()
    expect(screen.getByText("503")).toBeVisible()
  })
})
