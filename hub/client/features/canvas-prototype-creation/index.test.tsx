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
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
    fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      brief: "Make booking a pet's stay easier.",
      templateId: "default",
      details: { change: "", audience: "Pet owners", outcome: "" },
    })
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
