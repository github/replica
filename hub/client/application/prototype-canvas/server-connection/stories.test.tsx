import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"
import meta from "./stories"

function renderScenario(scenario: string) {
  const unexpectedFetch = vi.fn(() => Promise.reject(new Error("Unexpected network request.")))
  vi.stubGlobal("fetch", unexpectedFetch)
  render(<meta.component scenario={scenario} />, { wrapper: HubThemeProvider })
  return unexpectedFetch
}

describe("ServerConnection stories", () => {
  it.each([
    ["empty", /^No running servers/, 0, 0],
    ["single", /^Choose a server/, 1, 0],
    ["multiple", /^Choose a server/, 2, 0],
    ["script", /Start your prototype here/, 0, 1],
    ["scripts", /Start your prototype here/, 0, 2],
    ["scan-failed", /^Could not scan/, 0, 0],
    ["status-failed", /^The connection status is unavailable/, 0, 0],
    ["warnings", /^Choose a server/, 1, 0],
    ["startup-unavailable", /^No running servers/, 0, 0],
    ["saved-preview-server", /^Choose a server/, 1, 0],
    ["saved-preview-start", /Start your prototype here/, 0, 1],
  ] as const)(
    "renders %s in the canvas without network access",
    async (scenario, message, servers, scripts) => {
      const unexpectedFetch = renderScenario(scenario)
      expect(await screen.findByText(message)).toBeVisible()
      expect(screen.queryAllByRole("button", { name: /^Connect to http/ })).toHaveLength(servers)
      const start = screen.queryByRole("button", { name: "Start dev server" })
      if (scripts) expect(start).toBeEnabled()
      else expect(start).not.toBeInTheDocument()
      if (scripts > 1) {
        const select = screen.getByRole("combobox", { name: "Dev server script" })
        expect(within(select).getAllByRole("option")).toHaveLength(scripts)
      }
      if (scenario === "warnings") expect(screen.getByText(/HTTP 503/)).toBeVisible()
      if (scenario === "startup-unavailable")
        expect(screen.getByText(/Start the server manually/)).toBeVisible()
      if (scenario.startsWith("saved-preview-"))
        expect(await screen.findByText(/previous preview at .* isn't running/i)).toBeVisible()
      expect(unexpectedFetch).not.toHaveBeenCalled()
    },
  )

  it.each([
    ["starting", "Start dev server", /^Starting npm run dev/],
    ["start-failed", "Start dev server", /^Could not start/],
    ["connecting", "Connect to http://localhost:5173/", /^Connecting/],
    ["connect-failed", "Connect to http://localhost:5173/", /^Could not connect/],
  ] as const)("keeps %s entirely inside the fixture", async (scenario, action, message) => {
    const unexpectedFetch = renderScenario(scenario)
    fireEvent.click(await screen.findByRole("button", { name: action }))
    expect(await screen.findByText(message)).toBeVisible()
    expect(unexpectedFetch).not.toHaveBeenCalled()
  })
})
