import { HubThemeProvider as ThemeProvider } from "@components/hub-theme-provider"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { AgentConnectionsPage } from "."

describe("AgentConnectionsPage()", () => {
  it("copies a repository MCP address without putting a credential in the config", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    render(
      <AgentConnectionsPage
        data={{
          view: "connections",
          learningsPath: "/repositories/2001/learnings",
          repositoryName: "github/prototype",
          mcpUrl: "https://hub.example.com/mcp/repositories/2001",
          signedInAs: "octocat",
          notice: null,
          connections: [],
        }}
      />,
      { wrapper: ThemeProvider },
    )

    const config = screen.getByLabelText("Hub MCP configuration")
    const header = screen
      .getByRole("heading", { name: "Connect an agent", level: 1 })
      .closest("header")!
    expect(header).toHaveClass("repository-page-header")
    expect(within(header).getByRole("link", { name: "Back to learnings" })).toHaveAttribute(
      "href",
      "/repositories/2001/learnings",
    )
    expect(config).toHaveTextContent("https://hub.example.com/mcp/repositories/2001")
    expect(config).not.toHaveTextContent(/token|secret|password/i)
    fireEvent.click(screen.getByRole("button", { name: "Copy: Hub MCP configuration" }))

    expect(
      await screen.findByRole("button", { name: "Copied: Hub MCP configuration" }),
    ).toBeVisible()
    expect(writeText).toHaveBeenCalledWith(config.textContent)
  })

  it("points a local checkout to local learning mode instead of a hosted MCP URL", () => {
    render(
      <AgentConnectionsPage
        data={{
          view: "connections",
          learningsPath: "/repositories/2001/learnings",
          repositoryName: "local/prototype",
          mcpUrl: null,
          signedInAs: "octocat",
          notice: null,
          connections: [],
        }}
      />,
      { wrapper: ThemeProvider },
    )
    expect(screen.getByText(/use local learning mode instead/)).toBeVisible()
    expect(screen.queryByLabelText("Hub MCP configuration")).not.toBeInTheDocument()
  })

  it("asks for confirmation before revoking only the chosen agent", () => {
    render(
      <AgentConnectionsPage
        data={{
          view: "connections",
          learningsPath: "/repositories/2001/learnings",
          repositoryName: "github/prototype",
          mcpUrl: "https://hub.example.com/mcp/repositories/2001",
          signedInAs: "octocat",
          notice: null,
          connections: [
            {
              id: "agent-vscode",
              name: "Visual Studio Code",
              connectedLabel: "Connected 11/18/2026",
              lastUsedLabel: "Last used 11/24/2026",
              revokePath: "/repositories/2001/learnings/agents/agent-vscode",
            },
            {
              id: "agent-local",
              name: "Local MCP client",
              connectedLabel: "Connected 11/12/2026",
              lastUsedLabel: "Not used yet",
              revokePath: "/repositories/2001/learnings/agents/agent-local",
            },
          ],
        }}
      />,
      { wrapper: ThemeProvider },
    )

    fireEvent.click(screen.getByRole("button", { name: "Revoke Local MCP client access" }))

    const dialog = screen.getByRole("alertdialog", { name: "Revoke agent access?" })
    const revoke = within(dialog).getByRole("button", { name: "Revoke access" })
    if (!(revoke instanceof HTMLButtonElement)) throw new Error("Revoke must be a button.")
    expect(revoke).toHaveAttribute("type", "submit")
    const form = revoke.form
    expect(form).toHaveAttribute("action", "/repositories/2001/learnings/agents/agent-local")
    expect(new FormData(form!).get("_method")).toBe("delete")
  })
})
