import { ThemeProvider } from "@primer/react/next"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { addHubAdministratorsData } from "@/storybook/fixtures/hub-administration"

import { AddHubAdministrators } from "."
import type { HubAdministratorCandidate, HubAdministratorSearchResults } from "./types"

function candidate(index: number, login: string, name: string): HubAdministratorCandidate {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    provider: "github",
    login,
    name,
  }
}

describe("AddHubAdministrators()", () => {
  it("tracks independent dialog and result fades as searches, selections and viewport size change", async () => {
    const observers: {
      callback: ResizeObserverCallback
      targets: Element[]
      disconnected: boolean
    }[] = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        record: (typeof observers)[number]
        constructor(callback: ResizeObserverCallback) {
          this.record = { callback, targets: [], disconnected: false }
          observers.push(this.record)
        }
        observe(target: Element) {
          this.record.targets.push(target)
        }
        disconnect() {
          this.record.disconnected = true
        }
      },
    )
    let bodyHeight = 100
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("add-hub-administrators__body") ? bodyHeight : 60
    })
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("add-hub-administrators__body")
        ? 220
        : this.querySelectorAll("li").length * 40
    })
    const users = [candidate(1, "octocat", "The Octocat"), candidate(2, "mona", "Mona Lisa")]
    const { unmount } = render(
      <ThemeProvider>
        <AddHubAdministrators
          data={addHubAdministratorsData}
          onSearch={(query) => Promise.resolve({ users: query ? [users[1]!] : users, more: false })}
          onClose={vi.fn()}
        />
      </ThemeProvider>,
    )
    const dialog = screen.getByRole("alertdialog")
    const body = dialog.querySelector<HTMLElement>(".add-hub-administrators__body")!
    const results = dialog.querySelector<HTMLElement>(".add-hub-administrators__results")!
    const observedElements = [body, body.firstElementChild, results, results.firstElementChild]
    function fadeObservers() {
      return observers.filter(({ targets }) =>
        targets.some((target) => observedElements.includes(target)),
      )
    }
    function resize() {
      for (const observer of fadeObservers()) observer.callback([], {} as ResizeObserver)
    }
    expect(body).toHaveAttribute("data-scroll-end")
    expect(results).not.toHaveAttribute("data-scroll-end")
    expect(fadeObservers().map((observer) => observer.targets)).toEqual([
      [body, body.firstElementChild],
      [results, results.firstElementChild],
    ])
    fireEvent.click(await screen.findByRole("checkbox", { name: /The Octocat/ }))
    resize()
    expect(results).toHaveAttribute("data-scroll-end")
    fireEvent.scroll(results, { target: { scrollTop: 20 } })
    expect(results).toHaveAttribute("data-scroll-start")
    expect(results).not.toHaveAttribute("data-scroll-end")
    expect(body).not.toHaveAttribute("data-scroll-start")
    expect(body).toHaveAttribute("data-scroll-end")

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "mona" } })
    resize()
    expect(results).not.toHaveAttribute("data-scroll-start")
    expect(results).not.toHaveAttribute("data-scroll-end")
    await screen.findByRole("checkbox", { name: /Mona Lisa/ })
    resize()
    expect(results).toHaveAttribute("data-scroll-start")
    fireEvent.click(screen.getByRole("checkbox", { name: /The Octocat/ }))
    resize()
    expect(results).not.toHaveAttribute("data-scroll-start")
    expect(results).not.toHaveAttribute("data-scroll-end")

    fireEvent.scroll(body, { target: { scrollTop: 120 } })
    expect(body).toHaveAttribute("data-scroll-start")
    expect(body).not.toHaveAttribute("data-scroll-end")
    bodyHeight = 300
    resize()
    expect(body).not.toHaveAttribute("data-scroll-start")
    expect(body).not.toHaveAttribute("data-scroll-end")
    unmount()
    expect(fadeObservers().map((observer) => observer.disconnected)).toEqual([true, true])
  })

  it("searches on opening and requires selection and deliberate confirmation", async () => {
    const onSearch = vi.fn(() =>
      Promise.resolve({
        users: [candidate(1, "octocat", "The Octocat"), candidate(2, "mona", "Mona Lisa")],
        more: false,
      }),
    )
    render(
      <ThemeProvider>
        <AddHubAdministrators
          data={addHubAdministratorsData}
          onSearch={onSearch}
          onClose={vi.fn()}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole("searchbox", { name: "Search Hub users" })).toHaveFocus()
    expect(screen.queryByText(/^A role change requires GitHub/)).not.toBeInTheDocument()
    expect(screen.getByRole("searchbox")).toHaveAttribute(
      "placeholder",
      addHubAdministratorsData.searchPlaceholder,
    )
    expect(screen.queryByText("Select up to 50 users at a time.")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add selected administrators" })).toBeDisabled()
    fireEvent.click(await screen.findByRole("checkbox", { name: /Mona Lisa/ }))
    fireEvent.click(screen.getByRole("checkbox", { name: /The Octocat/ }))
    const submit = screen.getByRole<HTMLButtonElement>("button", {
      name: "Add selected administrators",
    })
    expect(submit).toBeDisabled()
    fireEvent.click(screen.getByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }))
    expect(submit).toBeEnabled()
    const form = submit.form!
    expect(form.querySelector('input[name="authenticity_token"]')).not.toBeInTheDocument()
    expect(
      Array.from(form.querySelectorAll<HTMLInputElement>('input[name="user_ids[]"]')).map(
        (input) => input.value,
      ),
    ).toEqual([candidate(2, "mona", "Mona Lisa").id, candidate(1, "octocat", "The Octocat").id])
    expect(form).toHaveAttribute("action", "/hub_admins")
    expect(form).toHaveAttribute("method", "post")
    expect(onSearch).toHaveBeenCalledWith("")
    expect(screen.getAllByRole("list")).toHaveLength(1)
    expect(screen.getAllByRole("checkbox", { name: /Mona Lisa/ })).toHaveLength(1)
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("The Octocat@octocat"),
      expect.stringContaining("Mona Lisa@mona"),
    ])
    expect(screen.queryByRole("region", { name: "Selected users" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("checkbox", { name: /Mona Lisa/ }))
    expect(submit).toBeDisabled()
    expect(
      screen.getByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }),
    ).not.toBeChecked()
    fireEvent.click(screen.getByRole("checkbox", { name: /The Octocat/ }))
    expect(
      screen.queryByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }),
    ).not.toBeInTheDocument()
    expect(submit).toBeDisabled()
  })

  it("retains selected accounts across searches and shows bounded result guidance", async () => {
    const onSearch = vi.fn((query: string) =>
      Promise.resolve({
        users: query
          ? [candidate(2, "mona", "Mona Lisa")]
          : [candidate(1, "octocat", "The Octocat")],
        more: !query,
      }),
    )
    render(
      <ThemeProvider>
        <AddHubAdministrators
          data={addHubAdministratorsData}
          onSearch={onSearch}
          onClose={vi.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.click(await screen.findByRole("checkbox", { name: /The Octocat/ }))
    expect(screen.getByText(addHubAdministratorsData.moreLabel)).toBeInTheDocument()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "mona" } })
    expect(screen.getByText(addHubAdministratorsData.loadingLabel)).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: /The Octocat/ })).toBeChecked()
    fireEvent.click(await screen.findByRole("checkbox", { name: /Mona Lisa/ }))
    const form = screen.getByRole<HTMLButtonElement>("button", {
      name: "Add selected administrators",
    }).form!
    expect(form.querySelectorAll('input[name="user_ids[]"]')).toHaveLength(2)
    expect(onSearch).toHaveBeenLastCalledWith("mona")
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("The Octocat@octocat"),
      expect.stringContaining("Mona Lisa@mona"),
    ])
    fireEvent.click(screen.getByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }))
    fireEvent.click(screen.getByRole("checkbox", { name: /The Octocat/ }))
    expect(
      screen.getByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }),
    ).not.toBeChecked()
    expect(screen.queryByRole("checkbox", { name: /The Octocat/ })).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } })
    await screen.findByRole("checkbox", { name: /The Octocat/ })
    expect(screen.getAllByRole("checkbox", { name: /Mona Lisa/ })).toHaveLength(1)
    expect(screen.getByRole("checkbox", { name: /Mona Lisa/ })).toBeChecked()
  })

  it("reports search failures explicitly and retries without losing selections", async () => {
    const onSearch = vi
      .fn()
      .mockResolvedValueOnce({ users: [candidate(2, "mona", "Mona Lisa")], more: false })
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce({ users: [], more: false })
    render(
      <ThemeProvider>
        <AddHubAdministrators
          data={addHubAdministratorsData}
          onSearch={onSearch}
          onClose={vi.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.click(await screen.findByRole("checkbox", { name: /Mona Lisa/ }))
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "other" } })
    expect(await screen.findByRole("alert")).toHaveTextContent(
      addHubAdministratorsData.searchFailedLabel,
    )
    expect(screen.getByRole("checkbox", { name: /Mona Lisa/ })).toBeChecked()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText(addHubAdministratorsData.emptyLabel)).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: /Mona Lisa/ })).toBeChecked()
  })

  it("caps selections at 50 across searches while allowing deselection", async () => {
    const users = Array.from({ length: 50 }, (_, index) =>
      candidate(index + 1, `pixel-${index}`, `Pixel Sprite ${index}`),
    )
    render(
      <ThemeProvider>
        <AddHubAdministrators
          data={addHubAdministratorsData}
          onSearch={(query) =>
            Promise.resolve({
              users: query ? [candidate(51, "nova", "Nova Pixel")] : users,
              more: !query,
            })
          }
          onClose={vi.fn()}
        />
      </ThemeProvider>,
    )
    await screen.findByRole("checkbox", { name: /Pixel Sprite 0/ })
    for (const checkbox of screen.getAllByRole("checkbox")) {
      fireEvent.click(checkbox)
    }
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nova" } })
    const nova = await screen.findByRole("checkbox", { name: /Nova Pixel/ })
    expect(nova).toBeDisabled()
    const form = screen.getByRole<HTMLButtonElement>("button", {
      name: "Add selected administrators",
    }).form!
    expect(new FormData(form).getAll("user_ids[]")).toHaveLength(50)
    const selected = screen.getByRole("checkbox", { name: /Pixel Sprite 0/ })
    expect(selected).toBeEnabled()
    fireEvent.click(selected)
    expect(nova).toBeEnabled()
    fireEvent.click(nova)
    expect(new FormData(form).getAll("user_ids[]")).toHaveLength(50)
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(50)
    expect(screen.getAllByRole("list")).toHaveLength(1)
  })

  it("ignores superseded search responses", async () => {
    let finish: ((results: HubAdministratorSearchResults) => void) | undefined
    const onSearch = vi.fn((query: string) =>
      query
        ? Promise.resolve({ users: [], more: false })
        : new Promise<HubAdministratorSearchResults>((resolve) => {
            finish = resolve
          }),
    )
    render(
      <ThemeProvider>
        <AddHubAdministrators
          data={addHubAdministratorsData}
          onSearch={onSearch}
          onClose={vi.fn()}
        />
      </ThemeProvider>,
    )
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith(""))
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "missing" } })
    expect(await screen.findByText(addHubAdministratorsData.emptyLabel)).toBeInTheDocument()
    finish?.({ users: [candidate(2, "mona", "Mona Lisa")], more: false })
    await waitFor(() => expect(screen.queryByText("@mona")).not.toBeInTheDocument())
  })

  it("prevents submission without confirmation and duplicate submissions", async () => {
    const membershipId = "22222222-2222-4222-8222-222222222222"
    render(
      <ThemeProvider>
        <AddHubAdministrators
          data={{ ...addHubAdministratorsData, operation: "DESIGNATE_ADMINISTRATORS" }}
          onSearch={() =>
            Promise.resolve({
              users: [
                {
                  id: membershipId,
                  provider: "github",
                  login: "mona",
                  name: "Mona Lisa",
                },
              ],
              more: false,
            })
          }
          onClose={vi.fn()}
        />
      </ThemeProvider>,
    )
    const form = screen.getByRole<HTMLButtonElement>("button", {
      name: "Add selected administrators",
    }).form!
    expect(fireEvent.submit(form)).toBe(false)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "mona" } })
    fireEvent.click(await screen.findByRole("checkbox", { name: /Mona Lisa/ }))
    expect(fireEvent.submit(form)).toBe(false)
    fireEvent.click(screen.getByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }))
    expect(fireEvent.submit(form)).toBe(true)
    expect(new FormData(form).get("confirmed")).toBeNull()
    expect(new FormData(form).get("operation")).toBe("DESIGNATE_ADMINISTRATORS")
    expect(new FormData(form).getAll("targetMembershipIds")).toEqual([membershipId])
    expect(screen.getByRole("button", { name: "Add selected administrators" })).toBeDisabled()
    expect(fireEvent.submit(form)).toBe(false)
  })

  it("blocks Escape, backdrop and close actions after submission starts", async () => {
    const onClose = vi.fn()
    render(
      <ThemeProvider>
        <AddHubAdministrators
          data={addHubAdministratorsData}
          onSearch={() =>
            Promise.resolve({
              users: [candidate(1, "octocat", "The Octocat")],
              more: false,
            })
          }
          onClose={onClose}
        />
      </ThemeProvider>,
    )

    fireEvent.click(await screen.findByRole("checkbox", { name: /The Octocat/ }))
    fireEvent.click(screen.getByRole("checkbox", { name: addHubAdministratorsData.confirmLabel }))
    const dialog = screen.getByRole("alertdialog", { name: addHubAdministratorsData.heading })
    const form = screen.getByRole<HTMLButtonElement>("button", {
      name: "Add selected administrators",
    }).form!
    expect(fireEvent.submit(form)).toBe(true)

    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" })
    expect(dialog).toBeInTheDocument()
    const closeButtons = screen.getAllByRole("button", {
      name: addHubAdministratorsData.cancelLabel,
    })
    expect(closeButtons).toHaveLength(2)
    closeButtons.forEach((button) => expect(button).toBeDisabled())
    expect(screen.getByRole("button", { name: "Add selected administrators" })).toBeDisabled()
    fireEvent.click(dialog.parentElement!)
    expect(dialog).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
