import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { App } from ".."
import { sharingFixture } from "./sharing-fixture"

function observeReload() {
  const reload = vi.fn()
  vi.stubGlobal(
    "window",
    new Proxy(window, {
      get(target, key) {
        return key === "location"
          ? { ...target.location, reload }
          : (Reflect.get(target, key, target) as unknown)
      },
    }),
  )
  return reload
}

describe("App() server connection", () => {
  it("keeps the shell usable after a failed scan and only starts on request", async () => {
    const reload = observeReload()
    const scanError = "Could not scan for running servers."
    const startupError = "The dev server exited before it was ready."
    const script = { id: "revision:dev", invocation: "npm run dev" }
    const { fetch } = sharingFixture(undefined, { state: "unconfigured" })
    const respond = fetch.getMockImplementation()!
    let scanFailed = true
    let startAttempts = 0
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/servers")
        return scanFailed
          ? Response.json({ error: scanError }, { status: 500 })
          : Response.json({ servers: [], warnings: [], development: { scripts: [script] } })
      if (path === "/api/server/start") {
        startAttempts += 1
        return startAttempts === 1
          ? Response.json({ error: startupError }, { status: 500 })
          : Response.json({ connected: true })
      }
      if (path === "/api/server/status")
        return Response.json({
          message: "",
          startup: startAttempts === 1 ? { output: "Dev server did not bind." } : undefined,
        })
      if (path === "/api/prototype/status") return Response.json({ available: false })
      return respond(path, options)
    })
    render(
      <App config={{ name: "Demo", prototypeUrl: null, token: "local", monitorPrototype: true }} />,
    )

    expect(await screen.findByText(scanError)).toBeVisible()
    expect(screen.queryByTitle("Demo prototype")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Prototype address" })).toBeDisabled()
    scanFailed = false
    fireEvent.click(screen.getByRole("button", { name: "Scan again" }))
    const start = await screen.findByRole("button", { name: "Start dev server" })
    expect(screen.queryByText(scanError)).not.toBeInTheDocument()
    expect(startAttempts).toBe(0)

    fireEvent.click(start)
    expect(await screen.findByText(startupError)).toBeVisible()
    expect(await screen.findByText("Dev server did not bind.")).toBeVisible()
    expect(reload).not.toHaveBeenCalled()
    await waitFor(() => expect(start).toBeEnabled())
    expect(fetch).toHaveBeenCalledWith(
      "/api/server/start",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ script: script.id }) }),
    )
    fireEvent.click(start)
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(startAttempts).toBe(2)
  })

  it("keeps the selected appearance when the panel reloads into the connected preview", async () => {
    const reload = observeReload()
    const prototypeUrl = "http://localhost:4321/"
    const config = { name: "Demo", token: "local" }
    const { fetch } = sharingFixture(undefined, { state: "unconfigured" })
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/servers")
        return Response.json({ servers: [{ url: prototypeUrl, pid: 123, command: "node" }] })
      if (path === "/api/server/status") return Response.json({ message: "" })
      if (path === "/api/server/connect") return Response.json({ connected: true })
      return respond(path, options)
    })
    const { unmount } = render(<App config={{ ...config, prototypeUrl: null }} />)
    const connect = await screen.findByRole("button", { name: `Connect to ${prototypeUrl}` })
    const dark = screen.getByRole("button", { name: "Dark appearance" })
    fireEvent.click(dark)
    expect(dark).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(connect)
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(fetch).toHaveBeenCalledWith(
      "/api/server/connect",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ url: prototypeUrl }) }),
    )

    unmount()
    render(<App config={{ ...config, prototypeUrl }} />)
    await act(async () => {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    })
    expect(screen.getByRole("button", { name: "Dark appearance" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.getByTitle("Demo prototype")).toHaveStyle({ colorScheme: "dark" })
  })

  it("reports interrupted health checks and reloads only when the server stops", async () => {
    vi.useFakeTimers()
    const reload = observeReload()
    const healthError = "Could not check prototype status."
    const { fetch } = sharingFixture(undefined, { state: "unconfigured" })
    const respond = fetch.getMockImplementation()!
    let available = true
    let healthFailed = false
    fetch.mockImplementation((path, options) => {
      if (path !== "/api/prototype/status") return respond(path, options)
      return Promise.resolve(
        healthFailed
          ? Response.json({ error: healthError }, { status: 500 })
          : Response.json({ available }),
      )
    })
    render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: "http://localhost:4321/",
          token: "local",
          monitorPrototype: true,
        }}
      />,
    )
    await act(async () => vi.advanceTimersByTimeAsync(0))
    expect(reload).not.toHaveBeenCalled()

    healthFailed = true
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(screen.getByText(healthError)).toBeVisible()
    expect(screen.getByTitle("Demo prototype")).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()

    healthFailed = false
    available = false
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(reload).toHaveBeenCalledOnce()
  })
})
