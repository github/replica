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
    await act(async () => result.current.refresh())
    expect(result.current.status).toMatchObject({
      state: "unavailable",
      repository: publicationHub.repository,
      branch: publicationHub.branch,
      hubOrigin: publicationHub.hubOrigin,
    })
    expect(props.onError).toHaveBeenCalledWith(expect.stringMatching(/Hub connection.*extension/))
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
