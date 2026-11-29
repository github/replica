import { act, render, screen } from "@testing-library/react"
import { createMemoryRouter, Outlet, RouterProvider, useMatches } from "react-router"
import type { MiddlewareFunction, UNSAFE_AssetsManifest } from "react-router"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { preloadRouteStyles } from "."
import { clientMiddleware } from "../root"

type ManifestRoute = NonNullable<UNSAFE_AssetsManifest["routes"][string]>

function createManifest(
  routes: Pick<ManifestRoute, "id" | "parentId" | "path" | "index" | "css">[],
): UNSAFE_AssetsManifest {
  return {
    entry: { imports: [], module: "/assets/entry.js" },
    url: "/assets/manifest.js",
    version: "test",
    routes: Object.fromEntries(
      routes.map((route) => [
        route.id,
        {
          hasAction: false,
          hasLoader: false,
          hasClientAction: false,
          hasClientLoader: true,
          hasClientMiddleware: false,
          hasErrorBoundary: false,
          module: `/assets/${route.id}.js`,
          clientActionModule: undefined,
          clientLoaderModule: undefined,
          clientMiddlewareModule: undefined,
          hydrateFallbackModule: undefined,
          ...route,
        },
      ]),
    ),
  }
}

function pendingStylePreloads() {
  return [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')]
}

describe("clientMiddleware", () => {
  it("waits for the destination's stylesheets before showing each section, including revisits", async () => {
    const manifest = createManifest([
      { id: "root", path: "/", css: ["/assets/root.css"] },
      { id: "workspace", parentId: "root", css: ["/assets/workspace.css"] },
      { id: "inbox", parentId: "workspace", index: true, css: ["/assets/inbox.css"] },
      {
        id: "prototypes",
        parentId: "workspace",
        path: "prototypes",
        css: ["/assets/prototypes.css"],
      },
      {
        id: "canvas",
        parentId: "workspace",
        path: "canvas/connections",
        css: ["/assets/canvas.css"],
      },
    ])
    vi.stubGlobal("__reactRouterManifest", manifest)
    function section(heading: string) {
      return { loader: () => heading, Component: () => <h1>{heading}</h1> }
    }
    const router = createMemoryRouter([
      {
        id: "root",
        path: "/",
        // Framework route types narrow `next` more than data-router route objects do.
        middleware: clientMiddleware as MiddlewareFunction[],
        HydrateFallback: () => null,
        // Like <Links />, attach only the current matches' stylesheets.
        Component: function Root() {
          const hrefs = useMatches().flatMap((match) => manifest.routes[match.id]?.css ?? [])
          return (
            <>
              {hrefs.map((href) => (
                <link key={href} rel="stylesheet" href={href} />
              ))}
              <Outlet />
            </>
          )
        },
        children: [
          {
            id: "workspace",
            Component: Outlet,
            children: [
              { id: "inbox", index: true, ...section("Inbox") },
              { id: "prototypes", path: "prototypes", ...section("Prototypes") },
              { id: "canvas", path: "canvas/connections", ...section("Canvas connections") },
            ],
          },
        ],
      },
    ])
    onTestFinished(() => {
      router.dispose()
      for (const link of pendingStylePreloads()) link.remove()
    })
    render(<RouterProvider router={router} />)

    async function finishStylePreloads() {
      await act(async () => {
        for (const link of pendingStylePreloads()) link.dispatchEvent(new Event("load"))
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }

    await vi.waitFor(() => expect(pendingStylePreloads()).not.toHaveLength(0))
    await finishStylePreloads()
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeInTheDocument()

    let previousHeading = "Inbox"
    for (const [path, heading, href] of [
      ["/prototypes", "Prototypes", "/assets/prototypes.css"],
      ["/canvas/connections", "Canvas connections", "/assets/canvas.css"],
      ["/prototypes", "Prototypes", "/assets/prototypes.css"],
    ] as const) {
      let navigation: Promise<void> | undefined
      await act(async () => {
        navigation = router.navigate(path)
        await new Promise((resolve) => setTimeout(resolve, 20))
      })

      expect(pendingStylePreloads().map((link) => link.getAttribute("href"))).toContain(href)
      expect(screen.getByRole("heading", { name: previousHeading })).toBeInTheDocument()
      expect(screen.queryByRole("heading", { name: heading })).not.toBeInTheDocument()

      await finishStylePreloads()
      await act(() => navigation)
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument()
      expect(pendingStylePreloads()).toHaveLength(0)
      previousHeading = heading
    }
  })
})

describe("preloadRouteStyles()", () => {
  it("finishes when a route stylesheet fails to load", async () => {
    const manifest = createManifest([
      { id: "root", path: "/", css: [] },
      { id: "prototypes", parentId: "root", path: "prototypes", css: ["/assets/prototypes.css"] },
    ])

    const preload = preloadRouteStyles("/prototypes", manifest)
    const [link] = pendingStylePreloads()
    expect(link).toHaveAttribute("href", "/assets/prototypes.css")
    link?.dispatchEvent(new Event("error"))

    await expect(preload).resolves.toBeUndefined()
    expect(link).not.toBeInTheDocument()
  })
})
