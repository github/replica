import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { BranchExclusionsSettingsPage } from "."
import type { BranchExclusionsSettingsData } from "./types"

function settings(): BranchExclusionsSettingsData {
  return {
    repositoryName: "team/alpha",
    prefixes: ["fix/"],
    configText: '{"version":1,"hub":{"excludedBranches":["fix/"]}}',
    permissions: { state: "available", detail: "Write access is available." },
    workflow: { state: "unknown", detail: "Hub cannot verify that workflows read exclusions." },
  }
}

function editRow(editor: HTMLElement, prefix: string) {
  fireEvent.click(within(editor).getByRole("button", { name: `Edit ${prefix}` }))
  return within(editor).getByRole("textbox", { name: /^Branch prefix \d+$/ })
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
    const guide = screen.getByRole("link", { name: "Read the branch exclusion workflow guide" })
    expect(guide).toHaveAttribute(
      "href",
      "https://github.com/github/replica/blob/main/hub/docs/branch-exclusions.md",
    )
    expect(guide).toHaveAttribute("target", "_blank")
    expect(guide).toHaveAttribute("rel", "noopener noreferrer")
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
      clipboardData: { getData: () => "docs,\nchore release/" },
    })
    expect(submit).toBeDisabled()
    fireEvent.keyDown(add, { key: "Enter" })
    expect(onSubmit).not.toHaveBeenCalled()
    expect(add).toHaveValue("")
    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByText("chore/")).toBeVisible()
    expect(within(editor).getByText("release/")).toBeVisible()
    expect(within(editor).getAllByText("Added", { exact: true })).toHaveLength(3)
    expect(within(editor).queryByRole("textbox", { name: /^Branch prefix/ })).toBeNull()
    expect(submit).toBeEnabled()

    fireEvent.change(add, { target: { value: "valid, bad//prefix" } })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest("form")!)
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.click(within(editor).getByRole("button", { name: "Add" }))
    expect(add).toHaveValue("valid, bad//prefix")
    expect(within(editor).queryByText("valid/")).toBeNull()
    expect(
      within(editor)
        .getAllByRole("alert")
        .some((alert) => alert.textContent?.includes("bad//prefix/")),
    ).toBe(true)
    expect(submit).toBeDisabled()
    fireEvent.change(add, { target: { value: "" } })
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(["fix/", "docs/", "chore/", "release/"])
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
    expect(within(editor).queryByRole("textbox", { name: /^Branch prefix/ })).toBeNull()
    const first = editRow(editor, "fix")
    fireEvent.blur(first)
    expect(within(editor).getByText("fix")).toBeVisible()
    const second = editRow(editor, "@")
    fireEvent.change(second, { target: { value: "chore" } })
    fireEvent.blur(second)
    expect(within(editor).getByText("chore/")).toBeVisible()
    const third = editRow(editor, "release./")
    fireEvent.change(third, { target: { value: "Docs" } })
    third.focus()
    fireEvent.keyDown(third, { key: "Enter" })
    expect(within(editor).getByText("Docs/")).toBeVisible()
    expect(within(editor).getAllByText("Edited", { exact: true })).toHaveLength(2)
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.change(editRow(editor, "old/"), {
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
    expect(within(editor).getByRole("status")).toBeVisible()
    expect(within(editor).queryByRole("alert")).toBeNull()
    const first = editRow(editor, "bad//prefix/")
    fireEvent.change(first, { target: { value: "docs" } })
    fireEvent.blur(first)
    expect(first).toBeVisible()
    expect(first).toHaveAttribute("aria-invalid", "true")
    expect(submit).toBeDisabled()
    expect(within(editor).getByRole("status")).toBeVisible()
    fireEvent.change(first, { target: { value: "fixed" } })
    fireEvent.blur(first)
    expect(submit).toBeEnabled()
    expect(within(editor).queryByRole("status")).toBeNull()

    fireEvent.click(within(editor).getByRole("button", { name: "Remove fixed/" }))
    expect(within(editor).getByText("fixed/")).toBeVisible()
    expect(within(editor).getByText("Deleted", { exact: true })).toBeVisible()
    fireEvent.click(within(editor).getByRole("button", { name: "Remove docs/" }))
    expect(within(editor).getAllByText("Deleted", { exact: true })).toHaveLength(2)
    fireEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith([])
  })

  it("saves a valid row edit with the checkmark without submitting the proposal", () => {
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
    const editor = screen.getByRole("dialog")
    const input = editRow(editor, "fix/")
    fireEvent.change(input, { target: { value: "bad//prefix" } })
    expect(within(editor).getByRole("button", { name: "Save edit for fix/" })).toBeDisabled()
    fireEvent.change(input, { target: { value: "bugfix" } })
    const save = within(editor).getByRole("button", { name: "Save edit for fix/" })
    expect(save).toBeEnabled()
    save.focus()
    expect(save).toHaveFocus()
    expect(input).toBeVisible()
    fireEvent.click(save)

    expect(input).not.toBeInTheDocument()
    expect(within(editor).getByRole("button", { name: "Edit bugfix/" })).toBeVisible()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("cancels only the active row with Escape and keeps invalid edits open until repaired", () => {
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
    const editor = screen.getByRole("dialog")
    let input = editRow(editor, "fix/")
    fireEvent.change(input, { target: { value: "kept" } })
    fireEvent.keyDown(input, { key: "Enter" })
    input = editRow(editor, "kept/")
    fireEvent.change(input, { target: { value: "bad//prefix" } })
    fireEvent.keyDown(input, { key: "Enter" })
    fireEvent.blur(input)

    expect(input).toBeVisible()
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(within(editor).getByRole("status")).toBeVisible()
    expect(within(editor).queryByRole("alert")).toBeNull()
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest("form")!)
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: "Escape" })

    expect(editor).toBeVisible()
    expect(within(editor).queryByRole("textbox", { name: /^Branch prefix/ })).toBeNull()
    expect(within(editor).getByText("kept/")).toBeVisible()
    expect(within(editor).getByText("Edited", { exact: true })).toBeVisible()
    input = editRow(editor, "kept/")
    fireEvent.change(input, { target: { value: "fix/" } })
    fireEvent.blur(input)

    expect(within(editor).queryByText("Edited", { exact: true })).toBeNull()
    expect(submit).toBeDisabled()
    fireEvent.keyDown(editor, { key: "Escape", code: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("restores saved-row edits with Undo, removes new rows outright, and validates restored duplicates", () => {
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
    const editor = screen.getByRole("dialog")
    const input = editRow(editor, "fix/")
    fireEvent.change(input, { target: { value: "committed" } })
    fireEvent.keyDown(input, { key: "Enter" })
    fireEvent.click(within(editor).getByRole("button", { name: "Remove committed/" }))

    expect(within(editor).getByText("committed/")).toBeVisible()
    expect(within(editor).getByText("Deleted", { exact: true })).toBeVisible()
    const add = within(editor).getByRole("textbox", { name: "Add prefixes" })
    fireEvent.change(add, { target: { value: "committed, temporary" } })
    fireEvent.click(within(editor).getByRole("button", { name: "Add" }))
    fireEvent.click(within(editor).getByRole("button", { name: "Remove temporary/" }))
    expect(within(editor).queryByText("temporary/")).toBeNull()
    fireEvent.click(within(editor).getByRole("button", { name: /^(Restore|Undo).*committed/ }))

    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    expect(within(editor).getByRole("status")).toBeVisible()
    expect(within(editor).queryByRole("alert")).toBeNull()
    fireEvent.click(within(editor).getAllByRole("button", { name: "Remove committed/" })[1]!)
    expect(within(editor).queryByText("Added", { exact: true })).toBeNull()
    fireEvent.submit(submit.closest("form")!)

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(["committed/"])
  })

  it.each([
    { draft: "changed", restored: "changed/", changed: true },
    { draft: "bad//prefix", restored: "fix/", changed: false },
  ])(
    "removes a focused $draft edit without resurrection and restores $restored",
    ({ draft, restored, changed }) => {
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
      const editor = screen.getByRole("dialog")
      const input = editRow(editor, "fix/")
      fireEvent.change(input, { target: { value: draft } })
      input.focus()
      const remove = within(editor).getByRole("button", { name: /^Remove / })
      fireEvent.mouseDown(remove)
      fireEvent.blur(input, { relatedTarget: remove })
      fireEvent.click(remove)

      fireEvent.blur(input)
      expect(within(editor).getByText(restored)).toBeVisible()
      expect(within(editor).queryByRole("textbox", { name: /^Branch prefix/ })).toBeNull()
      expect(within(editor).queryByRole("button", { name: /^Remove / })).toBeNull()
      expect(within(editor).getByText("Deleted", { exact: true })).toBeVisible()
      const submit = within(editor).getByRole("button", { name: "Create pull request" })
      fireEvent.click(submit)
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith([])
      fireEvent.click(within(editor).getByRole("button", { name: `Restore ${restored}` }))
      expect(within(editor).getByRole("button", { name: `Edit ${restored}` })).toBeEnabled()
      expect(within(editor).queryByText("Deleted", { exact: true })).toBeNull()
      if (changed) {
        fireEvent.click(submit)
        expect(onSubmit).toHaveBeenLastCalledWith([restored])
      } else {
        expect(submit).toBeDisabled()
      }
    },
  )

  it("includes a valid active edit on direct submit but blocks an Undo that exceeds the prefix limit", () => {
    const data = settings()
    data.prefixes = Array.from({ length: 50 }, (_, index) => `prefix-${index}/`)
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
    fireEvent.click(within(editor).getByRole("button", { name: "Remove prefix-0/" }))
    fireEvent.change(within(editor).getByRole("textbox", { name: "Add prefixes" }), {
      target: { value: "replacement" },
    })
    fireEvent.click(within(editor).getByRole("button", { name: "Add" }))
    fireEvent.click(within(editor).getByRole("button", { name: /^(Restore|Undo).*prefix-0/ }))
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest("form")!)
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.click(within(editor).getByRole("button", { name: "Remove replacement/" }))
    const input = editRow(editor, "prefix-0/")
    fireEvent.change(input, { target: { value: "normalized" } })
    fireEvent.submit(submit.closest("form")!)

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(["normalized/", ...data.prefixes.slice(1)])
    expect(within(editor).getByText("normalized/")).toBeVisible()
    expect(within(editor).queryByRole("textbox", { name: /^Branch prefix/ })).toBeNull()
  }, 15_000)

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
    fireEvent.click(within(editor).getByRole("button", { name: "Remove fix/" }))
    fireEvent.change(within(editor).getByRole("textbox", { name: "Add prefixes" }), {
      target: { value: "added" },
    })
    fireEvent.click(within(editor).getByRole("button", { name: "Add" }))
    fireEvent.click(within(editor).getByRole("button", { name: /^(Restore|Undo).*fix/ }))
    fireEvent.change(editRow(editor, "fix/"), {
      target: { value: "discard-me/" },
    })
    if (close === "Cancel") fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }))
    else fireEvent.keyDown(editor, { key: "Escape", code: "Escape" })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByText("fix/")).toBeVisible()
    expect(edit).toHaveFocus()

    fireEvent.click(edit)

    expect(within(screen.getByRole("dialog")).getByText("fix/")).toBeVisible()
    expect(within(screen.getByRole("dialog")).queryByText("added/")).toBeNull()
    expect(screen.queryByRole("textbox", { name: /^Branch prefix/ })).toBeNull()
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
      data.configText = JSON.stringify({
        version: 1,
        controls: { enabled: false },
        hub: { excludedBranches: ["fix/"], name: "Keep me", nested: { enabled: true } },
      })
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
      fireEvent.click(within(editor).getByRole("button", { name: "Remove fix/" }))
      expect(within(editor).getByText("Deleted", { exact: true })).toBeVisible()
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
        version: 1,
        controls: { enabled: false },
        hub: {
          excludedBranches: ["docs/"],
          name: "Keep me",
          nested: { enabled: true },
        },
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
        data.configText = JSON.stringify({ unrelated: "é".repeat(9_000) })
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

  it("does not repeat stale validation in the action error alert", () => {
    const message =
      "The repository configuration changed. Reload this page before proposing changes."
    render(
      <BranchExclusionsSettingsPage
        data={settings()}
        onCheck={vi.fn()}
        onReload={vi.fn()}
        onSubmit={vi.fn()}
        stale
        error={message}
      />,
      { wrapper: HubThemeProvider },
    )
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    const editor = screen.getByRole("dialog")

    expect(within(editor).getByRole("alert")).toHaveTextContent(message)
    expect(within(editor).getAllByText(message, { exact: true })).toHaveLength(1)
    expect(within(editor).getByRole("button", { name: "Reload and discard edits" })).toBeEnabled()
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
  })

  it("blocks every close path and editor change while the GitHub request is busy", () => {
    const data = settings()
    data.prefixes = ["fix/", "docs/", "chore/"]
    const props = { data, onCheck: vi.fn(), onReload: vi.fn(), onSubmit: vi.fn() }
    const view = render(<BranchExclusionsSettingsPage {...props} />, {
      wrapper: HubThemeProvider,
    })
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    const initialEditor = screen.getByRole("dialog")
    fireEvent.click(within(initialEditor).getByRole("button", { name: "Remove docs/" }))
    editRow(initialEditor, "chore/")
    view.rerender(<BranchExclusionsSettingsPage {...props} busy />)
    const editor = screen.getByRole("dialog")

    for (const input of within(editor).getAllByRole("textbox")) expect(input).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Add" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Remove fix/" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Edit fix/" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: /^(Restore|Undo).*docs/ })).toBeDisabled()
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }))
    fireEvent.click(
      within(editor).getByRole("button", { name: "Cancel editing branch exclusions" }),
    )
    fireEvent.keyDown(editor, { key: "Escape", code: "Escape" })
    fireEvent.mouseDown(editor.parentElement!)
    fireEvent.click(editor.parentElement!)

    expect(screen.getByRole("dialog", { name: "Edit branch exclusions" })).toBeVisible()
    expect(props.onSubmit).not.toHaveBeenCalled()
  })
})
