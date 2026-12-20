import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"
import { creationCatalog } from "@/storybook/fixtures/creation-catalog"

import { CanvasPrototypeCreation } from "."

describe("CanvasPrototypeCreation()", () => {
  it("submits a brief and optional details only after an explicit action and blocks duplicate clicks", () => {
    const submit = vi.fn(() => new Promise<void>(() => {}))
    render(
      <CanvasPrototypeCreation
        catalog={{ kind: "ready", data: creationCatalog }}
        busy={false}
        sent={false}
        error=""
        onSubmit={submit}
        onChange={() => {}}
        onRetry={() => {}}
        onConnect={() => {}}
      />,
      { wrapper: HubThemeProvider },
    )
    fireEvent.change(screen.getByRole("textbox", { name: creationCatalog.copy.heading }), {
      target: { value: "Make booking a pet's stay easier." },
    })
    fireEvent.click(screen.getByRole("button", { name: "Add details" }))
    fireEvent.change(screen.getByRole("textbox", { name: creationCatalog.copy.audienceLabel }), {
      target: { value: "Pet owners" },
    })
    fireEvent.click(screen.getByRole("button", { name: creationCatalog.copy.saveDetails }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
    fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      brief: "Make booking a pet's stay easier.",
      templateId: "default",
      details: { change: "", audience: "Pet owners", outcome: "" },
    })
  })

  it.each([
    [
      "the close button",
      () =>
        fireEvent.click(screen.getByRole("button", { name: creationCatalog.copy.closeDetails })),
    ],
    ["Escape", () => fireEvent.keyDown(document.activeElement!, { key: "Escape" })],
  ])("discards unsaved detail edits when %s closes the dialog", (_gesture, close) => {
    const submit = vi.fn(() => Promise.resolve())
    const change = vi.fn()
    render(
      <CanvasPrototypeCreation
        catalog={{ kind: "ready", data: creationCatalog }}
        busy={false}
        sent={false}
        error=""
        onSubmit={submit}
        onChange={change}
        onRetry={() => {}}
        onConnect={() => {}}
      />,
      { wrapper: HubThemeProvider },
    )
    fireEvent.change(screen.getByRole("textbox", { name: creationCatalog.copy.heading }), {
      target: { value: "Keep this brief." },
    })
    change.mockClear()
    fireEvent.click(screen.getByRole("button", { name: "Add details" }))
    fireEvent.change(screen.getByRole("textbox", { name: creationCatalog.copy.audienceLabel }), {
      target: { value: "Unsaved audience" },
    })
    close()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(change).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Add details" }))
    expect(screen.getByRole("textbox", { name: creationCatalog.copy.audienceLabel })).toHaveValue(
      "",
    )
    fireEvent.click(screen.getByRole("button", { name: creationCatalog.copy.closeDetails }))
    fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ details: { change: "", audience: "", outcome: "" } }),
    )
  })

  it("keeps the details dialog and its edits while the form is sending", () => {
    const props = {
      catalog: { kind: "ready", data: creationCatalog } as const,
      sent: false,
      error: "",
      onSubmit: vi.fn(() => Promise.resolve()),
      onChange: () => {},
      onRetry: () => {},
      onConnect: () => {},
    }
    const view = render(<CanvasPrototypeCreation {...props} busy={false} />, {
      wrapper: HubThemeProvider,
    })
    fireEvent.click(screen.getByRole("button", { name: "Add details" }))
    const audience = screen.getByRole("textbox", { name: creationCatalog.copy.audienceLabel })
    fireEvent.change(audience, { target: { value: "Pet owners" } })
    view.rerender(<CanvasPrototypeCreation {...props} busy />)

    expect(audience).toBeDisabled()
    expect(screen.getByRole("button", { name: creationCatalog.copy.saveDetails })).toBeDisabled()
    const close = screen.getByRole("button", { name: creationCatalog.copy.closeDetails })
    expect(close).toBeDisabled()
    fireEvent.click(close)
    fireEvent.keyDown(audience, { key: "Escape" })
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(audience).toHaveValue("Pet owners")
  })
  it("falls back from a removed template and returns focus when details close", () => {
    const submit = vi.fn(() => Promise.resolve())
    const team = { id: "team", name: "Team page", route: "/team" }
    const props = {
      busy: false,
      sent: false,
      error: "",
      onSubmit: submit,
      onChange: () => {},
      onRetry: () => {},
      onConnect: () => {},
    }
    const view = render(
      <CanvasPrototypeCreation
        {...props}
        catalog={{
          kind: "ready",
          data: { ...creationCatalog, templates: [...creationCatalog.templates, team] },
        }}
      />,
      { wrapper: HubThemeProvider },
    )
    fireEvent.change(screen.getByRole("textbox", { name: creationCatalog.copy.heading }), {
      target: { value: "Keep this brief." },
    })
    const label = creationCatalog.copy.templateLabel
    fireEvent.click(screen.getByRole("button", { name: `${label}: Default` }))
    fireEvent.click(screen.getByRole("option", { name: `${team.name} ${team.route}` }))
    expect(screen.getByRole("button", { name: `${label}: ${team.name}` })).toBeInTheDocument()
    const opener = screen.getByRole("button", { name: "Add details" })
    fireEvent.click(opener)
    expect(screen.getByRole("textbox", { name: creationCatalog.copy.changeLabel })).toHaveFocus()
    fireEvent.click(screen.getByRole("button", { name: creationCatalog.copy.closeDetails }))
    expect(screen.getByRole("button", { name: "Add details" })).toHaveFocus()

    view.rerender(
      <CanvasPrototypeCreation {...props} catalog={{ kind: "ready", data: creationCatalog }} />,
    )
    expect(screen.getByRole("textbox", { name: creationCatalog.copy.heading })).toHaveValue(
      "Keep this brief.",
    )
    expect(screen.getByRole("button", { name: `${label}: Default` })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ brief: "Keep this brief.", templateId: "default" }),
    )
  })

  it("returns focus to the brief after the disabled form finishes sending", () => {
    const props = {
      catalog: { kind: "ready", data: creationCatalog } as const,
      sent: false,
      error: "",
      onSubmit: vi.fn(() => Promise.resolve()),
      onChange: () => {},
      onRetry: () => {},
      onConnect: () => {},
    }
    const view = render(<CanvasPrototypeCreation {...props} busy={false} />, {
      wrapper: HubThemeProvider,
    })
    const brief = screen.getByRole("textbox", { name: creationCatalog.copy.heading })
    fireEvent.change(brief, { target: { value: "Make booking a pet's stay easier." } })
    brief.focus()
    fireEvent.keyDown(brief, { key: "Enter", metaKey: true })
    // Browsers move focus to the page when the fieldset disables its focused control.
    const elsewhere = document.body.appendChild(document.createElement("input"))
    elsewhere.focus()
    elsewhere.remove()
    view.rerender(<CanvasPrototypeCreation {...props} busy />)
    view.rerender(<CanvasPrototypeCreation {...props} busy={false} sent />)

    expect(props.onSubmit).toHaveBeenCalledOnce()
    expect(brief).toHaveFocus()
  })

  it("distinguishes no connection, empty catalog and catalog failure while keeping recovery available", () => {
    const connect = vi.fn()
    const retry = vi.fn()
    const props = {
      busy: false,
      sent: false,
      error: "",
      onSubmit: vi.fn(),
      onChange: vi.fn(),
      onRetry: retry,
      onConnect: connect,
    }
    const { rerender } = render(
      <CanvasPrototypeCreation {...props} catalog={{ kind: "disconnected" }} />,
      { wrapper: HubThemeProvider },
    )
    fireEvent.click(screen.getByRole("button", { name: "Connect to Hub" }))
    expect(connect).toHaveBeenCalledOnce()
    expect(screen.queryByRole("button", { name: "Create prototype" })).not.toBeInTheDocument()
    rerender(
      <CanvasPrototypeCreation
        {...props}
        catalog={{ kind: "ready", data: { ...creationCatalog, templates: [] } }}
      />,
    )
    expect(screen.getByText(/Hub returned no templates/)).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Reload templates" }))
    expect(retry).toHaveBeenCalledOnce()
    rerender(
      <CanvasPrototypeCreation
        {...props}
        catalog={{ kind: "failed", message: "Catalog unavailable" }}
      />,
    )
    expect(screen.getByText("Catalog unavailable")).toBeVisible()
    expect(screen.getByRole("button", { name: "Reload templates" })).toBeEnabled()
  })
})
