import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { publicationHub, publicationState } from "@utils/resolve-prototype-publication/fixtures"
import type { HubStatus } from "@utils/prototype-canvas/types"
import { sharingFixture } from "./sharing-fixture"
import { App } from ".."

const config = { name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }
const readerHub: HubStatus = {
  ...publicationHub,
  repositoryAuthorized: true,
  canPublish: false,
  reviewConnectionId: "fixture-connection",
}
const displayedTarget = {
  repository: readerHub.repository,
  branch: readerHub.branch,
  hubOrigin: readerHub.hubOrigin,
  reviewConnectionId: readerHub.reviewConnectionId,
}

function feedbackFixture(
  hub: HubStatus,
  review = () => Promise.resolve(Response.json({ requested: true })),
) {
  const { fixture, fetch: canvasFetch } = sharingFixture(publicationState, hub)
  const reviews: { body: unknown; token: unknown }[] = []
  const fetch = vi.fn((path: string, options?: RequestInit) => {
    if (path !== "/api/hub/feedback-review") return canvasFetch(path, options)
    if (options?.method !== "POST" || typeof options.body !== "string")
      throw new Error("Expected a JSON POST.")
    reviews.push({
      body: JSON.parse(options.body) as unknown,
      token: new Headers(options.headers).get("X-Replica-Canvas-Token"),
    })
    return review()
  })
  vi.stubGlobal("fetch", fetch)
  return { fixture, reviews, canvasFetch }
}

function improveContextItem() {
  const more = screen.queryByRole("button", { name: "More actions" })
  if (!more) return null
  fireEvent.click(more)
  return screen.queryByRole("menuitem", { name: "Improve context" })
}

async function settleHub(canvasFetch: ReturnType<typeof vi.fn>) {
  await waitFor(() => expect(canvasFetch).toHaveBeenCalledWith("/api/hub/open", expect.anything()))
  await act(() => Promise.resolve())
}

describe("App() feedback review", () => {
  it.each([
    ["a denied repository", { ...readerHub, repositoryAuthorized: false }],
    ["an unverified repository", { ...readerHub, repositoryAuthorized: undefined }],
    ["a disconnected canvas", { ...readerHub, state: "disconnected" }],
    ["a missing connection fingerprint", { ...readerHub, reviewConnectionId: undefined }],
  ] satisfies [string, HubStatus][])("hides Improve context for %s", async (_label, hub) => {
    const { canvasFetch } = feedbackFixture(hub)
    const view = render(<App config={config} />)
    await settleHub(canvasFetch)

    expect(improveContextItem()).toBeNull()
    view.unmount()
  })

  it("lets a reader request one review before registration or a successful Build", async () => {
    let resolve!: (response: Response) => void
    const response = new Promise<Response>((done) => {
      resolve = done
    })
    const { reviews, canvasFetch } = feedbackFixture(readerHub, () => response)
    const view = render(<App config={config} />)
    await settleHub(canvasFetch)

    const item = improveContextItem()
    if (!item) throw new Error("Expected Improve context for a repository reader.")
    fireEvent.click(item)
    await waitFor(() => expect(reviews).toHaveLength(1))
    const more = screen.getByRole("button", { name: "More actions" })
    expect(more.matches(":disabled, [aria-disabled='true']")).toBe(true)
    expect(more).toHaveAttribute("aria-busy", "true")
    fireEvent.click(more)
    expect(reviews).toEqual([{ body: displayedTarget, token: "local" }])

    await act(async () => {
      resolve(Response.json({ requested: true }))
      await response
    })

    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "More actions" })
          .matches(":disabled, [aria-disabled='true']"),
      ).toBe(false),
    )
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(reviews).toHaveLength(1)
    view.unmount()
  })

  const denied = "Repository access was removed."
  const uncertainDelivery =
    "The feedback review request may have reached chat. Check this conversation before trying again."
  it.each([
    [
      "a server denial",
      () => Promise.resolve(Response.json({ error: denied }, { status: 403 })),
      denied,
    ],
    [
      "a transport failure",
      () => Promise.reject(new TypeError("Failed to fetch")),
      uncertainDelivery,
    ],
    [
      "an unreadable success response",
      () => Promise.resolve(new Response("not JSON")),
      uncertainDelivery,
    ],
    [
      "an invalid success acknowledgement",
      () => Promise.resolve(Response.json({ requested: "true" })),
      uncertainDelivery,
    ],
  ])("reports %s without automatically retrying", async (_label, review, detail) => {
    const { reviews, canvasFetch } = feedbackFixture(readerHub, review)
    const view = render(<App config={config} />)
    await settleHub(canvasFetch)
    const settledCalls = canvasFetch.mock.calls.length
    const item = improveContextItem()
    if (!item) throw new Error("Expected Improve context for a repository reader.")

    fireEvent.click(item)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      `Could not request a feedback review: ${detail}`,
    )
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "More actions" })
          .matches(":disabled, [aria-disabled='true']"),
      ).toBe(false),
    )
    await act(() => Promise.resolve())
    expect(
      canvasFetch.mock.calls
        .slice(settledCalls)
        .filter(
          ([path, options]) => path === "/api/hub/status" && (options?.method ?? "GET") === "GET",
        ),
    ).toEqual([])
    expect(reviews).toHaveLength(1)
    const retry = improveContextItem()
    if (!retry) throw new Error("Expected the action to remain available after failure.")
    fireEvent.click(retry)
    await waitFor(() => expect(reviews).toHaveLength(2))
    view.unmount()
  })

  it("withdraws the action when the connection is lost", async () => {
    const { fixture, canvasFetch } = feedbackFixture(readerHub)
    const view = render(<App config={config} />)
    await settleHub(canvasFetch)
    expect(improveContextItem()).not.toBeNull()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })

    fixture.hub = { ...readerHub, state: "disconnected" }
    void act(() => {
      window.dispatchEvent(new Event("focus"))
    })

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument(),
    )
    view.unmount()
  })

  it("does not show an old target's delayed failure on the current target", async () => {
    let resolveOld!: (response: Response) => void
    const oldResponse = new Promise<Response>((done) => {
      resolveOld = done
    })
    let attempts = 0
    const { fixture, reviews, canvasFetch } = feedbackFixture(readerHub, () =>
      attempts++ === 0
        ? oldResponse
        : Promise.resolve(Response.json({ error: "Current target was denied." }, { status: 403 })),
    )
    const view = render(<App config={config} />)
    await settleHub(canvasFetch)
    const first = improveContextItem()
    if (!first) throw new Error("Expected Improve context.")
    fireEvent.click(first)
    await waitFor(() => expect(reviews).toHaveLength(1))

    const branch = "prototype/another"
    fixture.hub = { ...readerHub, branch }
    fixture.state = {
      ...fixture.state,
      stats: { ...fixture.state.stats, branch },
    }
    void act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    await screen.findByRole("button", { name: branch })

    await act(async () => {
      resolveOld(Response.json({ error: "Old target access was removed." }, { status: 403 }))
      await oldResponse
    })

    expect(screen.queryByText("Old target access was removed.")).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "More actions" })
          .matches(":disabled, [aria-disabled='true']"),
      ).toBe(false),
    )
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    const next = improveContextItem()
    if (!next) throw new Error("Expected Improve context for the new target.")
    fireEvent.click(next)
    expect(await screen.findByRole("alert")).toHaveTextContent("Current target was denied.")
    expect(reviews).toHaveLength(2)
    expect(reviews[1]?.body).toEqual({ ...displayedTarget, branch })
    view.unmount()
  })
})
