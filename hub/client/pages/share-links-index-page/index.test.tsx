import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { ShareLinksIndexPage } from "."
import story from "./stories"
import type { ShareLinksIndexPageData } from "./types"

const writeText = vi.fn()

const PAGE_DATA: ShareLinksIndexPageData = {
  ...story.args.data,
  closePath: "/repositories/2001/prototypes/1?build=2",
  branchPath: "/repositories/2001/prototypes/1?build=2",
  form: {
    ...story.args.data.form,
    buildNumbers: [2, 1],
  },
  managementBuildNumber: 2,
  internalPath: "/repositories/2001/prototypes/1?build=2",
  buildOptions: [
    {
      number: 2,
      label: "v2",
      path: "/repositories/2001/prototypes/1?build=2",
      state: "successful",
    },
  ],
  selectedBuild: {
    number: 2,
  },
  shareLinks: [
    {
      buildLabel: "Build 2",
      createdAt: "2026-09-15T12:00:00Z",
      createdLabel: "Created by @octocat on Sep 15, 2026, 12:00 PM UTC",
      deletePath: "/repositories/2001/prototypes/1/share_links/1",
      deletePrompt: "Delete “Usability review”?",
      expiresAt: "2026-09-22T12:00:00Z",
      expiresLabel: "Expires Sep 22, 2026, 12:00 PM UTC",
      id: 1,
      label: "Usability review",
      url: "http://replica.localhost:19500/share/12345678-1234-1234-1234-123456789abc",
    },
  ],
}

