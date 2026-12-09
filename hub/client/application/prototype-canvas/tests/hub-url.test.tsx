import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { HubStatus } from "@utils/prototype-canvas/types"
import { publicationHub, publicationState } from "@utils/resolve-prototype-publication/fixtures"
import { isHubStatusRequest } from "./is-hub-status-request"
import { App } from ".."

describe("App()", () => {
  it("saves and normalizes an unknown Hub before starting approval and allows retries", async () => {
    let status: HubStatus = {
      state: "unconfigured",
      repository: "github/prototype",
      branch: "prototype/first",
    }
    let attempts = 0
    const paths: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, init?: RequestInit) => {
        paths.push(path)
        let data: object = {
          name: "First",
          stats: { repository: "github/prototype", branch: "prototype/first" },
        }
        if (path === "/api/hub/origin") {
          expect(init?.body).toBe(
            JSON.stringify({ origin: "https://team.example.com/repositories/1" }),
          )
          status = { ...status, state: "disconnected", hubOrigin: "https://team.example.com" }
        }
        if (isHubStatusRequest(path)) data = status
        if (path === "/api/hub/connect") {
          attempts += 1
          if (attempts === 1)
            return Promise.resolve(
              new Response(JSON.stringify({ error: "Hub unavailable." }), {
                status: 503,
                headers: { "Content-Type": "application/json" },
              }),
            )
          const pairing = {
            verificationUrl: "https://team.example.com/canvas/pair/ABCD",
            userCode: "ABCD",
          }
          status = { ...status, state: "pairing", pairing }
          data = pairing
        }
        return Promise.resolve(
          new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }),
        )
      }),
    )
    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await screen.findByRole("dialog", { name: "Connect to the Hub" })
    fireEvent.click(screen.getByRole("button", { name: "Close connection dialog" }))
    fireEvent.click(screen.getByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    const sidebar = screen.getByRole("complementary", { name: "Hub" })
    expect(within(sidebar).queryByRole("textbox")).not.toBeInTheDocument()
    fireEvent.click(within(sidebar).getByRole("button", { name: "Connect to the Hub" }))
    const dialog = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    expect(paths).not.toContain("/api/hub/connect")
    expect(within(dialog).getByRole("textbox", { name: "Hub URL" })).toHaveFocus()
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Hub URL" }), {
      target: { value: "https://team.example.com/repositories/1" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Connect to the Hub" }))
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Hub unavailable."),
    )
    expect(paths.indexOf("/api/hub/origin")).toBeLessThan(paths.indexOf("/api/hub/connect"))
    fireEvent.click(within(dialog).getByRole("button", { name: "Connect to the Hub" }))
    await within(dialog).findByRole("link", { name: "Connect to the Hub" })
    expect(attempts).toBe(2)
    view.unmount()
  })
  it("preserves the attempted URL during a delayed failed Hub save", async () => {
    let finishSave!: (response: Response) => void
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const path =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        if (path === "/api/hub/origin")
          return new Promise<Response>((resolve) => {
            finishSave = resolve
          })
        if (isHubStatusRequest(path))
          return Promise.resolve(Response.json({ ...publicationHub, state: "disconnected" }))
        return Promise.resolve(Response.json(publicationState))
      }),
    )
    const view = render(
      <App config={{ name: "Example", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await screen.findByRole("dialog", { name: "Connect to the Hub" })
    fireEvent.click(screen.getByRole("button", { name: "Edit Hub URL" }))
    const input = await screen.findByRole("textbox", { name: "Hub URL" })
    await waitFor(() => expect(input).toHaveValue("https://hub.example.com"))
    fireEvent.change(input, { target: { value: "http://remote.example.com" } })
    fireEvent.click(screen.getByRole("button", { name: "Save Hub" }))
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 20))
    })
    expect(screen.getByRole("textbox", { name: "Hub URL" })).toHaveValue(
      "http://remote.example.com",
    )
    act(() => {
      finishSave(Response.json({ error: "Remote Hubs require HTTPS." }, { status: 400 }))
    })
    expect(await screen.findByRole("alert")).toHaveTextContent("Remote Hubs require HTTPS.")
    expect(screen.getByRole("textbox", { name: "Hub URL" })).toHaveValue(
      "http://remote.example.com",
    )
    expect(screen.getByRole("button", { name: "Save Hub" })).toBeEnabled()
    expect(screen.queryByRole("link", { name: "https://hub.example.com" })).not.toBeInTheDocument()
    view.unmount()
  })
  it("switches Hubs while connected and returns to the first Hub without approval", async () => {
    const connected: Record<string, HubStatus> = {
      "https://first.example.com": {
        ...publicationHub,
        hubOrigin: "https://first.example.com",
        discovery: { state: "valid", origin: "https://first.example.com" },
      },
    }
    let selected = "https://first.example.com"
    const paths: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        paths.push(path)
        if (path.startsWith("/api/hub/events?")) throw new Error("Live connection unavailable")
        if (path === "/api/hub/origin") {
          selected = (JSON.parse(init?.body as string) as { origin: string }).origin
          return Promise.resolve(Response.json({ hubOrigin: selected }))
        }
        if (isHubStatusRequest(path))
          return Promise.resolve(
            Response.json(
              connected[selected] || {
                ...publicationHub,
                state: "disconnected",
                hubOrigin: selected,
                discovery: { state: "valid", origin: "https://first.example.com" },
              },
            ),
          )
        return Promise.resolve(Response.json(publicationState))
      }),
    )
    const view = render(
      <App config={{ name: "Example", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    fireEvent.click(await screen.findByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    const sidebar = screen.getByRole("complementary", { name: "Hub" })
    await within(sidebar).findByRole("link", { name: "https://first.example.com" })
    fireEvent.click(within(sidebar).getByRole("button", { name: "Edit Hub URL" }))
    const input = within(sidebar).getByRole("textbox", { name: "Hub URL" })
    await waitFor(() => expect(input).toHaveFocus())
    expect(input).toHaveValue("https://first.example.com")
    expect(paths).not.toContain("/api/hub/origin")
    fireEvent.change(input, { target: { value: "https://second.example.com" } })
    fireEvent.click(within(sidebar).getByRole("button", { name: "Save Hub" }))
    const dialog = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    expect(selected).toBe("https://second.example.com")
    expect(within(dialog).getByRole("link", { name: "https://second.example.com" })).toBeVisible()
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit Hub URL" }))
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Hub URL" }), {
      target: { value: "https://first.example.com" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Hub" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Connect to the Hub" })).not.toBeInTheDocument(),
    )
    await within(sidebar).findByRole("link", { name: "https://first.example.com" })
    expect(within(sidebar).getByRole("button", { name: "Disconnect Hub" })).toBeInTheDocument()
    expect(paths).not.toContain("/api/hub/disconnect")
    expect(paths).not.toContain("/api/hub/pair")
    view.unmount()
  })
  it("reopens approval when a connected switch returns to a Hub with pending approval", async () => {
    const first: HubStatus = {
      ...publicationHub,
      hubOrigin: "https://first.example.com",
      discovery: { state: "valid", origin: "https://first.example.com" },
    }
    let second: HubStatus = {
      ...first,
      state: "disconnected",
      hubOrigin: "https://second.example.com",
    }
    const pendingSecond: HubStatus = {
      ...first,
      state: "pairing",
      hubOrigin: "https://second.example.com",
      pairing: { verificationUrl: "https://second.example.com/canvas/pair/ABCD", userCode: "ABCD" },
    }
    let selected = "https://first.example.com"
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        if (path.startsWith("/api/hub/events?")) throw new Error("Live connection unavailable")
        if (path === "/api/hub/poll") return Promise.resolve(Response.json({ status: "pending" }))
        if (path === "/api/hub/origin") {
          selected = (JSON.parse(init?.body as string) as { origin: string }).origin
          return Promise.resolve(Response.json({ hubOrigin: selected }))
        }
        if (isHubStatusRequest(path))
          return Promise.resolve(Response.json(selected === first.hubOrigin ? first : second))
        return Promise.resolve(Response.json(publicationState))
      }),
    )
    const view = render(
      <App config={{ name: "Example", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    fireEvent.click(await screen.findByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    const sidebar = screen.getByRole("complementary", { name: "Hub" })
    async function switchFromSidebar(origin: string) {
      await within(sidebar).findByRole("link", { name: "https://first.example.com" })
      fireEvent.click(within(sidebar).getByRole("button", { name: "Edit Hub URL" }))
      fireEvent.change(within(sidebar).getByRole("textbox", { name: "Hub URL" }), {
        target: { value: origin },
      })
      fireEvent.click(within(sidebar).getByRole("button", { name: "Save Hub" }))
      return screen.findByRole("dialog", { name: "Connect to the Hub" })
    }
    let dialog = await switchFromSidebar("https://second.example.com")
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit Hub URL" }))
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Hub URL" }), {
      target: { value: "https://first.example.com" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Hub" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Connect to the Hub" })).not.toBeInTheDocument(),
    )
    second = pendingSecond
    dialog = await switchFromSidebar("https://second.example.com")
    expect(dialog).toBeVisible()
    view.unmount()
  })
  it("keeps an unsaved connected Hub URL draft when discovery changes", async () => {
    let status: HubStatus = {
      ...publicationHub,
      state: "undiscovered",
      hubOrigin: "https://first.example.com",
      discovery: { state: "absent" },
    }
    let statusRequests = 0
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const path =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        if (path.startsWith("/api/hub/events?")) throw new Error("Live connection unavailable")
        if (isHubStatusRequest(path)) {
          statusRequests += 1
          return Promise.resolve(Response.json(status))
        }
        return Promise.resolve(Response.json(publicationState))
      }),
    )
    const view = render(
      <App config={{ name: "Example", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    fireEvent.click(await screen.findByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    const sidebar = screen.getByRole("complementary", { name: "Hub" })
    await within(sidebar).findByRole("link", { name: "https://first.example.com" })
    fireEvent.click(within(sidebar).getByRole("button", { name: "Edit Hub URL" }))
    fireEvent.change(within(sidebar).getByRole("textbox", { name: "Hub URL" }), {
      target: { value: "https://second.example.com" },
    })
    status = {
      ...publicationHub,
      state: "connected",
      hubOrigin: "https://first.example.com",
      discovery: { state: "valid", origin: "https://first.example.com" },
    }
    const before = statusRequests
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(statusRequests).toBeGreaterThan(before))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(within(sidebar).getByRole("textbox", { name: "Hub URL" })).toHaveValue(
      "https://second.example.com",
    )
    view.unmount()
  })
  it("hides the old Hub during a switch and ignores stale status", async () => {
    function json(data: object) {
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    const oldStatus = {
      state: "connected",
      hubOrigin: "https://old.example.com",
      repository: "github/prototype",
      branch: "prototype/first",
      prototype: {
        id: 1,
        repositoryId: 2001,
        branch: "prototype/first",
        name: "First",
        description: null,
        viewerLogin: "octocat",
        registered: true,
        canEdit: true,
        canRegister: true,
        published: false,
        build: null,
        buildState: null,
        versionCount: 0,
      },
    }
    let statusReads = 0
    let selectedOrigin = "https://old.example.com"
    let finishOldStatus!: (response: Response) => void
    let finishSave!: (response: Response) => void
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const path =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        if (path.startsWith("/api/hub/events?")) throw new Error("Live connection unavailable")
        if (isHubStatusRequest(path)) {
          statusReads += 1
          if (statusReads === 2)
            return new Promise<Response>((resolve) => {
              finishOldStatus = resolve
            })
          return Promise.resolve(
            json(
              statusReads === 1
                ? oldStatus
                : {
                    state: "disconnected",
                    hubOrigin: selectedOrigin,
                    repository: "github/prototype",
                    branch: "prototype/first",
                  },
            ),
          )
        }
        if (path === "/api/hub/origin")
          return new Promise<Response>((resolve) => {
            finishSave = resolve
          }).then((response) => {
            selectedOrigin = "https://new.example.com"
            return response
          })
        if (path === "/api/hub/comments")
          return Promise.resolve(json({ comments: [], hasMore: false, nextCursor: null }))
        return Promise.resolve(
          json({
            name: "First",
            stats: { repository: "github/prototype", branch: "prototype/first" },
            publishStatus: { state: "unavailable" },
          }),
        )
      }),
    )

    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await waitFor(() => expect(statusReads).toBe(1))
    fireEvent.click(screen.getByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    await waitFor(() => expect(screen.getByRole("heading", { name: "Latest Build" })).toBeVisible())
    await waitFor(() => expect(statusReads).toBe(2))
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Hub" }))
    await screen.findByRole("dialog", { name: "Connect to the Hub" })
    fireEvent.click(screen.getByRole("button", { name: "Edit Hub URL" }))
    await screen.findByRole("textbox", { name: "Hub URL" })
    fireEvent.change(screen.getByRole("textbox", { name: "Hub URL" }), {
      target: { value: "https://new.example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save Hub" }))
    expect(screen.queryByRole("heading", { name: "Latest Build" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Save metadata" })).not.toBeInTheDocument()

    await act(async () => {
      finishSave(json({ hubOrigin: "https://new.example.com" }))
      await Promise.resolve()
    })
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "https://new.example.com" })).toBeInTheDocument(),
    )
    act(() => finishOldStatus(json(oldStatus)))
    expect(screen.getByRole("link", { name: "https://new.example.com" })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Latest Build" })).not.toBeInTheDocument()
    view.unmount()
  })
})
