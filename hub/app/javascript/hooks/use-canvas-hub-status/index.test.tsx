import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { importedPrototype, publicationHub } from "@utils/resolve-prototype-publication/fixtures"
import { useHubStatus } from "."

function mount(fetch: (path: string) => Promise<Response>) {
  vi.useFakeTimers()
  vi.stubGlobal("fetch", fetch)
  const props = {
    token: "local",
    onStatus: vi.fn(),
    onError: vi.fn(),
    onTimeout: vi.fn(),
  }
  return { ...renderHook(useHubStatus, { initialProps: props }), props }
}

describe("useHubStatus()", () => {
  it("applies a slow Hub poll instead of superseding it on every tick", async () => {
    let finish: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string) => {
      if (path === "/api/hub/status")
        return new Promise<Response>((resolve) => {
          finish = resolve
        })
      if (path === "/api/hub/open") return Promise.resolve(Response.json(publicationHub))
      throw new Error(`Unexpected Hub request: ${path}`)
    })
    const { result } = mount(fetch)
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => vi.advanceTimersByTimeAsync(45_000))
    expect(fetch.mock.calls.filter(([path]) => path === "/api/hub/status")).toHaveLength(1)
    const status = { ...publicationHub, state: "connected", prototype: importedPrototype }
    await act(async () => {
      if (!finish) throw new Error("Expected a pending Hub poll.")
      finish(Response.json(status))
      await Promise.resolve()
    })
    expect(result.current.status).toEqual(status)
  })

  it("waits for the latest status without duplicating an early request", async () => {
    let finishInitial!: (response: Response) => void
    let finishLatest!: (response: Response) => void
    const fetch = vi.fn((path: string) => {
      if (path === "/api/hub/open")
        return new Promise<Response>((resolve) => {
          finishInitial = resolve
        })
      if (path === "/api/hub/activity")
        return new Promise<Response>((resolve) => {
          finishLatest = resolve
        })
      throw new Error(`Unexpected Hub request: ${path}`)
    })
    const { result, props } = mount(fetch)
    let waiting!: ReturnType<typeof result.current.waitForStatus>
    act(() => {
      waiting = result.current.waitForStatus()
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(fetch).toHaveBeenCalledTimes(1)

    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    const latest = { ...publicationHub, prototype: { ...importedPrototype, name: "Latest" } }
    await act(async () => {
      finishLatest(Response.json(latest))
      finishInitial(Response.json(publicationHub))
      expect(await waiting).toEqual(latest)
    })
    expect(result.current.status).toEqual(latest)
    expect(props.onTimeout).not.toHaveBeenCalled()
  })

  it("announces a timeout without reporting an error and applies the late Hub status", async () => {
    let finish!: (response: Response) => void
    const { result, props } = mount(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    )
    await act(() => vi.advanceTimersByTimeAsync(0))

    let waiting!: ReturnType<typeof result.current.waitForStatus>
    const settled = vi.fn()
    act(() => {
      waiting = result.current.waitForStatus()
      void waiting.then(settled)
    })
    await act(() => vi.advanceTimersByTimeAsync(2_999))
    expect(settled).not.toHaveBeenCalled()
    expect(props.onTimeout).not.toHaveBeenCalled()
    expect(props.onError).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(await waiting).toBeNull()
    expect(props.onTimeout).toHaveBeenCalledOnce()
    expect(props.onError).not.toHaveBeenCalled()

    const status = { ...publicationHub, state: "connected", prototype: importedPrototype }
    await act(async () => {
      finish(Response.json(status))
      await Promise.resolve()
    })
    expect(result.current.status).toEqual(status)
    expect(props.onStatus).toHaveBeenCalledWith(status)
    expect(props.onError).not.toHaveBeenCalled()
  })

  it("waits for a Hub selection before returning its status", async () => {
    let finishInitial!: (response: Response) => void
    let finishSelection!: (response: Response) => void
    const selected = {
      ...publicationHub,
      state: "connected" as const,
      hubOrigin: "https://new.example.com",
      prototype: { ...importedPrototype, name: "Selected" },
    }
    const fetch = vi.fn((path: string) => {
      if (path === "/api/hub/open")
        return new Promise<Response>((resolve) => {
          finishInitial = resolve
        })
      if (path === "/api/hub/origin")
        return new Promise<Response>((resolve) => {
          finishSelection = resolve
        })
      if (path === "/api/hub/status") return Promise.resolve(Response.json(selected))
      throw new Error(`Unexpected Hub request: ${path}`)
    })
    const { result } = mount(fetch)
    await act(() => vi.advanceTimersByTimeAsync(0))

    let selecting!: Promise<void>
    let waitingBefore!: ReturnType<typeof result.current.waitForStatus>
    let waitingAfter!: ReturnType<typeof result.current.waitForStatus>
    let settled = 0
    act(() => {
      waitingBefore = result.current.waitForStatus()
      selecting = result.current.select(selected.hubOrigin)
      waitingAfter = result.current.waitForStatus()
      void Promise.all([waitingBefore, waitingAfter]).then(() => {
        settled += 1
      })
    })
    await act(async () => {
      finishInitial(Response.json(publicationHub))
      await Promise.resolve()
    })
    expect(settled).toBe(0)

    await act(async () => {
      finishSelection(Response.json({ hubOrigin: selected.hubOrigin }))
      await selecting
      expect(await waitingBefore).toEqual(selected)
      expect(await waitingAfter).toEqual(selected)
    })
  })

  it("uses a fallback when a Hub selection does not finish in time", async () => {
    let finishSelection!: (response: Response) => void
    const selected = {
      ...publicationHub,
      state: "connected" as const,
      hubOrigin: "https://new.example.com",
      prototype: { ...importedPrototype, name: "Selected" },
    }
    const { result, props } = mount((path) => {
      if (path === "/api/hub/origin")
        return new Promise<Response>((resolve) => {
          finishSelection = resolve
        })
      if (path === "/api/hub/status") return Promise.resolve(Response.json(selected))
      return Promise.resolve(Response.json(publicationHub))
    })
    await act(() => vi.advanceTimersByTimeAsync(0))

    let selecting!: Promise<void>
    let waiting!: ReturnType<typeof result.current.waitForStatus>
    act(() => {
      selecting = result.current.select("https://new.example.com")
      waiting = result.current.waitForStatus()
    })
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(await waiting).toBeNull()
    expect(props.onTimeout).toHaveBeenCalledOnce()
    expect(props.onError).not.toHaveBeenCalled()
    await act(async () => {
      finishSelection(Response.json({ hubOrigin: "https://new.example.com" }))
      await selecting
    })
    expect(result.current.status).toEqual(selected)
    expect(props.onError).not.toHaveBeenCalled()
  })

  it("ignores a pending response after unmount", async () => {
    let finish: ((response: Response) => void) | undefined
    const { unmount, props } = mount(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    )
    await act(() => vi.advanceTimersByTimeAsync(0))
    unmount()
    await act(async () => {
      if (!finish) throw new Error("Expected a pending Hub request.")
      finish(Response.json(publicationHub))
      await Promise.resolve()
    })
    expect(props.onStatus).not.toHaveBeenCalled()
    expect(props.onError).not.toHaveBeenCalled()
  })

  it("ignores an old token's response after the new connection loads", async () => {
    let finish: ((response: Response) => void) | undefined
    const current = { ...publicationHub, hubOrigin: "https://new.example.com" }
    const fetch = vi
      .fn<(path: string) => Promise<Response>>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve
          }),
      )
      .mockResolvedValue(Response.json(current))
    const { result, rerender, props } = mount(fetch)
    await act(() => vi.advanceTimersByTimeAsync(0))
    rerender({ ...props, token: "new" })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(async () => {
      if (!finish) throw new Error("Expected the previous Hub request.")
      finish(Response.json(publicationHub))
      await Promise.resolve()
    })
    expect(result.current.status).toEqual(current)
    expect(props.onStatus).toHaveBeenCalledExactlyOnceWith(current)
  })

  it("retains checkout identity when a later Hub read fails", async () => {
    const fetch = vi
      .fn<(path: string) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json(publicationHub))
      .mockRejectedValueOnce(new Error("Offline"))
    const { result, props } = mount(fetch)
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(async () => {
      const refreshing = result.current.refresh()
      expect(await result.current.waitForStatus()).toBeNull()
      await refreshing
    })
    expect(result.current.status).toMatchObject({
      state: "unavailable",
      repository: publicationHub.repository,
      branch: publicationHub.branch,
      hubOrigin: publicationHub.hubOrigin,
    })
    expect(props.onError).toHaveBeenCalledWith(expect.stringMatching(/Hub connection.*extension/))
    expect(props.onTimeout).not.toHaveBeenCalled()
  })

  it("reports a background Hub failure only after two consecutive checks", async () => {
    const connected = { ...publicationHub, state: "connected", prototype: importedPrototype }
    const fetch = vi.fn((path: string) =>
      path === "/api/hub/open"
        ? Promise.resolve(Response.json(connected))
        : Promise.reject(new Error("Offline")),
    )
    const { result, props } = mount(fetch)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current.status).toEqual(connected)

    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status).toEqual(connected)
    expect(props.onError).not.toHaveBeenCalled()
    expect(await result.current.waitForStatus()).toEqual(connected)

    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status?.state).toBe("unavailable")
    expect(props.onError).toHaveBeenCalledOnce()
  })

  it("retains Hub state after one unavailable response and resets the count on recovery", async () => {
    const connected = { ...publicationHub, state: "connected", prototype: importedPrototype }
    let response: object = connected
    const { result, props } = mount(() => Promise.resolve(Response.json(response)))
    await act(() => vi.advanceTimersByTimeAsync(0))

    response = { state: "unavailable", message: "Hub verification unavailable." }
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status).toEqual(connected)
    expect(props.onStatus).toHaveBeenCalledTimes(1)
    expect(await result.current.waitForStatus()).toEqual(connected)

    response = connected
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    response = { state: "unavailable", message: "Hub verification unavailable." }
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status).toEqual(connected)
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status?.state).toBe("unavailable")

    response = { state: "denied", message: "Access revoked." }
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status?.state).toBe("denied")
  })

  it("reports lost Hub access on the first background check", async () => {
    const fetch = vi.fn((path: string) =>
      Promise.resolve(
        path === "/api/hub/open"
          ? Response.json(publicationHub)
          : Response.json({ error: "Access revoked." }, { status: 403 }),
      ),
    )
    const { result, props } = mount(fetch)
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status?.state).toBe("unavailable")
    expect(props.onError).toHaveBeenCalledWith("Access revoked.")
  })

  it("does not retain another branch's status when an unavailable response changes identity", async () => {
    const connected = { ...publicationHub, state: "connected", prototype: importedPrototype }
    const unavailable = { state: "unavailable", branch: "another-branch" }
    const { result } = mount((path) =>
      Promise.resolve(Response.json(path === "/api/hub/open" ? connected : unavailable)),
    )
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(result.current.status).toEqual(unavailable)
  })
})
