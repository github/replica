import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import type { SubmitEvent } from "react"

import { HubThemeProvider } from "@components/hub-theme-provider"
import { ShareLinksForm } from "."
import story from "./stories"

const data = story.args.data

describe("ShareLinksForm()", () => {
  it("blocks an empty required label before submitting and accepts a completed label", async () => {
    const user = userEvent.setup()
    const submit = vi.fn((event: SubmitEvent<HTMLFormElement>) => event.preventDefault())
    render(<ShareLinksForm data={data} onSubmit={submit} />, { wrapper: HubThemeProvider })
    const input = screen.getByRole("textbox", { name: "Label" })
    const create = screen.getByRole("button", { name: "Create share link" })

    await user.click(create)
    expect(submit).not.toHaveBeenCalled()
    await user.type(input, "Partner review")
    await user.click(create)
    expect(submit).toHaveBeenCalledOnce()
  })

  it("offers only supplied expiry choices and selects a permitted browser default", () => {
    render(
      <ShareLinksForm
        data={{
          ...data,
          expirationOptions: [{ value: "one_day", label: "One day" }],
        }}
        action="/repositories/2001/prototypes/1/share_links"
      />,
      { wrapper: HubThemeProvider },
    )
    const expiry = screen.getByRole("combobox", { name: "Expires after" })
    expect(within(expiry).getAllByRole("option")).toHaveLength(1)
    expect(expiry).toHaveValue("one_day")
    expect(screen.queryByRole("option", { name: "Never" })).not.toBeInTheDocument()
  })

  it("defaults to the latest Build and submits the exact version selected", () => {
    const { rerender } = render(<ShareLinksForm data={data} action="/share-links" />, {
      wrapper: HubThemeProvider,
    })
    const version = screen.getByRole<HTMLSelectElement>("combobox", { name: "Version" })
    expect(version).toHaveDisplayValue("Build 2 (latest)")
    rerender(<ShareLinksForm data={{ ...data, buildNumbers: [3, 2, 1] }} action="/share-links" />)
    expect(version).toHaveDisplayValue("Build 3 (latest)")
    fireEvent.change(version, { target: { value: "1" } })
    expect(new FormData(version.form!).get("share_link[build_number]")).toBe("1")
    rerender(
      <ShareLinksForm data={{ ...data, buildNumbers: [4, 3, 2, 1] }} action="/share-links" />,
    )
    expect(version).toHaveValue("1")
    rerender(<ShareLinksForm data={{ ...data, buildNumbers: [4, 3, 2] }} action="/share-links" />)
    expect(version).toHaveValue("")
    expect(screen.getByRole("button", { name: "Create share link" })).toBeDisabled()
  })

  it("preserves native browser form submission and caller-owned hidden fields", () => {
    const { container } = render(
      <ShareLinksForm
        data={data}
        action="/repositories/2001/prototypes/1/share_links"
        hiddenFields={<input type="hidden" name="context" value="review" />}
      />,
      { wrapper: HubThemeProvider },
    )
    const form = screen.getByRole("textbox", { name: "Label" }).closest("form")
    expect(form).toHaveAttribute("action", "/repositories/2001/prototypes/1/share_links")
    expect(form).toHaveAttribute("method", "post")
    expect(container.querySelector('input[name="context"]')).toHaveValue("review")
    expect(screen.getByRole("textbox")).toHaveAttribute("name", "share_link[label]")
    expect(screen.getByRole("textbox")).toHaveAttribute("maxlength", "100")
    expect(screen.getByRole("combobox", { name: "Expires after" })).toHaveValue("seven_days")
  })

  it("uses controlled fields and callbacks without a browser action or CSRF token", () => {
    const submit = vi.fn((event: SubmitEvent<HTMLFormElement>) => event.preventDefault())
    const change = vi.fn()
    const { container } = render(
      <ShareLinksForm
        data={data}
        onSubmit={submit}
        label="Review"
        expiration="never"
        onLabelChange={change}
        onExpirationChange={change}
        error="Invalid label"
      />,
      { wrapper: HubThemeProvider },
    )
    const input = screen.getByRole("textbox")
    expect(input).toHaveValue("Review")
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid label")
    expect(screen.getByRole("combobox", { name: "Expires after" })).toHaveValue("never")
    expect(input.closest("form")).not.toHaveAttribute("action")
    expect(container.querySelector('input[name="authenticity_token"]')).toBeNull()
    expect(submit).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: "Partner review" } })
    expect(change).toHaveBeenCalledOnce()
    fireEvent.submit(input.closest("form")!)
    expect(submit).toHaveBeenCalledOnce()
  })

  it("disables mutations while keeping form contents visible", () => {
    render(
      <ShareLinksForm
        data={data}
        onSubmit={(event) => event.preventDefault()}
        disabled
        fieldsDisabled
        busy
      />,
      { wrapper: HubThemeProvider },
    )
    expect(screen.getByRole("textbox")).toBeDisabled()
    for (const field of screen.getAllByRole("combobox")) expect(field).toBeDisabled()
    expect(screen.getByRole("button", { name: "Create share link" })).toBeDisabled()
    expect(screen.getByRole("textbox").closest("form")).toHaveAttribute("aria-busy", "true")
  })

  it("labels the required field and announces its validation separately", () => {
    render(
      <ShareLinksForm
        data={data}
        onSubmit={(event) => event.preventDefault()}
        error="Invalid label"
      />,
      { wrapper: HubThemeProvider },
    )
    const label = screen.getByRole("textbox", { name: "Label" })
    expect(label).toBeRequired()
    expect(label).toHaveAttribute("aria-invalid", "true")
    expect(screen.queryByText("Required. Up to 100 UTF-8 bytes.")).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid label")
  })
})
