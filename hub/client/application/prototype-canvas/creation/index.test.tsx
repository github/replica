import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { creationCatalog } from "@/storybook/fixtures/creation-catalog"

import { App } from ".."
import { sharingFixture } from "../tests/sharing-fixture"

describe("Canvas creation integration", () => {
  it("keeps server selection usable without Hub and hides preview-only actions", async () => {
    const fetch = vi.fn((path: string) => {
      switch (path) {
        case "/api/hub/open":
          return Promise.resolve(Response.json({ state: "unconfigured" }))
        case "/api/servers":
          return Promise.resolve(
            Response.json({
              servers: [{ url: "http://127.0.0.1:5173/", command: "vite", pid: 4321 }],
              warnings: [],
            }),
          )
        case "/api/server/status":
          return Promise.resolve(Response.json({ state: "idle" }))
        default:
          return Promise.reject(new Error(`Unexpected request: ${path}`))
      }
    })
    vi.stubGlobal("fetch", fetch)
    render(<App config={{ name: "Booking", prototypeUrl: null, token: "local" }} />)
    expect(await screen.findByRole("button", { name: "Connect to Hub" })).toBeVisible()
    expect(
      await screen.findByRole("button", { name: "Connect to http://localhost:5173/" }),
    ).toBeEnabled()
    expect(screen.queryByRole("button", { name: "Options" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(fetch.mock.calls.map(([path]) => path)).not.toContain("/api/prototypes/new")
  })

  it("retries catalog loading and sends the brief through the local runtime, not directly to Hub", async () => {
    const requests: { path: string; options?: RequestInit }[] = []
    let catalogFails = true
    const fetch = vi.fn((path: string, options?: RequestInit) => {
      requests.push({ path, options })
      if (path === "/api/hub/open") return Promise.resolve(Response.json({ state: "undiscovered" }))
      if (path === "/api/servers")
        return Promise.resolve(Response.json({ servers: [], warnings: [] }))
      if (path === "/api/server/status") return Promise.resolve(Response.json({ state: "idle" }))
      if (path === "/api/prototypes/new") {
        if (options?.method === "POST") return Promise.resolve(Response.json({ requested: true }))
        return Promise.resolve(
          catalogFails
            ? Response.json({ error: "Catalog unavailable" }, { status: 503 })
            : Response.json(creationCatalog),
        )
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`))
    })
    vi.stubGlobal("fetch", fetch)
    render(<App config={{ name: "Booking", prototypeUrl: null, token: "local" }} />)
    expect(await screen.findByText("Catalog unavailable")).toBeVisible()
    catalogFails = false
    fireEvent.click(screen.getByRole("button", { name: "Reload templates" }))
    const field = await screen.findByRole("textbox", { name: creationCatalog.copy.heading })
    fireEvent.change(field, { target: { value: "Improve booking" } })
    fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
    expect(await screen.findByText("Brief sent to Copilot in this conversation.")).toBeVisible()
    const submissions = requests.filter(
      ({ options }) => options?.method === "POST" && options.body !== "{}",
    )
    expect(submissions).toHaveLength(1)
    expect(submissions[0]?.path).toBe("/api/prototypes/new")
    expect(new Headers(submissions[0]?.options?.headers).get("X-Replica-Canvas-Token")).toBe(
      "local",
    )
    const body = submissions[0]?.options?.body
    if (typeof body !== "string") throw new Error("Expected a JSON creation request.")
    expect(JSON.parse(body)).toEqual({
      brief: "Improve booking",
      templateId: "default",
      details: { change: "", audience: "", outcome: "" },
    })
    expect(requests.some(({ path }) => path === "/api/server/start")).toBe(false)
  })

  it("previews an existing prototype without Hub or a creation catalog", async () => {
    const { fetch } = sharingFixture(undefined, { state: "unconfigured" })
    render(
      <App
        config={{
          name: "Booking",
          prototypeUrl: "http://localhost:5173/booking?date=tomorrow#care",
          token: "local",
        }}
      />,
    )
    expect(screen.getByTitle("Booking prototype")).toHaveAttribute(
      "src",
      "http://localhost:5173/booking?date=tomorrow#care",
    )
    await waitFor(() => expect(fetch.mock.calls.map(([path]) => path)).toContain("/api/hub/open"))
    expect(screen.queryByRole("button", { name: "Create prototype" })).not.toBeInTheDocument()
    expect(fetch.mock.calls.map(([path]) => path)).not.toContain("/api/prototypes/new")
  })
})
