import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider as ThemeProvider } from "@components/hub-theme-provider"
import { createControls } from "@utils/prototype-controls/controls.mjs"
import { scopeProjection } from "@utils/prototype-controls-protocol/scope-projection"
import { ControlsFields } from "."

const groupedScopes = ["Composer", "Dashboard preview"].map((label) =>
  createControls({
    version: 1,
    scope: label === "Composer" ? "composer" : "dashboard",
    label,
    groups: [{ id: "preview", label }],
    controls: [
      { id: "title", label: `${label} title`, type: "text", default: label, group: "preview" },
    ],
  }),
)

describe("ControlsFields()", () => {
  it("announces a rejected boolean update and keeps the field available for retry", async () => {
    const controller = createControls({
      version: 1,
      scope: "booleanCommitFailure",
      controls: [{ id: "enabled", label: "Show details", type: "boolean", default: false }],
    })
    const onCommand = vi
      .fn()
      .mockRejectedValueOnce(new Error("Preview rejected the update"))
      .mockResolvedValueOnce({ value: true })
    render(
      <ThemeProvider>
        <ControlsFields scopes={[scopeProjection(controller)]} onCommand={onCommand} />
      </ThemeProvider>,
    )
    const input = screen.getByRole("checkbox", { name: "Show details" })
    fireEvent.click(input)
    await waitFor(() => expect(input).not.toBeChecked())
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"))
    expect(input).toHaveAccessibleDescription(/not applied/i)
    expect(input).toBeEnabled()
    fireEvent.click(input)
    await waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(input).toBeChecked())
    expect(input).not.toHaveAttribute("aria-invalid", "true")
  })

  it("allows retry after app rejection while disabling an unavailable binding", () => {
    const controller = createControls({
      version: 1,
      scope: "bindingAvailability",
      controls: [
        { id: "clamped", label: "Clamped", type: "text", default: "Actual" },
        { id: "missing", label: "Missing", type: "text", default: "Default" },
      ],
    })
    controller.bindingStatus("clamped", "The app adjusted this value.", false, true)
    controller.bindingStatus("missing", "The field is missing.")
    render(
      <ThemeProvider>
        <ControlsFields scopes={[scopeProjection(controller)]} onCommand={() => undefined} />
      </ThemeProvider>,
    )
    expect(screen.getByRole("textbox", { name: "Clamped" })).toBeEnabled()
    expect(screen.getByRole("textbox", { name: "Missing" })).toBeDisabled()
    expect(screen.getByText("Clamped could not be applied")).toBeVisible()
    expect(screen.getByText("Missing is unavailable")).toBeVisible()
  })
  it.each(["segmented", "radio"] as const)(
    "keeps every %s option available and reports the selected value",
    async (type) => {
      const onCommand = vi.fn()
      const options =
        type === "segmented"
          ? ["One", "Two", "Three with a complete long label"]
          : ["One", "Two", "Three", "Four", "Five with a complete long label"]
      const controller = createControls({
        version: 1,
        scope: `${type}OptionCount`,
        controls: [
          {
            id: "density",
            label: "Density",
            type,
            options,
            default: "One",
          },
        ],
      })
      render(
        <ThemeProvider>
          <ControlsFields scopes={[scopeProjection(controller)]} onCommand={onCommand} />
        </ThemeProvider>,
      )
      const role = type === "segmented" ? "button" : "radio"
      expect(screen.getAllByRole(role)).toHaveLength(options.length)
      for (const name of options) expect(screen.getByRole(role, { name })).toBeVisible()
      fireEvent.click(screen.getByRole(role, { name: options.at(-1) }))
      await vi.waitFor(() =>
        expect(onCommand).toHaveBeenCalledWith(
          "update",
          `${type}OptionCount`,
          "density",
          options.at(-1),
        ),
      )
    },
  )

  it("omits empty scopes before, between and after visible scopes as visibility changes", () => {
    const empty = createControls({ version: 1, scope: "empty", role: "shared", controls: [] })
    const hiddenField = scopeProjection(
      createControls({
        version: 1,
        scope: "hiddenField",
        controls: [{ id: "show", label: "Show", type: "boolean", default: false }],
      }),
    )
    hiddenField.snapshot = {
      ...hiddenField.snapshot,
      visible: { show: false },
    }
    let hiddenGroup = scopeProjection(
      createControls({
        version: 1,
        scope: "hiddenGroup",
        groups: [{ id: "hidden", label: "Hidden" }],
        controls: [
          {
            id: "show",
            label: "Show hidden group",
            type: "boolean",
            default: false,
            group: "hidden",
          },
        ],
      }),
    )
    hiddenGroup = {
      ...hiddenGroup,
      snapshot: {
        ...hiddenGroup.snapshot,
        groups: { hidden: false },
        visible: { show: false },
      },
    }
    function example() {
      return (
        <ThemeProvider colorMode="auto">
          <ControlsFields
            scopes={[
              scopeProjection(empty),
              ...groupedScopes.flatMap((controller, index) => [
                scopeProjection(controller),
                index === 0 ? hiddenField : hiddenGroup,
              ]),
            ]}
            onCommand={() => undefined}
          />
        </ThemeProvider>
      )
    }
    const { container, rerender } = render(example())
    expect(
      [...container.querySelectorAll(".controls-scope")].map((scope) =>
        scope.getAttribute("aria-label"),
      ),
    ).toEqual(["Composer", "Dashboard preview"])
    expect(screen.getAllByRole("separator")).toHaveLength(1)
    const title = screen.getByRole("textbox", { name: "Dashboard preview title" })
    fireEvent.click(screen.getByRole("button", { name: "Collapse Dashboard preview" }))
    expect(title).not.toBeVisible()
    expect(screen.getAllByRole("separator")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Expand Dashboard preview" }))
    expect(title).toBeVisible()
    hiddenGroup = {
      ...hiddenGroup,
      snapshot: {
        ...hiddenGroup.snapshot,
        groups: { hidden: true },
        visible: { show: true },
      },
    }
    rerender(example())
    expect(screen.getAllByRole("separator")).toHaveLength(2)
    hiddenGroup = {
      ...hiddenGroup,
      snapshot: {
        ...hiddenGroup.snapshot,
        groups: { hidden: false },
        visible: { show: false },
      },
    }
    rerender(example())
    expect(screen.getAllByRole("separator")).toHaveLength(1)
  })

  it("keeps grouped and ungrouped fields available in their declared groups", () => {
    const controller = createControls({
      version: 1,
      scope: "mixed",
      groups: [
        { id: "first", label: "First" },
        { id: "adjacent", label: "Adjacent" },
        { id: "last", label: "Last" },
      ],
      controls: [
        { id: "above", label: "Above", type: "text", default: "" },
        { id: "firstTitle", label: "First title", type: "text", default: "", group: "first" },
        {
          id: "adjacentTitle",
          label: "Adjacent title",
          type: "text",
          default: "",
          group: "adjacent",
        },
        { id: "between", label: "Between", type: "text", default: "" },
        { id: "lastTitle", label: "Last title", type: "text", default: "", group: "last" },
      ],
    })
    render(
      <ThemeProvider colorMode="auto">
        <ControlsFields scopes={[scopeProjection(controller)]} onCommand={() => undefined} />
      </ThemeProvider>,
    )
    for (const [group, label] of [
      ["First", "First title"],
      ["Adjacent", "Adjacent title"],
      ["Last", "Last title"],
    ]) {
      expect(
        within(screen.getByRole("group", { name: group })).getByRole("textbox", { name: label }),
      ).toBeVisible()
    }
    expect(screen.getByRole("textbox", { name: "Above" })).toBeVisible()
    expect(screen.getByRole("textbox", { name: "Between" })).toBeVisible()
  })

  it("keeps visible group headings with hidden fields and omits wholly empty collections", () => {
    const scope = scopeProjection(
      createControls({
        version: 1,
        scope: "headingOnly",
        groups: [{ id: "heading", label: "Heading only" }],
        controls: [
          { id: "title", label: "Hidden title", type: "text", default: "", group: "heading" },
        ],
      }),
    )
    scope.snapshot = { ...scope.snapshot, visible: { title: false } }
    const { container, rerender } = render(
      <ThemeProvider colorMode="auto">
        <ControlsFields scopes={[scope]} onCommand={() => undefined} />
      </ThemeProvider>,
    )
    expect(screen.getByRole("button", { name: "Collapse Heading only" })).toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    rerender(
      <ThemeProvider colorMode="auto">
        <ControlsFields scopes={[]} onCommand={() => undefined} />
      </ThemeProvider>,
    )
    expect(container.querySelectorAll(".controls-scope")).toHaveLength(0)
  })

  it("preserves toolbar and preview focus when a historically focused field disappears", () => {
    const controller = createControls({
      version: 1,
      scope: "outsideFocus",
      controls: [
        { id: "show", label: "Show title", type: "boolean", default: true },
        {
          id: "title",
          label: "Title",
          type: "text",
          default: "Title",
          when: { control: "show", equals: true },
        },
      ],
    })
    function example() {
      return (
        <ThemeProvider colorMode="auto">
          <button type="button">Toolbar</button>
          <iframe title="Preview" />
          <ControlsFields scopes={[scopeProjection(controller)]} onCommand={() => undefined} />
        </ThemeProvider>
      )
    }
    const { rerender } = render(example())
    const toolbar = screen.getByRole("button", { name: "Toolbar" })
    act(() => screen.getByRole("textbox", { name: "Title" }).focus())
    act(() => toolbar.focus())
    controller.update("show", false)
    rerender(example())
    expect(toolbar).toHaveFocus()
    controller.update("show", true)
    rerender(example())
    act(() => screen.getByRole("textbox", { name: "Title" }).focus())
    const preview = screen.getByTitle("Preview")
    act(() => preview.focus())
    controller.update("show", false)
    rerender(example())
    expect(preview).toHaveFocus()
    controller.update("show", true)
    rerender(example())
    act(() => screen.getByRole("textbox", { name: "Title" }).focus())
    controller.update("show", false)
    rerender(example())
    expect(screen.getByRole("region", { name: "Prototype options" })).toHaveFocus()
  })

  it("puts shared controls first regardless of discovery order and separates scopes without headings", () => {
    const page = scopeProjection(
      createControls({
        version: 1,
        scope: "orderedPage",
        label: "Page",
        controls: [{ id: "title", label: "Page title", type: "text", default: "Page" }],
      }),
    )
    const shared = scopeProjection(
      createControls({
        version: 1,
        scope: "orderedShared",
        label: "Shared",
        role: "shared",
        controls: [{ id: "enabled", label: "Enabled", type: "boolean", default: true }],
      }),
    )
    render(
      <ThemeProvider colorMode="auto">
        <ControlsFields scopes={[page, shared]} onCommand={() => undefined} />
      </ThemeProvider>,
    )
    const sharedRegion = screen.getByRole("region", { name: "Shared" })
    const pageRegion = screen.getByRole("region", { name: "Page" })
    const separator = within(pageRegion).getByRole("separator")
    expect(
      sharedRegion.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      separator.compareDocumentPosition(within(pageRegion).getByRole("textbox")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(screen.queryByRole("heading")).not.toBeInTheDocument()
  })
})
