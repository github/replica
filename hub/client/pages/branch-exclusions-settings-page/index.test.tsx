import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { BranchExclusionsSettingsPage } from "."
import type { BranchExclusionsSettingsData } from "./types"

function settings(): BranchExclusionsSettingsData {
  return {
    repositoryName: "team/alpha",
    prefixes: ["fix/"],
    configuration: { hub: { excludedBranches: ["fix/"] } },
    permissions: { state: "available", detail: "Write access is available." },
    workflow: { state: "configured", detail: "Build workflow is configured." },
  }
}

describe("BranchExclusionsSettingsPage()", () => {
  it("submits only changed valid prefixes, including an empty list", () => {
    const onSubmit = vi.fn()
    render(
      <BranchExclusionsSettingsPage data={settings()} onCheck={vi.fn()} onSubmit={onSubmit} />,
      { wrapper: HubThemeProvider },
    )
    const input = screen.getByRole("textbox", { name: "Excluded branch prefixes" })
    const submit = screen.getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()

    fireEvent.change(input, { target: { value: "  fix/  \n" } })
    expect(submit).toBeDisabled()
    fireEvent.change(input, { target: { value: "fix branch/" } })
    expect(submit).toBeDisabled()
    expect(screen.getByRole("alert")).toBeVisible()
    fireEvent.submit(submit.closest("form")!)
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: " docs/ \n chore/" } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenLastCalledWith(["docs/", "chore/"])

    fireEvent.change(input, { target: { value: "" } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenLastCalledWith([])
  })

  it.each(["missing", "unknown"] as const)(
    "keeps editing and manual configuration available when permissions are %s",
    async (state) => {
      const data = settings()
      data.permissions = {
        state,
        detail: "The installation needs review.",
        settingsUrl: "https://github.com/settings/installations/12",
      }
      data.configuration = {
        version: 1,
        controls: { enabled: false },
        hub: { excludedBranches: ["fix/"], name: "Keep me", nested: { enabled: true } },
      }
      const onCheck = vi.fn()
      const onSubmit = vi.fn()
      const writeText = vi.fn().mockResolvedValue(undefined)
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
      render(<BranchExclusionsSettingsPage data={data} onCheck={onCheck} onSubmit={onSubmit} />, {
        wrapper: HubThemeProvider,
      })
      const input = screen.getByRole("textbox", { name: "Excluded branch prefixes" })
      expect(input).toBeEnabled()
      fireEvent.change(input, { target: { value: " docs/ \n chore/ " } })
      const submit = screen.getByRole("button", { name: "Create pull request" })
      expect(submit).toBeDisabled()
      fireEvent.submit(submit.closest("form")!)
      expect(onSubmit).not.toHaveBeenCalled()
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole("button", { name: /permissions/i }))
      const help = screen.getByRole("dialog", { name: "GitHub permissions" })
      expect(within(help).getByRole("link", { name: "Open GitHub settings" })).toHaveAttribute(
        "href",
        data.permissions.settingsUrl,
      )
      fireEvent.click(within(help).getByRole("button", { name: "Check again" }))
      expect(onCheck).toHaveBeenCalledOnce()
      fireEvent.click(within(help).getByText("Make this change manually"))
      fireEvent.click(within(help).getByRole("button", { name: /^Copy:/ }))
      await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
      expect(JSON.parse(writeText.mock.calls[0]![0] as string)).toEqual({
        ...data.configuration,
        hub: { ...data.configuration.hub, excludedBranches: ["docs/", "chore/"] },
      })
      expect(onSubmit).not.toHaveBeenCalled()
    },
  )

  it.each(["invalid prefixes", "oversize configuration"])(
    "does not offer a copyable configuration for %s",
    (failure) => {
      const data = settings()
      data.permissions = { state: "missing", detail: "Write access is unavailable." }
      if (failure === "oversize configuration")
        data.configuration = { unrelated: "é".repeat(9_000) }
      render(<BranchExclusionsSettingsPage data={data} onCheck={vi.fn()} onSubmit={vi.fn()} />, {
        wrapper: HubThemeProvider,
      })
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: failure === "invalid prefixes" ? "bad prefix" : "docs/" },
      })
      fireEvent.click(screen.getByRole("button", { name: /permissions/i }))
      const help = screen.getByRole("dialog")
      fireEvent.click(within(help).getByText("Make this change manually"))

      expect(within(help).getByRole("alert")).toBeVisible()
      expect(within(help).queryByRole("button", { name: /^Copy:/ })).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Create pull request" })).toBeDisabled()
    },
  )
})
