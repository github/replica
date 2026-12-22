import { act, fireEvent, render, renderHook } from "@testing-library/react"
import { createRef, useLayoutEffect } from "react"
import { describe, expect, it, vi } from "vitest"

import { publicationHub } from "@utils/resolve-prototype-publication/fixtures"
import { usePreviewNavigation } from "."

function mount() {
  const cancelClick = createRef<(() => void) | null>()
  const shellRef = createRef<HTMLElement>()
  return {
    ...renderHook(() =>
      usePreviewNavigation({
        prototypeUrl: "http://localhost:4321/",
        shellRef,
        cancelClick,
      }),
    ),
    cancelClick,
  }
}

function mountFrame() {
  const shellRef = createRef<HTMLElement>()
  const cancelClick = createRef<(() => void) | null>()
  let current: ReturnType<typeof usePreviewNavigation>

  function Preview() {
    const navigation = usePreviewNavigation({
      prototypeUrl: "http://localhost:4321/",
      shellRef,
      cancelClick,
    })
    useLayoutEffect(() => {
      current = navigation
    }, [navigation])
    return (
      <iframe
        key={navigation.frameKey}
        ref={navigation.frameRef}
        src={navigation.source}
        title="Prototype"
      />
    )
  }

  const view = render(<Preview />)
  return {
    result: {
      get current() {
        return current
      },
    },
    frame: view.getByTitle("Prototype"),
  }
}

