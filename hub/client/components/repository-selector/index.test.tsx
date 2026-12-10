import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { RepositorySelector } from "."

const data = {
  ariaLabel: "Choose repository. github/prototype selected",
  menuLabel: "Repositories",
  repositories: [
    { id: "2001", nameWithOwner: "github/prototype", path: "/repositories/2001" },
    { id: "2002", nameWithOwner: "github/empty", path: "/repositories/2002" },
  ],
  selectedRepositoryId: "2001",
}

const status = {
  loading: false,
  failed: true,
  loadingLabel: "Loading repositories...",
  errorLabel: "Hub could not load all repository choices.",
  retryLabel: "Retry repository choices",
}

describe("RepositorySelector()", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  })

  it("shows the selected repository and keeps its menu links", () => {
    render(<RepositorySelector {...data} />)

    const trigger = screen.getByRole("button", { name: data.ariaLabel })
    expect(trigger).toHaveTextContent("github/prototype")
    fireEvent.click(trigger)
    expect(screen.getByRole("menu", { name: data.ariaLabel })).toBeVisible()
    expect(screen.getByText(data.menuLabel)).toBeVisible()
    expect(screen.getByRole("menuitem", { name: "github/prototype" })).toHaveAttribute(
      "aria-current",
      "page",
    )
    expect(screen.getByRole("menuitem", { name: "github/empty" })).toHaveAttribute(
      "href",
      "/repositories/2002",
    )
  })

  it("keeps the repository menu labelled when collapsed", () => {
    render(<RepositorySelector {...data} collapsed />)

    const trigger = screen.getByRole("button", { name: data.ariaLabel })
    expect(trigger).not.toHaveTextContent("github/prototype")
    fireEvent.click(trigger)
    expect(screen.getByRole("menuitem", { name: "github/empty" })).toBeInTheDocument()
  })

  it("disables an empty selector until repositories exist", () => {
    render(
      <RepositorySelector
        {...data}
        emptyLabel="No repositories"
        repositories={[]}
        selectedRepositoryId={null}
      />,
    )

    expect(screen.getByRole("button", { name: data.ariaLabel })).toBeDisabled()
  })

  it("shows loading and retry states without losing the current repository", () => {
    const retry = vi.fn()
    const { rerender } = render(
      <RepositorySelector {...data} status={{ ...status, loading: true, failed: false }} />,
    )
    expect(screen.getByRole("status")).toHaveTextContent(status.loadingLabel)
    fireEvent.click(screen.getByRole("button", { name: data.ariaLabel }))
    expect(screen.getByRole("menuitem", { name: status.loadingLabel })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    expect(screen.getByRole("menuitem", { name: "github/prototype" })).toBeInTheDocument()

    rerender(<RepositorySelector {...data} status={{ ...status, onRetry: retry }} />)
    expect(screen.getByRole("status")).toHaveTextContent(status.errorLabel)
    expect(screen.getByRole("menuitem", { name: status.errorLabel })).toBeVisible()
    fireEvent.click(screen.getByRole("menuitem", { name: status.retryLabel }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it.each(["{Enter}", " "])("retries repository choices with %s", async (key) => {
    const user = userEvent.setup()
    const retry = vi.fn()
    render(<RepositorySelector {...data} status={{ ...status, onRetry: retry }} />)

    await user.click(screen.getByRole("button", { name: data.ariaLabel }))
    const item = screen.getByRole("menuitem", { name: status.retryLabel })
    item.focus()
    await user.keyboard(key)
    await waitFor(() => expect(retry).toHaveBeenCalledOnce())
  })
})
