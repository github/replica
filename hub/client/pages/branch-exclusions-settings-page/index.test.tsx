import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { BranchExclusionsSettingsPage } from "."
import type { BranchExclusionsSettingsData } from "./types"

function settings(): BranchExclusionsSettingsData {
  return {
    repositoryName: "team/alpha",
    prefixes: ["fix/"],
    configuration: { version: 1, hub: { excludedBranches: ["fix/"] } },
    permissions: { state: "available", detail: "Write access is available." },
    workflow: { state: "unknown", detail: "Hub cannot verify that workflows read exclusions." },
  }
}

describe("BranchExclusionsSettingsPage()", () => {
  it("starts read-only and explains that workflow support remains unknown", () => {
    const data = settings()
    render(
      <BranchExclusionsSettingsPage
        data={data}
        onCheck={vi.fn()}
        onReload={vi.fn()}
        onSubmit={vi.fn()}
      />,
      { wrapper: HubThemeProvider },
    )

    expect(screen.getByText("fix/")).toBeVisible()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled()
    expect(screen.getByText(/workflow support.*(not verified|unknown)/i)).toBeVisible()
    const explanation = screen.getByText("About workflow support")
    fireEvent.click(explanation)
    expect(screen.getByText(data.workflow.detail)).toBeVisible()
    expect(screen.getByText(/file existence|files exist|existence of/i)).toBeVisible()
  })

  it("adds a valid batch on Enter and blocks unadded or atomically rejected entries", () => {
    const onSubmit = vi.fn()
    render(
      <BranchExclusionsSettingsPage
        data={settings()}
        onCheck={vi.fn()}
        onReload={vi.fn()}
        onSubmit={onSubmit}
      />,
      { wrapper: HubThemeProvider },
    )
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    const editor = screen.getByRole("dialog", { name: "Edit branch exclusions" })
    const add = within(editor).getByRole("textbox", { name: "Add prefixes" })
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()

    fireEvent.paste(add, {
      clipboardData: { getData: () => "docs,\nchore" },
    })
    expect(submit).toBeDisabled()
    expect(within(editor).getByText(/add or clear/i)).toBeVisible()
    fireEvent.keyDown(add, { key: "Enter" })
    expect(onSubmit).not.toHaveBeenCalled()
    expect(add).toHaveValue("")
    expect(within(editor).getByRole("textbox", { name: "Branch prefix 2" })).toHaveValue("docs/")
    expect(within(editor).getByRole("textbox", { name: "Branch prefix 3" })).toHaveValue("chore/")
    expect(submit).toBeEnabled()

    fireEvent.change(add, { target: { value: "valid, bad//prefix" } })
    fireEvent.click(within(editor).getByRole("button", { name: "Add" }))
    expect(add).toHaveValue("valid, bad//prefix")
    expect(within(editor).queryByRole("textbox", { name: "Branch prefix 4" })).toBeNull()
    expect(
      within(editor)
        .getAllByRole("alert")
        .some((alert) => alert.textContent?.includes("bad//prefix/")),
    ).toBe(true)
    expect(submit).toBeDisabled()
    fireEvent.change(add, { target: { value: "" } })
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(["fix/", "docs/", "chore/"])
  })

  it("preserves untouched bare prefixes and normalizes only rows explicitly edited", () => {
    const data = settings()
    data.prefixes = ["fix", "@", "release./", "feature/x.lock", "old/"]
    const onSubmit = vi.fn()
    render(
      <BranchExclusionsSettingsPage
        data={data}
        onCheck={vi.fn()}
        onReload={vi.fn()}
        onSubmit={onSubmit}
      />,
      { wrapper: HubThemeProvider },
    )
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    const editor = screen.getByRole("dialog")
    const first = within(editor).getByRole("textbox", { name: "Branch prefix 1" })
    fireEvent.blur(first)
    expect(first).toHaveValue("fix")
    const second = within(editor).getByRole("textbox", { name: "Branch prefix 2" })
    fireEvent.change(second, { target: { value: "chore" } })
    fireEvent.blur(second)
    expect(second).toHaveValue("chore/")
    const third = within(editor).getByRole("textbox", { name: "Branch prefix 3" })
    fireEvent.change(third, { target: { value: "Docs" } })
    third.focus()
    fireEvent.keyDown(third, { key: "Enter" })
    expect(third).toHaveValue("Docs/")
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.change(within(editor).getByRole("textbox", { name: "Branch prefix 5" }), {
      target: { value: "edited-without-blurring" },
    })

    fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" }))

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith([
      "fix",
      "chore/",
      "Docs/",
      "feature/x.lock",
      "edited-without-blurring/",
    ])
  })

  it("requires repair of invalid saved rows and duplicate edits, then allows removing every row", () => {
    const data = settings()
    data.prefixes = ["bad//prefix/", "docs/"]
    const onSubmit = vi.fn()
    render(
      <BranchExclusionsSettingsPage
        data={data}
        onCheck={vi.fn()}
        onReload={vi.fn()}
        onSubmit={onSubmit}
      />,
      { wrapper: HubThemeProvider },
    )
    expect(screen.getByText("bad//prefix/")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    const editor = screen.getByRole("dialog")
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    expect(within(editor).getByRole("alert")).toBeVisible()
    const first = within(editor).getByRole("textbox", { name: "Branch prefix 1" })
    fireEvent.change(first, { target: { value: "docs" } })
    fireEvent.blur(first)
    expect(submit).toBeDisabled()
    fireEvent.change(first, { target: { value: "fixed" } })
    fireEvent.blur(first)
    expect(submit).toBeEnabled()

    fireEvent.click(within(editor).getByRole("button", { name: "Remove fixed/" }))
    expect(within(editor).getByRole("textbox", { name: "Branch prefix 1" })).toHaveFocus()
    fireEvent.click(within(editor).getByRole("button", { name: "Remove docs/" }))
    expect(within(editor).getByRole("textbox", { name: "Add prefixes" })).toHaveFocus()
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith([])
  })

  it.each(["Cancel", "Escape"])("discards local edits on %s and reopens saved values", (close) => {
    const onSubmit = vi.fn()
    render(
      <BranchExclusionsSettingsPage
        data={settings()}
        onCheck={vi.fn()}
        onReload={vi.fn()}
        onSubmit={onSubmit}
      />,
      { wrapper: HubThemeProvider },
    )
    const edit = screen.getByRole("button", { name: "Edit" })
    fireEvent.click(edit)
    const editor = screen.getByRole("dialog")
    fireEvent.change(within(editor).getByRole("textbox", { name: "Branch prefix 1" }), {
      target: { value: "discard-me/" },
    })
    if (close === "Cancel") fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }))
    else fireEvent(editor, new Event("cancel", { cancelable: true }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByText("fix/")).toBeVisible()
    expect(edit).toHaveFocus()

    fireEvent.click(edit)

    expect(screen.getByRole("textbox", { name: "Branch prefix 1" })).toHaveValue("fix/")
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it.each(["missing", "unknown"] as const)(
    "keeps editing and inline manual configuration available when permissions are %s",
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
      render(
        <BranchExclusionsSettingsPage
          data={data}
          onCheck={onCheck}
          onReload={vi.fn()}
          onSubmit={onSubmit}
        />,
        { wrapper: HubThemeProvider },
      )
      fireEvent.click(screen.getByRole("button", { name: "Review setup" }))
      const help = screen.getByRole("dialog", { name: "GitHub permissions" })
      expect(within(help).getByText(data.permissions.detail)).toBeVisible()
      expect(within(help).getByRole("link", { name: /GitHub settings/i })).toHaveAttribute(
        "href",
        data.permissions.settingsUrl,
      )
      fireEvent.click(within(help).getByRole("button", { name: "Check again" }))
      expect(onCheck).toHaveBeenCalledOnce()
      fireEvent.click(within(help).getByRole("button", { name: "Close permission help" }))
      fireEvent.click(screen.getByRole("button", { name: "Edit" }))
      const editor = screen.getByRole("dialog")
      const add = within(editor).getByRole("textbox", { name: "Add prefixes" })
      expect(add).toBeEnabled()
      fireEvent.change(add, { target: { value: "docs" } })
      fireEvent.click(within(editor).getByRole("button", { name: "Add" }))
      const submit = within(editor).getByRole("button", { name: "Create pull request" })
      expect(submit).toBeDisabled()
      expect(within(editor).getByText(data.permissions.detail)).toBeVisible()
      expect(within(editor).getByRole("link", { name: /GitHub settings/i })).toHaveAttribute(
        "href",
        data.permissions.settingsUrl,
      )
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" }))
      expect(onCheck).toHaveBeenCalledTimes(2)
      fireEvent.click(within(editor).getByText("Make this change manually"))
      expect(screen.getAllByRole("dialog")).toHaveLength(1)
      fireEvent.click(within(editor).getByRole("button", { name: /^Copy:/ }))
      await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
      expect(JSON.parse(writeText.mock.calls[0]![0] as string)).toEqual({
        ...data.configuration,
        hub: { ...data.configuration.hub, excludedBranches: ["fix/", "docs/"] },
      })
      expect(onSubmit).not.toHaveBeenCalled()
    },
  )

  it.each(["invalid prefixes", "oversize configuration", "stale configuration"])(
    "blocks manual copy for %s",
    (failure) => {
      const data = settings()
      data.permissions = { state: "missing", detail: "Write access is unavailable." }
      if (failure === "oversize configuration")
        data.configuration = { unrelated: "é".repeat(9_000) }
      else if (failure === "invalid prefixes") data.prefixes = ["bad//prefix/"]
      const onReload = vi.fn()
      render(
        <BranchExclusionsSettingsPage
          data={data}
          onCheck={vi.fn()}
          onReload={onReload}
          onSubmit={vi.fn()}
          stale={failure === "stale configuration"}
        />,
        { wrapper: HubThemeProvider },
      )
      fireEvent.click(screen.getByRole("button", { name: "Edit" }))
      const editor = screen.getByRole("dialog")
      fireEvent.click(within(editor).getByText("Make this change manually"))

      expect(within(editor).queryByRole("button", { name: /^Copy:/ })).not.toBeInTheDocument()
      expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
      expect(within(editor).getAllByRole("alert").length).toBeGreaterThan(0)
      if (failure === "stale configuration") {
        fireEvent.click(within(editor).getByRole("button", { name: "Reload and discard edits" }))
        expect(onReload).toHaveBeenCalledOnce()
      }
    },
  )

  it("blocks every close path and editor change while the GitHub request is busy", () => {
    const data = settings()
    const props = { data, onCheck: vi.fn(), onReload: vi.fn(), onSubmit: vi.fn() }
    const view = render(<BranchExclusionsSettingsPage {...props} />, {
      wrapper: HubThemeProvider,
    })
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    view.rerender(<BranchExclusionsSettingsPage {...props} busy />)
    const editor = screen.getByRole("dialog")

    for (const input of within(editor).getAllByRole("textbox")) expect(input).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Add" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Remove fix/" })).toBeDisabled()
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }))
    fireEvent.click(
      within(editor).getByRole("button", { name: "Cancel editing branch exclusions" }),
    )
    fireEvent(editor, new Event("cancel", { cancelable: true }))
    fireEvent.click(editor, { clientX: -1, clientY: -1 })

    expect(screen.getByRole("dialog", { name: "Edit branch exclusions" })).toBeVisible()
    expect(props.onSubmit).not.toHaveBeenCalled()
  })
})
