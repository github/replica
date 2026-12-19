import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, it, vi } from "vitest"

import { PrototypeMetadataManagement } from "."
import type { PrototypeMetadataManagementData } from "./types"

const data: PrototypeMetadataManagementData = {
  heading: "Edit prototype listings",
  unlistedHeading: "Available branches",
  unlistedDescription:
    "Add a branch to Hub to make your prototype available for others to explore.",
  registeredHeading: "Prototypes in Hub",
  registeredEmptyLabel:
    "No prototypes in Hub yet. Once you add a branch, it will appear here so you can manage its details.",
  emptyLabel:
    "No branches available to add. When you create a new branch, it will appear here so you can add it to Hub.",
  nameLabel: "Name",
  descriptionLabel: "Description (optional)",
  startPageLabel: "Start page (optional)",
  startPageHint: "Paste a preview URL or route, including any query or fragment.",
  startPageImportedHint: "From .prototype; editing here overrides it.",
  addLabel: "Add to Hub",
  editLabel: "Edit details",
  deleteLabel: "Delete prototype",
  deleteConfirmLabel: "Delete prototype and branch",
  deletePendingLabel: "Deleting…",
  deleteDialogHeading: "Delete",
  deleteConsequences: [
    "The prototype leaves the gallery and its share links stop working. Exported share links may keep working briefly while Hub revokes them.",
    "Its Builds and reviews stay in Hub. Prototypes branched from it are not affected.",
  ],
  saveLabel: "Save details",
  cancelLabel: "Cancel",
  addDialogHeading: "Add branch to Hub",
  editDialogHeading: "Edit prototype details",
  closeDialogLabel: "Close dialog",
  nameMaximumLength: 255,
  descriptionMaximumLength: 500,
  candidateCheckFailed: false,
  candidateCheckFailedLabel: "Hub could not check which branches you can add.",
  candidateLoadingLabel: "Checking branches you can add...",
  candidateRetryLabel: "Retry branch check",
  candidateDataPath: "/repositories/2001/prototypes/manage?props_at=data.management",
  candidatePage: 1,
  candidatePageCount: 1,
  candidatePagePath: "/repositories/2001/prototypes/manage",
  paginationLabel: "Available branches pages",
  previousPageLabel: "Previous",
  previousPageAriaLabel: "Previous page",
  nextPageLabel: "Next",
  nextPageAriaLabel: "Next page",
  unlisted: [
    {
      id: "2",
      branchName: "prototype/new",
      name: "prototype/new",
      description: null,
      startPage: null,
      path: "/repositories/2001/prototypes/2/registration",
    },
  ],
  registered: [
    {
      id: "1",
      branchName: "prototype/welcome",
      name: "Welcome",
      description: "Explore the new welcome flow.",
      startPage: "/welcome?step=1#intro",
      path: "/repositories/2001/prototypes/1/registration",
    },
  ],
}

HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute("open", "")
}
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute("open")
  this.dispatchEvent(new Event("close"))
}

