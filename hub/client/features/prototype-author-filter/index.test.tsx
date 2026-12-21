import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { prototypeListing } from "@/storybook/fixtures/prototype-listing"
import type { PrototypeListingControls } from "@utils/prototype-listing/types"

import { PrototypeAuthorFilter } from "."

describe("PrototypeAuthorFilter()", () => {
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

  it("pins Me first and supports selecting and clearing an author with the keyboard", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const onSearch = vi.fn(() => Promise.resolve({ authors: [], nextCursor: null }))
    const { rerender } = render(
      <PrototypeAuthorFilter listing={prototypeListing} onChange={onChange} onSearch={onSearch} />,
    )
    const trigger = screen.getByRole("button", { name: "User: All users" })
    await user.click(trigger)
    const listbox = await screen.findByRole("listbox")
    expect(within(listbox).getAllByRole("option")[0]).toHaveTextContent("Me")
    expect(screen.getByRole("combobox", { name: "Search users" })).toHaveFocus()
    expect(within(listbox).getByRole("option", { name: "All users" })).toHaveAttribute(
      "aria-selected",
      "true",
    )
    await user.keyboard("{Enter}")
    expect(onChange).toHaveBeenCalledExactlyOnceWith("me")
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())

    rerender(
      <PrototypeAuthorFilter
        listing={{ ...prototypeListing, author: "me", authorLabel: "Me" }}
        onChange={onChange}
        onSearch={onSearch}
      />,
    )
    await user.click(screen.getByRole("button", { name: "User: Me" }))
    await user.keyboard("{ArrowDown}{Enter}")
    expect(onChange).toHaveBeenLastCalledWith("")
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument())
  })

  it("replaces author pages and ignores stale results after the search changes", async () => {
    const user = userEvent.setup()
    let finishOldSearch!: (
      results: Awaited<ReturnType<PrototypeListingControls["loadAuthors"]>>,
    ) => void
    const oldSearch = new Promise<Awaited<ReturnType<PrototypeListingControls["loadAuthors"]>>>(
      (resolve) => {
        finishOldSearch = resolve
      },
    )
    const onSearch = vi
      .fn<PrototypeListingControls["loadAuthors"]>(() =>
        Promise.resolve({
          authors: [{ id: "2", login: "mona", name: null, avatarUrl: null }],
          nextCursor: "next",
        }),
      )
      .mockResolvedValueOnce({
        authors: [{ id: "1", login: "octocat", name: null, avatarUrl: null }],
        nextCursor: "next",
      })
    render(
      <PrototypeAuthorFilter listing={prototypeListing} onChange={vi.fn()} onSearch={onSearch} />,
    )
    await user.click(screen.getByRole("button", { name: "User: All users" }))
    expect(await screen.findByRole("option", { name: "@octocat" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "More" }))
    expect(await screen.findByRole("option", { name: "@mona" })).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: "@octocat" })).not.toBeInTheDocument()
    onSearch.mockReturnValueOnce(oldSearch)
    const input = screen.getByRole("combobox", { name: "Search users" })
    fireEvent.change(input, { target: { value: "old" } })
    await waitFor(() =>
      expect(onSearch).toHaveBeenLastCalledWith("old", null, expect.any(AbortSignal)),
    )
    fireEvent.change(input, { target: { value: "mona" } })
    await waitFor(() =>
      expect(onSearch).toHaveBeenLastCalledWith("mona", null, expect.any(AbortSignal)),
    )
    expect(await screen.findByRole("option", { name: "@mona" })).toBeInTheDocument()
    await act(async () => {
      finishOldSearch({
        authors: [{ id: "3", login: "outdated", name: null, avatarUrl: null }],
        nextCursor: null,
      })
      await oldSearch
    })
    expect(screen.queryByRole("option", { name: "@outdated" })).not.toBeInTheDocument()
    expect(screen.getByRole("option", { name: "@mona" })).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument())
  })

  it("recognizes the signed-in username as the pinned Me choice", async () => {
    const user = userEvent.setup()
    const onSearch = vi.fn(() => Promise.resolve({ authors: [], nextCursor: null }))
    const onChange = vi.fn()
    render(
      <PrototypeAuthorFilter listing={prototypeListing} onChange={onChange} onSearch={onSearch} />,
    )
    await user.click(screen.getByRole("button", { name: "User: All users" }))
    fireEvent.change(screen.getByRole("combobox", { name: "Search users" }), {
      target: { value: "@OCTOCAT" },
    })

    await waitFor(() =>
      expect(onSearch).toHaveBeenLastCalledWith("@OCTOCAT", null, expect.anything()),
    )
    expect(screen.queryByText(prototypeListing.copy.noAuthors)).not.toBeInTheDocument()
    expect(screen.getAllByRole("option")).toHaveLength(2)
    await user.click(screen.getByRole("option", { name: "Me", description: "@octocat" }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith("me")
  })

  it("reports lookup failures and retries without losing the pinned Me option", async () => {
    const user = userEvent.setup()
    const onSearch = vi
      .fn(() => Promise.resolve({ authors: [], nextCursor: null }))
      .mockRejectedValueOnce(new Error("Unavailable"))
    render(
      <PrototypeAuthorFilter listing={prototypeListing} onChange={vi.fn()} onSearch={onSearch} />,
    )
    await user.click(screen.getByRole("button", { name: "User: All users" }))
    expect(await screen.findByText(prototypeListing.copy.authorsFailed)).toBeVisible()
    expect(screen.getByRole("option", { name: "Me", description: "@octocat" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(onSearch).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(prototypeListing.copy.authorsFailed)).not.toBeInTheDocument()
    expect(screen.getByRole("option", { name: "Me", description: "@octocat" })).toBeInTheDocument()
    fireEvent.change(screen.getByRole("combobox", { name: "Search users" }), {
      target: { value: "missing" },
    })
    expect(await screen.findByText("No matching users")).toBeVisible()
  })
})