describe("ShareLinksIndexPage()", () => {
  it("warns in the external group that public links can't comment and may expose information", () => {
    render(<ShareLinksIndexPage data={PAGE_DATA} />, { wrapper: HubThemeProvider })
    const external = screen.getByRole("region", { name: "External links" })
    expect(
      within(external).getByText(/Anyone with a link can view the build without signing in/),
    ).toHaveTextContent("Local and uncommitted changes are not included.")
    expect(within(external).getByRole("button", { name: "Create share link" })).toBeInTheDocument()
    expect(within(external).getByRole("link", { name: "Open" })).toBeInTheDocument()
  })

  it("offers the internal link to the selected Build in full screen by default", () => {
    const onChange = vi.fn()
    render(
      <ShareLinksIndexPage
        data={PAGE_DATA}
        previewPreference={{ fullScreenPreview: true, error: "", onChange }}
      />,
      { wrapper: HubThemeProvider },
    )
    const internal = screen.getByRole("region", { name: "Internal link" })
    const expected = new URL(
      "/repositories/2001/prototypes/1?build=2&view=minimized",
      window.location.href,
    ).href

    expect(
      within(internal).getByText(/access to the Hub and the prototyping repository/),
    ).toBeVisible()
    expect(within(internal).getByRole("textbox", { name: "Internal link" })).toHaveValue(expected)
    expect(
      within(internal).getByRole("link", { name: "Open internal prototype link" }),
    ).toHaveAttribute("href", expected)
    fireEvent.click(within(internal).getByRole("checkbox", { name: "Full screen preview" }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  it("opens the internal link with Hub's interface when full screen is off", () => {
    render(
      <ShareLinksIndexPage
        data={PAGE_DATA}
        previewPreference={{
          fullScreenPreview: false,
          error: "This setting could not be saved. It will only apply to this link.",
          onChange: vi.fn(),
        }}
      />,
      { wrapper: HubThemeProvider },
    )
    const internal = screen.getByRole("region", { name: "Internal link" })

    expect(within(internal).getByRole("textbox", { name: "Internal link" })).toHaveValue(
      new URL("/repositories/2001/prototypes/1?build=2", window.location.href).href,
    )
    expect(
      within(internal).getByRole("checkbox", { name: "Full screen preview" }),
    ).not.toBeChecked()
    expect(within(internal).getByRole("alert")).toHaveTextContent("could not be saved")
  })

  it("nests the unshareable Build explanation inside the external group", () => {
    render(
      <ShareLinksIndexPage
        data={{
          ...PAGE_DATA,
          unshareableHeading: "This Build can't be shared publicly",
          unshareableLabel: "Choose another Build.",
        }}
      />,
      { wrapper: HubThemeProvider },
    )

    expect(
      within(screen.getByRole("region", { name: "External links" })).getByRole("heading", {
        name: "This Build can't be shared publicly",
        level: 3,
      }),
    ).toBeVisible()
  })

  it("keeps the internal link when public sharing is disabled and explains it without a Build", () => {
    const { rerender } = render(
      <ShareLinksIndexPage data={{ ...PAGE_DATA, publicSharingEnabled: false }} />,
      { wrapper: HubThemeProvider },
    )
    expect(screen.getByRole("textbox", { name: "Internal link" })).toBeInTheDocument()

    rerender(
      <ShareLinksIndexPage
        data={{ ...PAGE_DATA, selectedBuild: undefined, internalPath: undefined }}
      />,
    )
    expect(
      within(screen.getByRole("region", { name: "Internal link" })).getByRole("status"),
    ).toHaveTextContent("Internal prototype link unavailable.")
  })

  it("explains disabled sharing without a create form or remembered public links", () => {
    render(<ShareLinksIndexPage data={{ ...PAGE_DATA, publicSharingEnabled: false }} />, {
      wrapper: HubThemeProvider,
    })
    expect(screen.getByRole("alert")).toHaveTextContent(PAGE_DATA.disabledLabel)
    expect(screen.queryByRole("button", { name: "Create share link" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Open" })).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "No active share links" })).not.toBeInTheDocument()
  })
  it("decorates copied and opened links while preserving source settings in native mutation forms", async () => {
    writeText.mockResolvedValue(undefined)
    const query = "rc.page.title=%22Configured%22"
    const { container, rerender } = render(
      <ShareLinksIndexPage
        data={PAGE_DATA}
        sourceControlQuery={query}
        controlSettings={{
          included: true,
          query,
          error: "",
          blocked: false,
          onChange: vi.fn(),
        }}
      />,
      { wrapper: HubThemeProvider },
    )
    const url = `${PAGE_DATA.shareLinks[0]!.url}?${query}`
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }))
    expect(writeText).toHaveBeenCalledWith(url)
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute("href", url)
    expect([...container.querySelectorAll('input[name="control_query"]')]).toHaveLength(2)
    for (const field of container.querySelectorAll('input[name="control_query"]'))
      expect(field).toHaveValue(query)
    rerender(
      <ShareLinksIndexPage
        data={PAGE_DATA}
        sourceControlQuery={query}
        controlSettings={{
          included: false,
          query: "",
          error: "",
          blocked: false,
          onChange: vi.fn(),
        }}
      />,
    )
    expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      PAGE_DATA.shareLinks[0]!.url,
    )
    expect(container.querySelector('input[name="control_query"]')).toHaveValue(query)
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument()
  })

  it("keeps public export links unchanged and says they don't include option settings", () => {
    const query = "rc.page.title=%22Configured%22"
    render(
      <ShareLinksIndexPage
        data={{
          ...PAGE_DATA,
          shareLinks: [{ ...PAGE_DATA.shareLinks[0]!, publicExport: true }],
        }}
        controlSettings={{ included: true, query, error: "", blocked: false, onChange: vi.fn() }}
      />,
      { wrapper: HubThemeProvider },
    )
    expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      PAGE_DATA.shareLinks[0]!.url,
    )
    expect(
      screen.getByText("Public export links do not include your current option settings."),
    ).toBeVisible()
    expect(screen.getByRole("textbox", { name: "Internal link" })).toHaveValue(
      new URL(`${PAGE_DATA.internalPath}&${query}&view=minimized`, window.location.href).href,
    )
  })

  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
  })

  it("uses the review workspace without breadcrumbs", () => {
    const { container } = render(<ShareLinksIndexPage data={PAGE_DATA} />, {
      wrapper: HubThemeProvider,
    })

    expect(container.querySelector(".repository-workspace")).toBeInTheDocument()
    expect(container.querySelector(".share-links__breadcrumbs")).not.toBeInTheDocument()
    expect(screen.getByRole("navigation", { name: "Repository navigation" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "prototype/welcome", level: 1 })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "prototype/welcome" })).toHaveAttribute(
      "href",
      "/repositories/2001/prototypes/1?build=2",
    )
    expect(
      screen
        .getByRole("heading", { name: "Share prototype", level: 2 })
        .closest('[data-component="TitleArea"]'),
    ).not.toBeNull()
    expect(screen.getByRole("button", { name: "Choose build, v2" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "More actions" }))
    expect(screen.getByRole("menuitem", { name: "History" })).toHaveAttribute(
      "href",
      "/repositories/2001/prototypes/1/builds",
    )
    expect(screen.queryByRole("link", { name: "Open in new tab" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute(
      "href",
      "/repositories/2001/prototypes/1?build=2",
    )
  })

  it("creates a seven-day share link for the selected Build", () => {
    render(<ShareLinksIndexPage data={PAGE_DATA} />, {
      wrapper: HubThemeProvider,
    })

    expect(screen.getByRole("heading", { name: "Share prototype" })).toBeInTheDocument()
    expect(screen.getByLabelText("Label")).toHaveAttribute("maxlength", "100")
    expect(screen.getByLabelText("Expires after")).toHaveValue("seven_days")
    expect(screen.getByRole("combobox", { name: "Version" })).toHaveValue("2")
    const form = screen.getByLabelText("Label").closest("form")
    expect(form).toHaveAttribute("action", PAGE_DATA.form.createPath)
    expect(form).toHaveAttribute("method", "post")
    expect(form?.querySelector('input[name="authenticity_token"]')).not.toBeInTheDocument()
    expect(form?.querySelector('input[name="management_build"]')).toHaveValue("2")
    expect(screen.getByRole("button", { name: "Create share link" })).toBeInTheDocument()
  })

  it("omits management selection from every default-view mutation form", () => {
    const { container } = render(
      <ShareLinksIndexPage data={{ ...PAGE_DATA, managementBuildNumber: undefined }} />,
      { wrapper: HubThemeProvider },
    )

    expect(container.querySelectorAll('input[name="management_build"]')).toHaveLength(0)
  })

  it("defaults to the new prototype's latest Build when switching prototypes", () => {
    const { rerender } = render(<ShareLinksIndexPage data={PAGE_DATA} />, {
      wrapper: HubThemeProvider,
    })
    fireEvent.change(screen.getByRole("combobox", { name: "Version" }), {
      target: { value: "1" },
    })
    expect(screen.getByRole("combobox", { name: "Version" })).toHaveValue("1")

    rerender(
      <ShareLinksIndexPage
        data={{
          ...PAGE_DATA,
          form: {
            ...PAGE_DATA.form,
            createPath: "/repositories/2001/prototypes/2/share-links",
          },
        }}
      />,
    )
    expect(screen.getByRole("combobox", { name: "Version" })).toHaveDisplayValue("Build 2 (latest)")
  })

  it("shows verification success and leaves creation to the user", () => {
    const notice =
      "GitHub authorization succeeded for this connection only. Return to the action and submit it again within five minutes."
    render(<ShareLinksIndexPage data={{ ...PAGE_DATA, notice }} />, {
      wrapper: HubThemeProvider,
    })

    expect(screen.getByRole("status")).toHaveTextContent(notice)
    expect(screen.getByRole("button", { name: "Create share link" })).toBeInTheDocument()
  })

  it("copies and opens an active share link", async () => {
    writeText.mockResolvedValue(undefined)
    render(<ShareLinksIndexPage data={PAGE_DATA} />, { wrapper: HubThemeProvider })

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }))

    expect(writeText).toHaveBeenCalledWith(
      "http://replica.localhost:19500/share/12345678-1234-1234-1234-123456789abc",
    )
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument()
    const open = screen.getByRole("link", { name: "Open" })
    expect(open).toHaveAttribute(
      "href",
      "http://replica.localhost:19500/share/12345678-1234-1234-1234-123456789abc",
    )
    expect(open.nextElementSibling).toContainElement(
      screen.getByRole("button", { name: "Delete link" }),
    )
  })

  it("explains why a share link cannot be created before a successful build", () => {
    render(
      <ShareLinksIndexPage
        data={{
          ...PAGE_DATA,
          buildOptions: [],
          form: { ...PAGE_DATA.form, buildNumbers: [] },
          closePath: "/repositories/2001/prototypes/1",
          selectedBuild: undefined,
          shareLinks: [],
        }}
      />,
      { wrapper: HubThemeProvider },
    )

    expect(screen.getByRole("heading", { name: "No successful Build" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create share link" })).not.toBeInTheDocument()
  })

  it("keeps browser deletion scoped and confirms it in Hub's themed dialog", () => {
    const link = PAGE_DATA.shareLinks[0]
    if (!link) throw new Error("Missing share-link fixture.")
    const confirm = vi.spyOn(window, "confirm")
    // Counts submissions that reach Hub's form handling, as FormBoundary does.
    const submitted = vi.fn()
    render(
      <div
        onSubmit={(event) => {
          if (!event.defaultPrevented) submitted()
          event.preventDefault()
        }}
      >
        <ShareLinksIndexPage data={PAGE_DATA} />
      </div>,
      { wrapper: HubThemeProvider },
    )
    const deleteButton = screen.getByRole("button", { name: "Delete link" })
    const form = deleteButton.closest("form")
    expect(form).toHaveAttribute("action", link.deletePath)
    expect(form?.querySelector('input[name="_method"]')).toHaveValue("delete")
    expect(form?.querySelector('input[name="authenticity_token"]')).not.toBeInTheDocument()
    expect(form?.querySelector('input[name="management_build"]')).toHaveValue("2")
    // The browser's confirm() keeps the browser theme, so Hub asks inside its own theme instead.
    fireEvent.click(deleteButton)
    const dialog = screen.getByRole("alertdialog", { name: link.deletePrompt })
    expect(dialog.closest("[data-color-mode]")).toHaveAttribute(
      "data-color-mode",
      document.documentElement.getAttribute("data-color-mode"),
    )
    expect(submitted).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Cancel" }).at(-1)!)
    expect(dialog).not.toBeInTheDocument()
    expect(submitted).not.toHaveBeenCalled()

    fireEvent.click(deleteButton)
    const reopened = screen.getByRole("alertdialog", { name: link.deletePrompt })
    fireEvent.click(within(reopened).getByRole("button", { name: "Delete link" }))
    expect(submitted).toHaveBeenCalledOnce()
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
  })
})
