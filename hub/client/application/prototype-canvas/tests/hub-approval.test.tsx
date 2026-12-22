import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { deferred } from "@/test/deferred"
import type { HubStatus } from "@utils/prototype-canvas/types"
import { publicationHub, publicationState } from "@utils/resolve-prototype-publication/fixtures"
import { isHubStatusRequest } from "./is-hub-status-request"
import { sharingFixture } from "./sharing-fixture"
import { App } from ".."

describe("App()", () => {
  it("locks a first Hub selection until rejection restores the focused URL editor", async () => {
    const origin = "https://new.example.com"
    const { fetch } = sharingFixture(undefined, {
      ...publicationHub,
      state: "unconfigured",
      hubOrigin: undefined,
    })
    const selection = deferred<Response>()
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation((path, options) =>
      path === "/api/hub/origin" ? selection.promise : respond(path, options),
    )
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const dialog = within(await screen.findByRole("dialog", { name: "Connect to the Hub" }))
    fireEvent.change(dialog.getByRole("textbox", { name: "Hub URL" }), {
      target: { value: origin },
    })
    fireEvent.click(dialog.getByRole("button", { name: "Connect to the Hub" }))
    expect(await dialog.findByRole("link", { name: origin })).toHaveAttribute("href", origin)
    expect(dialog.queryByRole("textbox", { name: "Hub URL" })).not.toBeInTheDocument()
    const edit = dialog.getByRole("button", { name: "Edit Hub URL" })
    const cancel = dialog.getByRole("button", { name: "Cancel and change Hub" })
    expect.soft(edit).toBeDisabled()
    expect.soft(cancel).toBeDisabled()
    fireEvent.click(edit)
    fireEvent.click(cancel)
    expect(dialog.queryByRole("textbox", { name: "Hub URL" })).not.toBeInTheDocument()
    await act(() =>
      Promise.resolve(selection.resolve(Response.json({ error: "Invalid Hub" }, { status: 400 }))),
    )
    const input = await dialog.findByRole("textbox", { name: "Hub URL" })
    expect(input).not.toHaveAttribute("readonly")
    expect(input).toHaveValue(origin)
    expect(input).toBeEnabled()
    expect(input).toHaveFocus()
    expect(await dialog.findByRole("alert")).toHaveTextContent("Invalid Hub")
    expect(fetch.mock.calls.map(([path]) => path)).not.toContain("/api/hub/pair/cancel")
    expect(fetch.mock.calls.map(([path]) => path)).not.toContain("/api/hub/connect")
    view.unmount()
  })

  it("enables pencil cancellation while browser approval opens after a first Hub selection", async () => {
    const origin = "https://new.example.com"
    const { fetch, fixture } = sharingFixture(undefined, {
      ...publicationHub,
      state: "unconfigured",
      hubOrigin: undefined,
    })
    const selection = deferred<Response>()
    const opening = deferred<Response>()
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation((path, options) => {
      if (path === "/api/hub/origin") return selection.promise
      if (path === "/api/hub/connect") return opening.promise
      return respond(path, options)
    })
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const dialog = within(await screen.findByRole("dialog", { name: "Connect to the Hub" }))
    fireEvent.change(dialog.getByRole("textbox", { name: "Hub URL" }), {
      target: { value: origin },
    })
    fireEvent.click(dialog.getByRole("button", { name: "Connect to the Hub" }))
    await act(() => {
      fixture.hub = { ...fixture.hub, state: "disconnected", hubOrigin: origin }
      return Promise.resolve(selection.resolve(Response.json({ hubOrigin: origin })))
    })
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/hub/connect", expect.anything()))
    expect(dialog.getByRole("link", { name: origin })).toHaveAttribute("href", origin)
    expect(dialog.queryByRole("textbox", { name: "Hub URL" })).not.toBeInTheDocument()
    const edit = dialog.getByRole("button", { name: "Edit Hub URL" })
    expect(edit).toBeEnabled()
    fireEvent.click(edit)
    expect(dialog.queryByRole("textbox", { name: "Hub URL" })).not.toBeInTheDocument()
    expect(fetch.mock.calls.map(([path]) => path)).not.toContain("/api/hub/pair/cancel")
    await act(() =>
      Promise.resolve(
        opening.resolve(
          Response.json({
            verificationUrl: `${origin}/canvas/pair/ABCD`,
            userCode: "ABCD",
          }),
        ),
      ),
    )
    const input = await dialog.findByRole("textbox", { name: "Hub URL" })
    expect(input).toHaveValue(origin)
    expect(input).toBeEnabled()
    expect(input).toHaveFocus()
    expect(fetch).toHaveBeenCalledWith(
      "/api/hub/pair/cancel",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ userCode: "ABCD" }) }),
    )
    expect(dialog.queryByRole("group", { name: "Browser approval" })).not.toBeInTheDocument()
    view.unmount()
  })

  it.each([false, true])(
    "preserves the Hub sidebar's open=%s state after approval with different configured Hub",
    async (open) => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
      const { fixture, fetch } = sharingFixture(undefined, {
        ...publicationHub,
        state: "disconnected",
      })
      const respond = fetch.getMockImplementation()!
      fetch.mockImplementation((path, options) => {
        if (path === "/api/hub/poll") {
          fixture.hub = {
            ...fixture.hub,
            state: "undiscovered",
            pairing: undefined,
            discovery: {
              state: "valid",
              origin: "https://other.example.com",
              mismatch: true,
            },
          }
          return Promise.resolve(Response.json({ status: "approved" }))
        }
        return respond(path, options)
      })
      const view = render(
        <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
      )
      await screen.findByRole("dialog", { name: "Connect to the Hub" })
      const frame = screen.getByTitle("Demo prototype")
      if (open) {
        fireEvent.click(screen.getByRole("button", { name: "Close connection dialog" }))
        fireEvent.click(screen.getByRole("button", { name: /^(?:Connect to )?Hub$/ }))
        fireEvent.click(
          within(screen.getByRole("complementary", { name: "Hub" })).getByRole("button", {
            name: "Connect to the Hub",
          }),
        )
      } else {
        fireEvent.click(
          within(screen.getByRole("dialog", { name: "Connect to the Hub" })).getByRole("button", {
            name: "Connect to the Hub",
          }),
        )
      }
      await screen.findByText(/Make sure your browser shows the same code/)
      await act(() => vi.advanceTimersByTimeAsync(3_000))
      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Connect to the Hub" }),
        ).not.toBeInTheDocument(),
      )
      expect(screen.getByRole("button", { name: /^(?:Connect to )?Hub$/ })).toHaveAttribute(
        "aria-expanded",
        String(open),
      )
      expect(Boolean(screen.queryByRole("complementary", { name: "Hub" }))).toBe(open)
      expect(screen.getByTitle("Demo prototype")).toBe(frame)
      view.unmount()
    },
  )

  it("opens browser approval from either entry point, handles browser failure, and reuses the saved connection", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const pairing = {
      verificationUrl: "https://team.example.com/canvas/pair/ABCD",
      userCode: "ABCD",
    }
    let status: HubStatus = {
      state: "disconnected",
      repository: "github/prototype",
      branch: "prototype/first",
      hubOrigin: "https://team.example.com",
      discovery: { state: "absent" },
    }
    let connections = 0
    let approve = false
    const fetch = vi.fn((path: RequestInfo | URL) => {
      let data: object = {
        name: "First",
        stats: {
          ...publicationState.stats,
          repository: "github/prototype",
          branch: status.branch,
          remoteBranch: {
            state: "absent",
            repository: "github/prototype",
            branch: status.branch,
            commitSha: publicationState.stats.commitSha,
          },
        },
      }
      if (isHubStatusRequest(path)) data = status
      if (path === "/api/hub/connect") {
        connections += 1
        status = { ...status, state: "pairing", pairing }
        data = connections <= 2 ? { ...pairing, browserError: "No browser available." } : pairing
      }
      if (path === "/api/hub/poll") {
        data = { status: approve ? "approved" : "pending" }
        if (approve) status = { ...status, state: "undiscovered", pairing: undefined }
      }
      return Promise.resolve(
        new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }),
      )
    })
    vi.stubGlobal("fetch", fetch)
    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const dialog = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    expect(connections).toBe(0)
    fireEvent.click(within(dialog).getByRole("button", { name: "Connect to the Hub" }))
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent("Could not open your browser"),
    )
    expect(within(dialog).getByRole("link", { name: "Connect to the Hub" })).toHaveAttribute(
      "href",
      pairing.verificationUrl,
    )
    expect(within(dialog).getByRole("link", { name: "https://team.example.com" })).toBeVisible()
    expect(within(dialog).queryByRole("textbox", { name: "Hub URL" })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: "Close connection dialog" }))
    fireEvent.click(screen.getByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    const sidebar = screen.getByRole("complementary", { name: "Hub" })
    fireEvent.click(within(sidebar).getByRole("button", { name: "Connect to the Hub" }))
    await waitFor(() => expect(connections).toBe(2))
    const reopenedDialog = screen.getByRole("dialog", { name: "Connect to the Hub" })
    await waitFor(() =>
      expect(within(reopenedDialog).getByRole("alert")).toHaveTextContent(
        "Could not open your browser",
      ),
    )
    expect(
      within(reopenedDialog).getByRole("link", { name: "Connect to the Hub" }),
    ).toHaveAttribute("href", pairing.verificationUrl)
    expect(within(sidebar).queryByRole("textbox")).not.toBeInTheDocument()
    expect(
      within(sidebar).queryByRole("link", { name: "Connect to the Hub" }),
    ).not.toBeInTheDocument()
    expect(within(sidebar).queryByText(/One approval/)).not.toBeInTheDocument()
    fireEvent.click(within(reopenedDialog).getByRole("button", { name: "Close connection dialog" }))
    await waitFor(() =>
      expect(within(sidebar).getByRole("button", { name: "Connect to the Hub" })).toHaveFocus(),
    )
    expect(screen.queryByRole("dialog", { name: "Connect to the Hub" })).not.toBeInTheDocument()
    fireEvent.click(within(sidebar).getByRole("button", { name: "Connect to the Hub" }))
    await waitFor(() => expect(connections).toBe(3))
    expect(screen.getAllByRole("dialog", { name: "Connect to the Hub" })).toHaveLength(1)
    await waitFor(() =>
      expect(
        within(screen.getByRole("dialog", { name: "Connect to the Hub" })).queryByRole("alert"),
      ).not.toBeInTheDocument(),
    )
    approve = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Connect to the Hub" })).not.toBeInTheDocument(),
    )
    expect(
      screen.getByText("This branch won't appear in Hub until you publish."),
    ).toBeInTheDocument()
    view.unmount()

    status = { ...status, branch: "prototype/second" }
    const second = render(
      <App config={{ name: "Second", prototypeUrl: "http://localhost:4322/", token: "local" }} />,
    )
    await screen.findByRole("button", { name: "Second" })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(screen.queryByRole("dialog", { name: "Connect to the Hub" })).not.toBeInTheDocument()
    expect(connections).toBe(3)
    second.unmount()
  })
  it("reopens URL selection after approving and disconnecting in the same session", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const pairing = {
      verificationUrl: "https://team.example.com/canvas/pair/ABCD",
      userCode: "ABCD",
    }
    let status: HubStatus = {
      state: "disconnected",
      repository: "github/prototype",
      branch: "prototype/first",
      hubOrigin: "https://team.example.com",
    }
    let connections = 0
    vi.stubGlobal(
      "fetch",
      vi.fn((path: RequestInfo | URL, init?: RequestInit) => {
        let data: object = {
          ...publicationState,
          stats: {
            ...publicationState.stats,
            repository: status.repository,
            branch: status.branch,
          },
        }
        if (path === "/api/hub/connect") {
          connections += 1
          const currentPairing = {
            ...pairing,
            verificationUrl: `${status.hubOrigin}/canvas/pair/ABCD`,
          }
          status = { ...status, state: "pairing", pairing: currentPairing }
          data = currentPairing
        }
        if (path === "/api/hub/poll") {
          status = { ...status, state: "undiscovered", pairing: undefined }
          data = { status: "approved" }
        }
        if (path === "/api/hub/disconnect") {
          status = { ...status, state: "disconnected" }
        }
        if (path === "/api/hub/origin") {
          expect(init?.body).toBe(JSON.stringify({ origin: "https://new.example.com" }))
          status = { ...status, hubOrigin: "https://new.example.com" }
        }
        if (isHubStatusRequest(path)) data = status
        return Promise.resolve(Response.json(data))
      }),
    )
    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const initial = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    fireEvent.click(within(initial).getByRole("button", { name: "Connect to the Hub" }))
    await screen.findByText(/Make sure your browser shows the same code/)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Connect to the Hub" })).not.toBeInTheDocument(),
    )
    fireEvent.click(screen.getByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    fireEvent.click(await screen.findByRole("button", { name: "Edit Hub" }))
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }))
    const reopened = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    expect(connections).toBe(1)
    expect(within(reopened).getByRole("link", { name: "https://team.example.com" })).toBeVisible()
    fireEvent.click(within(reopened).getByRole("button", { name: "Edit Hub URL" }))
    const input = within(reopened).getByRole("textbox", { name: "Hub URL" })
    await waitFor(() => expect(input).toHaveFocus())
    fireEvent.change(input, { target: { value: "https://new.example.com" } })
    fireEvent.click(within(reopened).getByRole("button", { name: "Connect to the Hub" }))
    const approval = await within(reopened).findByRole("link", { name: "Connect to the Hub" })
    expect(approval).toHaveAttribute("href", "https://new.example.com/canvas/pair/ABCD")
    expect(within(reopened).getByRole("link", { name: "https://new.example.com" })).toBeVisible()
    expect(within(reopened).queryByRole("textbox", { name: "Hub URL" })).not.toBeInTheDocument()
    expect(connections).toBe(2)
    view.unmount()
  })

  it("abandons an approval, including one still opening, so it never polls or reconnects", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const pairing = {
      verificationUrl: "https://old.example.com/canvas/pair/ABCD",
      userCode: "ABCD",
    }
    let status: HubStatus = {
      state: "disconnected",
      repository: "github/prototype",
      hubOrigin: "https://old.example.com",
    }
    let resolveConnect: (() => void) | null = null
    const cancels: unknown[] = []
    let polls = 0
    const fetch = vi.fn((path: RequestInfo | URL, init?: RequestInit) => {
      let data: object = { name: "First", stats: publicationState.stats }
      if (path === "/api/hub/connect") {
        status = { ...status, state: "pairing", pairing }
        if (resolveConnect === null)
          return new Promise<Response>(
            (resolve) => (resolveConnect = () => resolve(Response.json(pairing))),
          )
        data = pairing
      }
      if (path === "/api/hub/pair/cancel") {
        cancels.push(JSON.parse(init?.body as string))
        status = { ...status, state: "disconnected", pairing: undefined }
      }
      if (path === "/api/hub/poll") {
        polls += 1
        data = { status: "approved" }
        status = { ...status, state: "undiscovered", pairing: undefined }
      }
      if (path === "/api/hub/origin") {
        status = { ...status, hubOrigin: "https://new.example.com" }
        data = { hubOrigin: status.hubOrigin }
      }
      if (isHubStatusRequest(path)) data = status
      return Promise.resolve(Response.json(data))
    })
    vi.stubGlobal("fetch", fetch)
    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const dialog = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Connect to the Hub" }))
    await within(dialog).findByRole("button", { name: "Opening browser…" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel and change Hub" }))
    await waitFor(() => expect(resolveConnect).not.toBeNull())
    resolveConnect!()
    const input = await within(dialog).findByLabelText("Hub URL", {
      selector: "input:not([readonly])",
    })
    expect(cancels).toEqual([{ userCode: "ABCD" }])
    expect(within(dialog).queryByRole("group", { name: "Browser approval" })).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(6_000))
    expect(polls).toBe(0)

    fireEvent.change(input, { target: { value: "https://new.example.com" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Connect to the Hub" }))
    await within(dialog).findByRole("group", { name: "Browser approval" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel and change Hub" }))
    await within(dialog).findByLabelText("Hub URL", { selector: "input:not([readonly])" })
    expect(cancels).toEqual([{ userCode: "ABCD" }, { userCode: "ABCD" }])
    await act(() => vi.advanceTimersByTimeAsync(6_000))
    expect(polls).toBe(0)
    expect(screen.getByRole("dialog", { name: "Connect to the Hub" })).toBeInTheDocument()
    view.unmount()
  })

  it("cancels both a stale visible approval and the replacement a reconnect created", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const stale = { verificationUrl: "https://old.example.com/canvas/pair/OLD1", userCode: "OLD1" }
    const replacement = {
      verificationUrl: "https://old.example.com/canvas/pair/NEW2",
      userCode: "NEW2",
    }
    let status: HubStatus = {
      state: "pairing",
      repository: "github/prototype",
      hubOrigin: "https://old.example.com",
      pairing: stale,
    }
    let resolveConnect: (() => void) | null = null
    const cancels: unknown[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn((path: RequestInfo | URL, init?: RequestInit) => {
        let data: object = { name: "First", stats: publicationState.stats }
        if (path === "/api/hub/connect")
          return new Promise<Response>(
            (resolve) =>
              (resolveConnect = () => {
                status = { ...status, pairing: replacement }
                resolve(Response.json(replacement))
              }),
          )
        if (path === "/api/hub/pair/cancel") {
          const { userCode } = JSON.parse(init?.body as string) as { userCode: string }
          cancels.push(userCode)
          if (status.pairing?.userCode === userCode)
            status = { ...status, state: "disconnected", pairing: undefined }
        }
        if (path === "/api/hub/poll") data = { status: "pending" }
        if (isHubStatusRequest(path)) data = status
        return Promise.resolve(Response.json(data))
      }),
    )
    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const initial = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    fireEvent.click(within(initial).getByRole("button", { name: "Close connection dialog" }))
    fireEvent.click(screen.getByRole("button", { name: /^(?:Connect to )?Hub$/ }))
    fireEvent.click(
      within(screen.getByRole("complementary", { name: "Hub" })).getByRole("button", {
        name: "Connect to the Hub",
      }),
    )
    await waitFor(() => expect(resolveConnect).not.toBeNull())
    const dialog = screen.getByRole("dialog", { name: "Connect to the Hub" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel and change Hub" }))
    resolveConnect!()
    await within(dialog).findByLabelText("Hub URL", { selector: "input:not([readonly])" })
    expect(cancels).toEqual(["OLD1", "NEW2"])
    expect(status.pairing).toBeUndefined()
    view.unmount()
  })

  it("keeps the approval visible while cancel overlaps an approving poll and status refresh", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const pairing = {
      verificationUrl: "https://old.example.com/canvas/pair/ABCD",
      userCode: "ABCD",
    }
    let status: HubStatus = {
      state: "pairing",
      repository: "github/prototype",
      hubOrigin: "https://old.example.com",
      pairing,
    }
    let releasePoll: (() => void) | null = null
    let releaseCancel: (() => void) | null = null
    let polls = 0
    vi.stubGlobal(
      "fetch",
      vi.fn((path: RequestInfo | URL) => {
        let data: object = { name: "First", stats: publicationState.stats }
        if (path === "/api/hub/poll") {
          polls += 1
          return new Promise<Response>(
            (resolve) =>
              (releasePoll = () => {
                status = { ...status, state: "undiscovered", pairing: undefined }
                resolve(Response.json({ status: "approved" }))
              }),
          )
        }
        if (path === "/api/hub/pair/cancel")
          return new Promise<Response>(
            (resolve) =>
              (releaseCancel = () => {
                status = { ...status, state: "disconnected", pairing: undefined }
                resolve(Response.json({}))
              }),
          )
        if (isHubStatusRequest(path)) data = status
        return Promise.resolve(Response.json(data))
      }),
    )
    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const dialog = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    await within(dialog).findByRole("group", { name: "Browser approval" })
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(polls).toBe(1)
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel and change Hub" }))
    await waitFor(() => expect(releaseCancel).not.toBeNull())
    act(() => releasePoll!())
    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    await waitFor(() => expect(status.state).toBe("undiscovered"))
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(screen.getByRole("dialog", { name: "Connect to the Hub" })).toBe(dialog)
    expect(within(dialog).getByRole("group", { name: "Browser approval" })).toBeInTheDocument()
    expect(polls).toBe(1)
    act(() => releaseCancel!())
    await within(dialog).findByLabelText("Hub URL", { selector: "input:not([readonly])" })
    await act(() => vi.advanceTimersByTimeAsync(6_000))
    expect(polls).toBe(1)
    expect(screen.getByRole("dialog", { name: "Connect to the Hub" })).toBe(dialog)
    view.unmount()
  })

  it("keeps a pending approval and reports the error when cancel fails", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    const pairing = {
      verificationUrl: "https://old.example.com/canvas/pair/ABCD",
      userCode: "ABCD",
    }
    const status: HubStatus = {
      state: "pairing",
      repository: "github/prototype",
      hubOrigin: "https://old.example.com",
      pairing,
    }
    let polls = 0
    vi.stubGlobal(
      "fetch",
      vi.fn((path: RequestInfo | URL) => {
        let data: object = { name: "First", stats: publicationState.stats }
        if (path === "/api/hub/pair/cancel")
          return Promise.resolve(Response.json({ error: "Cancel failed." }, { status: 500 }))
        if (path === "/api/hub/poll") {
          polls += 1
          data = { status: "pending" }
        }
        if (isHubStatusRequest(path)) data = status
        return Promise.resolve(Response.json(data))
      }),
    )
    const view = render(
      <App config={{ name: "First", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    const dialog = await screen.findByRole("dialog", { name: "Connect to the Hub" })
    await within(dialog).findByRole("group", { name: "Browser approval" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel and change Hub" }))
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(/Cancel failed/),
    )
    expect(within(dialog).getByRole("group", { name: "Browser approval" })).toBeInTheDocument()
    expect(within(dialog).getByRole("link", { name: "https://old.example.com" })).toBeVisible()
    expect(within(dialog).queryByRole("textbox", { name: "Hub URL" })).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(polls).toBe(1)
    view.unmount()
  })
})