describe("usePreviewNavigation()", () => {
  it("keeps invalid URL overrides available for diagnosis without breaking route reporting", () => {
    const { result } = mount()
    act(() =>
      result.current.replaceAddress(
        "http://localhost:4321/?q=hello%20world&rc.page.title=one&rc.page.title=two",
      ),
    )
    act(() =>
      result.current.reportRoute({ pathname: "/", search: "?q=hello+world&rc=1", hash: "" }),
    )
    expect(result.current.navigation.entries).toHaveLength(1)
    expect(new URL(result.current.address).searchParams.getAll("rc.page.title")).toEqual([
      "one",
      "two",
    ])
  })
  it("keeps Controls settings in the prototype address without creating navigation entries", () => {
    const { result } = mount()
    const frame = result.current.frameRef
    act(() => result.current.replaceAddress("http://localhost:4321/?rc.page.title=%22Changed%22"))
    act(() => result.current.reportRoute({ pathname: "/", search: "?rc=1", hash: "" }))
    expect(result.current.navigation.entries).toHaveLength(1)
    expect(new URL(result.current.address).searchParams.get("rc.page.title")).toBe('"Changed"')
    expect(result.current.source).toBe("http://localhost:4321/")
    expect(result.current.frameRef).toBe(frame)
    act(() => result.current.reportRoute({ pathname: "/", search: "?view=app", hash: "" }, true))
    expect(result.current.navigation.entries).toHaveLength(1)
    expect(new URL(result.current.address).searchParams.get("view")).toBe("app")
    act(() =>
      result.current.reportRoute({ pathname: "/next", search: "?view=app", hash: "#section" }),
    )
    expect(result.current.navigation.entries).toHaveLength(2)
    expect(new URL(result.current.address).searchParams.get("rc.page.title")).toBe('"Changed"')
  })
  it("loads proxy routes while keeping upstream addresses and history", () => {
    const { result } = renderHook(() =>
      usePreviewNavigation({
        prototypeUrl: "http://localhost:4321/start?q=1#section",
        previewUrl: "http://127.0.0.1:12345/start?q=1#section",
        shellRef: createRef<HTMLElement>(),
        cancelClick: createRef<(() => void) | null>(),
      }),
    )
    expect(result.current.source).toBe("http://127.0.0.1:12345/start?q=1#section")
    expect(result.current.address).toBe("http://localhost:4321/start?q=1#section")
    act(() => result.current.navigate("http://localhost:4321/next?q=2#form"))
    expect(result.current.source).toBe("http://127.0.0.1:12345/next?q=2#form")
    act(() => result.current.reportRoute({ pathname: "/nested", search: "?q=3", hash: "#last" }))
    expect(result.current.address).toBe("http://localhost:4321/nested?q=3#last")
    act(() => result.current.travel(0))
    expect(result.current.source).toBe("http://127.0.0.1:12345/start?q=1#section")
  })

  it("applies the start page once without replacing the frame", () => {
    const { result } = mount()
    const frame = result.current.frameRef
    act(() =>
      result.current.initialize({ ...publicationHub, localStartPage: "/settings?q=1#form" }),
    )
    expect(result.current.source).toBe("http://localhost:4321/settings?q=1#form")
    expect(result.current.address).toBe(result.current.source)
    act(() => result.current.initialize({ ...publicationHub, localStartPage: "/other" }))
    expect(result.current.address).toBe("http://localhost:4321/settings?q=1#form")
    expect(result.current.frameRef).toBe(frame)
  })

  it("rejects a start page outside the prototype origin", () => {
    const { result } = mount()
    expect(() =>
      result.current.initialize({
        ...publicationHub,
        localStartPage: "https://other.example.com/settings",
      }),
    ).toThrow("Hub returned a start page outside the prototype.")
    expect(result.current.source).toBe("http://localhost:4321/")
  })

  it("keeps route history until navigation replaces the forward entries", () => {
    const { result } = mount()
    const frame = result.current.frameRef
    const route = { pathname: "/settings", search: "?q=1", hash: "#form" }
    act(() => result.current.reportRoute(route))
    act(() => result.current.reportRoute(route))
    expect(result.current.navigation.entries).toHaveLength(2)
    act(() => result.current.travel(0))
    expect(result.current.address).toBe("http://localhost:4321/")
    act(() => result.current.navigate("http://localhost:4321/other"))
    expect(result.current.navigation.entries).toEqual([
      "http://localhost:4321/",
      "http://localhost:4321/other",
    ])
    expect(result.current.frameRef).toBe(frame)
  })

  it("ignores route reports from the page being left while history navigation loads", () => {
    const { result, frame } = mountFrame()
    const outgoing = { pathname: "/archive", search: "", hash: "" }
    const entries = [
      "http://localhost:4321/",
      "http://localhost:4321/projects",
      "http://localhost:4321/archive",
    ]
    act(() => result.current.reportRoute({ pathname: "/projects", search: "", hash: "" }))
    act(() => result.current.reportRoute(outgoing))

    act(() => result.current.travel(1))
    expect(frame).toHaveAttribute("src", entries[1])
    act(() => result.current.reportRoute(outgoing))
    expect(result.current.address).toBe(entries[1])
    expect(result.current.navigation.index).toBe(1)
    expect(result.current.navigation.entries).toEqual(entries)

    fireEvent.load(frame)
    act(() => result.current.reportRoute({ pathname: "/projects/details", search: "", hash: "" }))
    expect(result.current.address).toBe("http://localhost:4321/projects/details")
    expect(result.current.navigation.index).toBe(2)
    expect(result.current.navigation.entries).toEqual([
      "http://localhost:4321/",
      "http://localhost:4321/projects",
      "http://localhost:4321/projects/details",
    ])
  })

  it("ignores a late fragment report after navigating to a URL without a fragment", () => {
    const { result } = mountFrame()
    act(() => result.current.reportRoute({ pathname: "/projects", search: "", hash: "#details" }))
    act(() => result.current.navigate("http://localhost:4321/projects"))

    act(() => result.current.reportRoute({ pathname: "/projects", search: "", hash: "#details" }))
    expect(result.current.address).toBe("http://localhost:4321/projects")

    act(() => result.current.reportRoute({ pathname: "/next", search: "", hash: "" }))
    expect(result.current.address).toBe("http://localhost:4321/next")
  })

  it("keeps an empty fragment navigation in the current document", () => {
    const { result } = mountFrame()
    act(() => result.current.reportRoute({ pathname: "/projects", search: "", hash: "#details" }))
    act(() => result.current.navigate("http://localhost:4321/projects#"))

    act(() => result.current.reportRoute({ pathname: "/projects", search: "", hash: "" }))
    act(() => result.current.reportRoute({ pathname: "/projects", search: "", hash: "#details" }))
    expect(result.current.address).toBe("http://localhost:4321/projects#details")
  })

  it("accepts fragment-only routes when Controls parameters are in the address", () => {
    const { result } = mountFrame()
    act(() =>
      result.current.reportRoute({ pathname: "/projects", search: "?view=app", hash: "#details" }),
    )
    act(() =>
      result.current.replaceAddress(
        "http://localhost:4321/projects?view=app&rc=1&rc.page.title=%22Changed%22#details",
      ),
    )
    const destination =
      "http://localhost:4321/projects?view=app&rc=1&rc.page.title=%22Changed%22#form"
    act(() => result.current.navigate(destination))

    act(() =>
      result.current.reportRoute({ pathname: "/projects", search: "?view=app", hash: "#details" }),
    )
    expect(result.current.address).toBe(destination)

    act(() =>
      result.current.reportRoute({ pathname: "/projects", search: "?view=app", hash: "#form" }),
    )
    act(() => result.current.reportRoute({ pathname: "/next", search: "", hash: "" }))
    const next = new URL(result.current.address)
    expect(next.pathname).toBe("/next")
    expect(next.searchParams.get("rc.page.title")).toBe('"Changed"')
  })

  it.each([
    ["a different fragment", "?tag=first%20one&tag=second", "#details"],
    ["reordered query values", "?tag=second&tag=first%20one", "#form"],
    ["the requested destination", "?view=other", "#form"],
  ])("accepts %s before the iframe loads", (_, search, hash) => {
    const { result } = mountFrame()
    const outgoing = "http://localhost:4321/projects?tag=first%20one&tag=second#form"
    const requested = "http://localhost:4321/projects?view=other#form"
    const reported = `http://localhost:4321/projects${search}${hash}`
    act(() =>
      result.current.reportRoute({
        pathname: "/projects",
        search: "?tag=first%20one&tag=second&rc=1&rc.page.title=old",
        hash: "#form",
      }),
    )
    act(() => result.current.navigate(requested))

    act(() =>
      result.current.reportRoute({
        pathname: "/projects",
        search: "?rc=0&tag=first+one&rc.page.title=new&tag=second",
        hash: "#form",
      }),
    )
    expect(result.current.address).toBe(requested)

    act(() => result.current.reportRoute({ pathname: "/projects", search, hash }))
    expect(result.current.address).toBe(reported)
    expect(result.current.navigation.entries).toEqual([
      "http://localhost:4321/",
      outgoing,
      requested,
      ...(reported === requested ? [] : [reported]),
    ])
    act(() => result.current.reportRoute({ pathname: "/next", search: "", hash: "" }))
    expect(result.current.address).toBe("http://localhost:4321/next")
  })

  it("keeps ignoring the outgoing route after accepting a destination before the iframe loads", () => {
    const { result } = mountFrame()
    const outgoing = { pathname: "/projects", search: "?tag=old", hash: "#form" }
    const destination = "http://localhost:4321/projects?view=other#form"
    act(() => result.current.reportRoute(outgoing))
    act(() => result.current.navigate(destination))

    act(() =>
      result.current.reportRoute({ pathname: "/projects", search: "?view=other", hash: "#form" }),
    )
    expect(result.current.address).toBe(destination)
    expect(result.current.navigation.entries).toEqual([
      "http://localhost:4321/",
      "http://localhost:4321/projects?tag=old#form",
      destination,
    ])

    act(() => result.current.reportRoute(outgoing))
    expect(result.current.address).toBe(destination)
    expect(result.current.navigation.entries).toHaveLength(3)

    act(() => result.current.reportRoute({ pathname: "/next", search: "", hash: "" }))
    expect(result.current.address).toBe("http://localhost:4321/next")
  })

  it("replaces the frame and cancels a pending click when the current address is reloaded", () => {
    const { result, cancelClick } = mount()
    const frame = result.current.frameRef
    cancelClick.current = vi.fn()
    act(() => result.current.reportRoute({ pathname: "/", search: "", hash: "" }))
    act(() => result.current.navigate(result.current.address))
    expect(result.current.frameRef).not.toBe(frame)
    expect(result.current.frameKey).toBe(1)
    expect(result.current.liveRoute).toBeNull()
    expect(cancelClick.current).toHaveBeenCalledOnce()
  })
})
