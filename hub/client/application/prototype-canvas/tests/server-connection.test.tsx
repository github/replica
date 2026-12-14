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
  it("recovers from a failed scan and starts only the selected script on request", async () => {
    const reload = observeReload()
    const scanError = "Could not scan for running servers."
    const startupError = "The dev server exited before it was ready."
    const script = { id: "revision:serve", invocation: "npm run serve" }
    const discovery = {
      servers: [],
      warnings: [],
      development: { scripts: [{ id: "revision:dev", invocation: "npm run dev" }, script] },
    }
    const { fetch } = sharingFixture(undefined, { state: "unconfigured" })
    const respond = fetch.getMockImplementation()!
    let finishScan!: (response: Response) => void
    const pendingScan = new Promise<Response>((resolve) => {
      finishScan = resolve
    })
    let finishStart!: (response: Response) => void
    const pendingStart = new Promise<Response>((resolve) => {
      finishStart = resolve
    })
    let scanAttempts = 0
    let startAttempts = 0
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/servers") {
        scanAttempts += 1
        return scanAttempts === 2 ? pendingScan : Response.json(discovery)
      }
      if (path === "/api/server/start") {
        startAttempts += 1
        return startAttempts === 1 ? pendingStart : Response.json({ connected: true })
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

    await screen.findByRole("button", { name: "Start dev server: npm run serve" })
    const scan = screen.getByRole("button", { name: "Scan again" })
    fireEvent.click(scan)
    expect(scan).toBeDisabled()
    fireEvent.click(scan)
    const startWhileScanning = screen.queryByRole("button", {
      name: "Start dev server: npm run serve",
    })
    if (startWhileScanning) fireEvent.click(startWhileScanning)
    expect(scanAttempts).toBe(2)
    expect(startAttempts).toBe(0)
    await act(async () => {
      finishScan(Response.json({ error: scanError }, { status: 500 }))
      await pendingScan
    })

    expect(await screen.findByText(scanError)).toBeVisible()
    expect(screen.queryByTitle("Demo prototype")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Prototype address" })).toBeDisabled()
    fireEvent.click(scan)
    const start = await screen.findByRole("button", { name: "Start dev server: npm run serve" })
    const otherStart = screen.getByRole("button", { name: "Start dev server: npm run dev" })
    expect(screen.queryByText(scanError)).not.toBeInTheDocument()
    expect(startAttempts).toBe(0)

    fireEvent.click(start)
    expect(scan).toBeDisabled()
    expect(start).toBeDisabled()
    expect(otherStart).toBeDisabled()
    fireEvent.click(scan)
    fireEvent.click(start)
    expect(scanAttempts).toBe(3)
    expect(startAttempts).toBe(1)
    await act(async () => {
      finishStart(Response.json({ error: startupError }, { status: 500 }))
      await pendingStart
    })

    expect(await screen.findByText(startupError)).toBeVisible()
    expect(await screen.findByText("Dev server did not bind.")).toBeVisible()
    expect(reload).not.toHaveBeenCalled()
    await waitFor(() => expect(start).toBeEnabled())
    fireEvent.click(start)
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    const startRequest = [
      "/api/server/start",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ script: script.id }) }),
    ]
    expect(fetch.mock.calls.filter(([path]) => path === "/api/server/start")).toEqual([
      startRequest,
      startRequest,
    ])
  })

  it("retries a failed connection and keeps the selected appearance after reload", async () => {
    const reload = observeReload()
    const prototypeUrl = "http://[::1]:4321/"
    const connectError = "Could not connect to that server."
    const connectServer = vi
      .fn<(options?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ error: connectError }, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ connected: true }))
    const config = { name: "Demo", token: "local" }
    const { fetch } = sharingFixture(undefined, { state: "unconfigured" })
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/servers")
        return Response.json({ servers: [{ url: prototypeUrl, pid: 123, command: "node" }] })
      if (path === "/api/server/status") return Response.json({ message: "" })
      if (path === "/api/server/connect") return connectServer(options)
      return respond(path, options)
    })
    const { unmount } = render(<App config={{ ...config, prototypeUrl: null }} />)
    const connect = await screen.findByRole("button", { name: "Connect to http://localhost:4321/" })
    const dark = screen.getByRole("button", { name: "Dark appearance" })
    fireEvent.click(dark)
    expect(dark).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(connect)
    expect(await screen.findByText(connectError)).toBeVisible()
    expect(reload).not.toHaveBeenCalled()
    await waitFor(() => expect(connect).toBeEnabled())
    fireEvent.click(connect)
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(connectServer).toHaveBeenCalledTimes(2)
    for (const [options] of connectServer.mock.calls) {
      expect(options).toMatchObject({
        method: "POST",
        body: JSON.stringify({ url: prototypeUrl }),
      })
    }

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