describe("PrototypeMetadataManagement()", () => {
  it("shows loading instead of empty results while keeping registered edits available", () => {
    render(<PrototypeMetadataManagement data={data} loading />)
    expect(screen.getByRole("status")).toHaveTextContent(data.candidateLoadingLabel)
    expect(screen.queryByText(data.emptyLabel)).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add to Hub: prototype/new" }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Edit details: prototype/welcome" })).toBeEnabled()
  })

  it("explains the branch deletion and submits only after confirmation", () => {
    // Counts submissions that reach Hub's form handling, as FormBoundary does.
    const submitted = vi.fn()
    render(
      <div
        onSubmit={(event) => {
          if (!event.defaultPrevented) submitted()
          event.preventDefault()
        }}
      >
        <PrototypeMetadataManagement data={data} />
      </div>,
    )
    const deleteButton = screen.getByRole("button", {
      name: "Delete prototype: prototype/welcome",
    })

    const form = deleteButton.closest("form")
    expect(form).toHaveAttribute("action", "/repositories/2001/prototypes/1/registration")
    expect(form?.querySelector('input[name="_method"]')).toHaveValue("delete")

    fireEvent.click(deleteButton)
    const dialog = screen.getByRole("alertdialog", { name: "Delete Welcome?" })
    expect(within(dialog).getByText("prototype/welcome")).toBeVisible()
    expect(within(dialog).getByText("deletes this branch", { selector: "strong" })).toBeVisible()
    for (const consequence of data.deleteConsequences) {
      expect(within(dialog).getByText(consequence)).toBeVisible()
    }
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Cancel" }).at(-1)!)
    expect(submitted).not.toHaveBeenCalled()

    fireEvent.click(deleteButton)
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: "Delete Welcome?" })).getByRole("button", {
        name: "Delete prototype and branch",
      }),
    )
    expect(submitted).toHaveBeenCalledOnce()
  })

  it("keeps an in-flight deletion open and shows a refusal before allowing dismissal", () => {
    function listing(saving: boolean, saveError?: string) {
      return (
        <div onSubmit={(event) => event.preventDefault()}>
          <PrototypeMetadataManagement data={data} saving={saving} saveError={saveError} />
        </div>
      )
    }
    const { rerender } = render(listing(false))
    fireEvent.click(screen.getByRole("button", { name: "Delete prototype: prototype/welcome" }))
    const dialog = screen.getByRole("alertdialog", { name: "Delete Welcome?" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete prototype and branch" }))

    rerender(listing(true))
    expect(within(dialog).getByRole("button", { name: "Deleting…" })).toBeDisabled()
    for (const cancel of within(dialog).getAllByRole("button", { name: "Cancel" })) {
      expect(cancel).toBeDisabled()
      fireEvent.click(cancel)
    }
    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" })
    expect(dialog).toBeVisible()

    rerender(listing(false, "Git refused to delete the checked-out branch."))
    expect(within(dialog).getByText("Git refused to delete the checked-out branch.")).toBeVisible()
    const cancel = within(dialog).getAllByRole("button", { name: "Cancel" }).at(-1)!
    expect(cancel).toBeEnabled()
    fireEvent.click(cancel)
    expect(dialog).not.toBeInTheDocument()
  })

  it("offers an explicit retry when the async branch request fails", () => {
    const retry = vi.fn()
    render(<PrototypeMetadataManagement data={data} loadFailed onRetry={retry} />)
    expect(screen.getByText(data.candidateCheckFailedLabel)).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: data.candidateRetryLabel }))
    expect(retry).toHaveBeenCalledOnce()
  })
  it("shows repository metadata import errors in the editor", () => {
    const message = "Could not import .prototype: fix the file or set the start page here."
    render(
      <PrototypeMetadataManagement
        data={{
          ...data,
          unlisted: data.unlisted.map((entry) => ({ ...entry, startPageImportError: message })),
        }}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Add to Hub: prototype/new" }))
    expect(screen.getByText(message)).toBeVisible()
  })

  it("explains when the start page follows .prototype", () => {
    render(
      <PrototypeMetadataManagement
        data={{
          ...data,
          registered: data.registered.map((entry) => ({ ...entry, startPageImported: true })),
        }}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Edit details: prototype/welcome" }))
    expect(
      screen.getByRole("textbox", { name: "Start page (optional)" }),
    ).toHaveAccessibleDescription(data.startPageImportedHint)
  })

  it("groups branches and listed prototypes in separate row lists", () => {
    render(
      <PrototypeMetadataManagement
        data={{
          ...data,
          unlisted: [
            ...data.unlisted,
            {
              id: "3",
              branchName: "prototype/navigation",
              name: "prototype/navigation",
              description: null,
              startPage: null,
              path: "/repositories/2001/prototypes/3/registration",
            },
          ],
          registered: [
            ...data.registered,
            {
              id: "4",
              branchName: "prototype/settings",
              name: "Settings",
              description: null,
              startPage: null,
              path: "/repositories/2001/prototypes/4/registration",
            },
          ],
        }}
      />,
    )

    const ready = screen.getByRole("region", { name: data.unlistedHeading })
    const listed = screen.getByRole("region", { name: data.registeredHeading })
    expect(within(ready).getByRole("list")).toHaveClass("prototype-metadata__list")
    expect(within(ready).getAllByRole("listitem")).toHaveLength(2)
    expect(within(ready).getByText(data.unlistedDescription)).toBeInTheDocument()
    expect(screen.queryByText(data.emptyLabel)).not.toBeInTheDocument()
    expect(within(listed).getByRole("list")).toHaveClass("prototype-metadata__list")
    expect(within(listed).getAllByRole("listitem")).toHaveLength(2)
    expect(screen.queryByText(data.registeredEmptyLabel)).not.toBeInTheDocument()
  })

  it("opens a branch form and returns focus when the dialog closes", () => {
    render(<PrototypeMetadataManagement data={data} />)

    const add = screen.getByRole("button", { name: "Add to Hub: prototype/new" })
    fireEvent.click(add)
    const dialog = screen.getByRole("dialog", { name: "Add branch to Hub" })
    const submit = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Add to Hub" })
    const form = submit.form
    const footer = submit.closest<HTMLElement>('[data-component="Dialog.Footer"]')!

    expect(within(footer).getAllByRole("button")).toEqual([
      within(footer).getByRole("button", { name: "Cancel" }),
      submit,
    ])
    expect(within(dialog).getByRole("textbox", { name: /^Name/ })).toHaveFocus()
    expect(form).toHaveAttribute("action", "/repositories/2001/prototypes/2/registration")
    expect(form).toHaveAttribute("method", "post")
    expect(Object.fromEntries(new FormData(form as HTMLFormElement))).toEqual({
      _method: "patch",
      "prototype[name]": "prototype/new",
      "prototype[description]": "",
      "prototype[start_page]": "",
      "prototype[start_page_was]": "",
    })

    fireEvent.click(within(dialog).getByRole("button", { name: "Close dialog" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(add).toHaveFocus()
  })

  it("opens registered details for editing", () => {
    render(<PrototypeMetadataManagement data={data} />)

    fireEvent.click(screen.getByRole("button", { name: "Edit details: prototype/welcome" }))
    const dialog = screen.getByRole("dialog", { name: "Edit prototype details" })
    const form = within(dialog).getByRole<HTMLButtonElement>("button", {
      name: "Save details",
    }).form

    expect(form).toHaveAttribute("action", "/repositories/2001/prototypes/1/registration")
    expect(Object.fromEntries(new FormData(form as HTMLFormElement))).toMatchObject({
      "prototype[name]": "Welcome",
      "prototype[description]": "Explore the new welcome flow.",
      "prototype[start_page]": "/welcome?step=1#intro",
      "prototype[start_page_was]": "/welcome?step=1#intro",
    })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Start page (optional)" }), {
      target: { value: "" },
    })
    expect(form).toHaveFormValues({ "prototype[start_page]": "" })
    expect(form?.checkValidity()).toBe(true)
    const name = within(dialog).getByRole<HTMLInputElement>("textbox", { name: /^Name/ })
    fireEvent.change(name, { target: { value: "" } })
    expect(name.validity.valueMissing).toBe(true)
    expect(form?.checkValidity()).toBe(false)
  })

  it("keeps the editor open while saving, then closes and restores focus", async () => {
    const view = render(<PrototypeMetadataManagement data={data} />)
    const edit = screen.getByRole("button", { name: "Edit details: prototype/welcome" })
    fireEvent.click(edit)

    const dialog = screen.getByRole("dialog", { name: "Edit prototype details" })
    fireEvent.click(dialog.parentElement!)
    expect(dialog).toBeInTheDocument()

    view.rerender(<PrototypeMetadataManagement data={data} saving />)
    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" })
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: data.closeDialogLabel })).toBeDisabled()
    expect(within(dialog).getByRole("button", { name: data.cancelLabel })).toBeDisabled()

    view.rerender(<PrototypeMetadataManagement data={data} saved />)
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(edit).toHaveFocus()
  })

  it("keeps registered edits available when branch checks fail", () => {
    render(
      <PrototypeMetadataManagement
        data={{ ...data, candidateCheckFailed: true, candidatePageCount: 2 }}
      />,
    )

    expect(screen.getByText(data.candidateCheckFailedLabel)).toBeInTheDocument()
    expect(screen.queryByText(data.emptyLabel)).not.toBeInTheDocument()
    expect(screen.queryByText(data.unlistedDescription)).not.toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: data.paginationLabel })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Edit details: prototype/welcome" })).toBeEnabled()
  })

  it("links to eligible pages and marks the current page", () => {
    render(
      <PrototypeMetadataManagement data={{ ...data, candidatePage: 2, candidatePageCount: 3 }} />,
    )

    const pages = screen.getByRole("navigation", { name: data.paginationLabel })
    expect(within(pages).getByRole("link", { name: "Previous Page" })).toHaveAttribute(
      "href",
      data.candidatePagePath,
    )
    expect(within(pages).getByRole("link", { name: "Page 1" })).toHaveAttribute(
      "href",
      data.candidatePagePath,
    )
    expect(within(pages).getByRole("link", { name: "Page 2" })).toHaveAttribute(
      "aria-current",
      "page",
    )
    expect(within(pages).getByRole("link", { name: "Next Page" })).toHaveAttribute(
      "href",
      `${data.candidatePagePath}?page=3`,
    )
  })

  it("shows no pagination for a single page or an empty set", () => {
    const { rerender } = render(<PrototypeMetadataManagement data={data} />)

    expect(screen.queryByRole("navigation", { name: data.paginationLabel })).not.toBeInTheDocument()

    rerender(
      <PrototypeMetadataManagement data={{ ...data, candidatePageCount: 0, unlisted: [] }} />,
    )
    expect(screen.getByText(data.emptyLabel)).toBeInTheDocument()
    expect(screen.queryByText(data.unlistedDescription)).not.toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: data.paginationLabel })).not.toBeInTheDocument()
  })

  it("keeps the Hub section visible when empty regardless of available branches", () => {
    const { rerender } = render(<PrototypeMetadataManagement data={{ ...data, registered: [] }} />)

    const listed = screen.getByRole("region", { name: data.registeredHeading })
    expect(within(listed).getByText(data.registeredEmptyLabel)).toBeInTheDocument()
    expect(within(listed).queryByRole("list")).not.toBeInTheDocument()
    expect(screen.getByText(data.unlistedDescription)).toBeInTheDocument()

    rerender(
      <PrototypeMetadataManagement
        data={{ ...data, candidatePageCount: 0, unlisted: [], registered: [] }}
      />,
    )

    expect(screen.getByRole("heading", { name: data.registeredHeading })).toBeInTheDocument()
    expect(screen.getByText(data.registeredEmptyLabel)).toBeInTheDocument()
    expect(screen.getByText(data.emptyLabel)).toBeInTheDocument()
    expect(screen.queryByText(data.unlistedDescription)).not.toBeInTheDocument()
  })
})
