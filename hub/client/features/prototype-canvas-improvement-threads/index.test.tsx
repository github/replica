import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"

import { ImprovementThreads } from "."
import type { ImprovementThread } from "./types"
import { copy } from "./en"

const filterButton = new RegExp(`^${copy.filter}:`)

describe("ImprovementThreads()", () => {
  it.each([true, false])(
    "resolves only ready notes in order and stops on failure: %s",
    async (success) => {
      const thread: ImprovementThread = {
        id: 1,
        revision: 1,
        author: "You",
        body: "Keep the save action visible",
        target: "Save",
        path: "/projects",
        status: "ready",
        originalPending: false,
        messages: [],
      }
      let finish: (value: boolean) => void
      const onResolve = vi
        .fn<(thread: ImprovementThread) => Promise<boolean>>()
        .mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              finish = resolve
            }),
        )
        .mockResolvedValue(true)
      const threads: ImprovementThread[] = [
        thread,
        { ...thread, id: 2, status: "open", originalPending: true },
        { ...thread, id: 3, status: "sent" },
        { ...thread, id: 4, status: "blocked" },
        { ...thread, id: 5, status: "resolved" },
        { ...thread, id: 6 },
      ]
      const props = {
        threads,
        identity: "branch",
        open: true,
        onOpen: vi.fn(),
        onClose: vi.fn(),
        onFollowUp: vi.fn().mockResolvedValue(true),
        onResolve,
        onDelete: vi.fn().mockResolvedValue(true),
        onFix: vi.fn().mockResolvedValue(true),
      }
      const view = render(<ImprovementThreads {...props} />)
      expect(screen.queryByRole("button", { name: copy.resolveAll })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: filterButton }))
      fireEvent.click(screen.getByRole("menuitemradio", { name: copy.ready }))
      const resolveAll = screen.getByRole("button", { name: copy.resolveAll })
      expect(screen.queryByRole("button", { name: /Fix all/ })).not.toBeInTheDocument()
      fireEvent.click(resolveAll)
      expect(resolveAll).toBeDisabled()
      fireEvent.click(resolveAll)
      expect(onResolve).toHaveBeenCalledExactlyOnceWith(thread)
      await act(async () => {
        finish(success)
        await Promise.resolve()
      })
      await waitFor(() => expect(resolveAll).toBeEnabled())
      expect(onResolve.mock.calls.map(([item]) => item.id)).toEqual(success ? [1, 6] : [1])
      expect(props.onFix).not.toHaveBeenCalled()

      view.rerender(<ImprovementThreads {...props} threads={[]} />)
      expect(resolveAll).toBeDisabled()
      fireEvent.click(screen.getByRole("button", { name: filterButton }))
      fireEvent.click(screen.getByRole("menuitemradio", { name: copy.resolved }))
      expect(screen.queryByRole("button", { name: copy.resolveAll })).not.toBeInTheDocument()
    },
  )

  it("resolves only ready notes from the Active notes menu", async () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "ready",
      originalPending: false,
      messages: [],
    }
    const onResolve = vi.fn<(item: ImprovementThread) => Promise<boolean>>().mockResolvedValue(true)
    const props = {
      identity: "branch",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve,
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(
      <ImprovementThreads
        {...props}
        threads={[
          thread,
          { ...thread, id: 2, status: "open", originalPending: true },
          { ...thread, id: 3, status: "resolved" },
          { ...thread, id: 4 },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: copy.moreActions }))
    fireEvent.click(screen.getByRole("menuitem", { name: copy.resolveReady(2) }))
    await waitFor(() => expect(onResolve.mock.calls.map(([item]) => item.id)).toEqual([1, 4]))
    expect(props.onFix).not.toHaveBeenCalled()

    view.rerender(
      <ImprovementThreads
        {...props}
        threads={[{ ...thread, id: 2, status: "open", originalPending: true }]}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: copy.moreActions }))
    expect(screen.getByRole("menuitem", { name: copy.resolveReady(0) })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
  })

  it.each([true, false])(
    "deletes resolved notes at their confirmed revisions and stops on failure: %s",
    async (success) => {
      const thread: ImprovementThread = {
        id: 1,
        revision: 1,
        author: "You",
        body: "Keep the save action visible",
        target: "Save",
        path: "/projects",
        status: "resolved",
        originalPending: false,
        messages: [],
      }
      const onDelete = vi
        .fn<(item: ImprovementThread) => Promise<boolean>>()
        .mockResolvedValueOnce(success)
        .mockResolvedValue(true)
      const props = {
        identity: "branch",
        open: true,
        onOpen: vi.fn(),
        onClose: vi.fn(),
        onFollowUp: vi.fn().mockResolvedValue(true),
        onResolve: vi.fn().mockResolvedValue(true),
        onDelete,
        onFix: vi.fn().mockResolvedValue(true),
      }
      const threads = [thread, { ...thread, id: 2, status: "ready" as const }, { ...thread, id: 3 }]
      const view = render(<ImprovementThreads {...props} threads={threads} />)
      expect(screen.queryByRole("button", { name: copy.deleteAll })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: filterButton }))
      fireEvent.click(screen.getByRole("menuitemradio", { name: copy.resolved }))
      fireEvent.click(screen.getByRole("button", { name: copy.deleteAll }))
      const dialog = screen.getByRole("dialog", { name: copy.deleteAllTitle })
      expect(dialog).toHaveTextContent(copy.deleteAllBody(2))
      expect(onDelete).not.toHaveBeenCalled()

      view.rerender(
        <ImprovementThreads
          {...props}
          threads={threads.map((item) => ({ ...item, revision: 2 }))}
        />,
      )
      fireEvent.click(within(dialog).getByRole("button", { name: copy.deleteAll }))
      await waitFor(() => expect(onDelete).toHaveBeenCalled())
      await waitFor(() =>
        expect(onDelete.mock.calls.map(([item]) => [item.id, item.revision])).toEqual(
          success
            ? [
                [1, 1],
                [3, 1],
              ]
            : [[1, 1]],
        ),
      )
      if (success)
        await waitFor(() =>
          expect(
            screen.queryByRole("dialog", { name: copy.deleteAllTitle }),
          ).not.toBeInTheDocument(),
        )
      else expect(screen.getByRole("dialog", { name: copy.deleteAllTitle })).toBeVisible()
    },
  )

  it("blocks Delete all after the branch changes", () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "resolved",
      originalPending: false,
      messages: [],
    }
    const props = {
      threads: [thread],
      identity: "first",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: filterButton }))
    fireEvent.click(screen.getByRole("menuitemradio", { name: copy.resolved }))
    fireEvent.click(screen.getByRole("button", { name: copy.deleteAll }))
    view.rerender(<ImprovementThreads {...props} identity="second" />)
    const dialog = screen.getByRole("dialog", { name: copy.deleteAllTitle })
    expect(within(dialog).getByRole("alert")).toHaveTextContent(copy.changedIdentity)
    const confirm = within(dialog).getByRole("button", { name: copy.deleteAll })
    expect(confirm).toBeDisabled()
    fireEvent.click(confirm)
    expect(props.onDelete).not.toHaveBeenCalled()
  })

  it("keeps Delete all open until a pending deletion settles and stops after a branch change", async () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "resolved",
      originalPending: false,
      messages: [],
    }
    let finish: ((deleted: boolean) => void) | undefined
    const onDelete = vi
      .fn<(item: ImprovementThread) => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockResolvedValue(true)
    const props = {
      threads: [thread, { ...thread, id: 2 }],
      identity: "first",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete,
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: filterButton }))
    fireEvent.click(screen.getByRole("menuitemradio", { name: copy.resolved }))
    fireEvent.click(screen.getByRole("button", { name: copy.deleteAll }))
    const dialog = screen.getByRole("dialog", { name: copy.deleteAllTitle })
    fireEvent.click(within(dialog).getByRole("button", { name: copy.deleteAll }))
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1))

    const dismissButtons = within(dialog).getAllByRole("button", {
      name: copy.comments.cancelEditLabel,
    })
    expect(dismissButtons.at(-1)).toBeDisabled()
    for (const button of dismissButtons) fireEvent.click(button)
    fireEvent(dialog, new Event("cancel", { cancelable: true }))
    expect(screen.getByRole("dialog", { name: copy.deleteAllTitle })).toBeVisible()

    view.rerender(<ImprovementThreads {...props} identity="second" />)
    finish?.(true)
    await waitFor(() => expect(dismissButtons.at(-1)).toBeEnabled())
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("dialog", { name: copy.deleteAllTitle })).toBeVisible()
  })

  it.each(["fix", "resolve"] as const)(
    "applies %s only to selected notes eligible for that action",
    async (action) => {
      function makeThread(id: number, body: string, status: "open" | "ready"): ImprovementThread {
        return {
          id,
          revision: 1,
          author: "You",
          body,
          target: "Save",
          path: "/projects",
          status,
          originalPending: status === "open",
          messages: [],
        }
      }
      const open = makeThread(1, "First open note", "open")
      const anotherOpen = makeThread(2, "Second open note", "open")
      const ready = makeThread(3, "First ready note", "ready")
      const anotherReady = makeThread(4, "Second ready note", "ready")
      const unselectedOpen = makeThread(5, "Unselected open note", "open")
      const unselectedReady = makeThread(6, "Unselected ready note", "ready")
      const onFixSelected = vi
        .fn<(items: ImprovementThread[]) => Promise<boolean>>()
        .mockResolvedValue(true)
      const onResolve = vi
        .fn<(item: ImprovementThread) => Promise<boolean>>()
        .mockResolvedValue(true)
      render(
        <ImprovementThreads
          threads={[open, anotherOpen, ready, anotherReady, unselectedOpen, unselectedReady]}
          identity="branch"
          open
          onOpen={vi.fn()}
          onClose={vi.fn()}
          onFollowUp={vi.fn().mockResolvedValue(true)}
          onResolve={onResolve}
          onDelete={vi.fn().mockResolvedValue(true)}
          onFixSelected={onFixSelected}
          onFix={vi.fn().mockResolvedValue(true)}
        />,
      )

      const openCard = screen.getByRole("button", { name: `Open improvement: ${open.body}` })
      fireEvent.mouseEnter(openCard)
      fireEvent.focus(openCard)
      fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${open.body}` }))
      fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${anotherOpen.body}` }))
      fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${ready.body}` }))
      fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${anotherReady.body}` }))

      const fix = screen.getByRole("button", { name: "Fix selected 2" })
      const resolve = screen.getByRole("button", { name: "Mark as resolved 2" })
      expect(fix).toBeVisible()
      expect(resolve).toBeVisible()
      expect(screen.getByRole("button", { name: copy.clearSelection })).toBeVisible()

      if (action === "fix") {
        fireEvent.click(fix)
        await waitFor(() =>
          expect(onFixSelected).toHaveBeenCalledExactlyOnceWith([open, anotherOpen]),
        )
        expect(onResolve).not.toHaveBeenCalled()
      } else {
        fireEvent.click(resolve)
        await waitFor(() =>
          expect(onResolve.mock.calls.map(([item]) => item.id)).toEqual([
            ready.id,
            anotherReady.id,
          ]),
        )
        expect(onFixSelected).not.toHaveBeenCalled()
      }
    },
  )

  it("clears note selection when the filter, sidebar, or branch changes", () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "open",
      originalPending: true,
      messages: [],
    }
    const props = {
      threads: [thread],
      identity: "first branch",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    function selection() {
      return screen.queryByRole("region", { name: copy.selection })
    }
    function selectNote() {
      expect(screen.getByRole("button", { name: copy.moreActions })).toBeInTheDocument()
      fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${thread.body}` }))
      expect(selection()).toBeInTheDocument()
      // Only the selection's actions remain while notes are selected.
      expect(screen.queryByRole("button", { name: copy.moreActions })).not.toBeInTheDocument()
      expect(screen.queryByRole("button", { name: copy.deleteAll })).not.toBeInTheDocument()
    }
    function chooseFilter(label: string) {
      fireEvent.click(screen.getByRole("button", { name: filterButton }))
      fireEvent.click(screen.getByRole("menuitemradio", { name: label }))
    }

    selectNote()
    chooseFilter(copy.ready)
    expect(selection()).not.toBeInTheDocument()
    chooseFilter(copy.allActive)
    expect(selection()).not.toBeInTheDocument()

    selectNote()
    view.rerender(<ImprovementThreads {...props} open={false} />)
    expect(selection()).not.toBeInTheDocument()
    view.rerender(<ImprovementThreads {...props} />)
    expect(selection()).not.toBeInTheDocument()

    selectNote()
    view.rerender(<ImprovementThreads {...props} identity="second branch" />)
    expect(selection()).not.toBeInTheDocument()
  })

  it("submits the revision the user checked even after a note refresh", async () => {
    const note: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "open",
      originalPending: true,
      messages: [],
    }
    const props = {
      identity: "main",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn(),
      onResolve: vi.fn(),
      onDelete: vi.fn(),
      onFix: vi.fn(),
      onFixSelected: vi.fn().mockResolvedValue(false),
    }
    const view = render(<ImprovementThreads {...props} threads={[note]} />)
    fireEvent.click(screen.getByRole("checkbox", { name: copy.select(note.body) }))
    view.rerender(<ImprovementThreads {...props} threads={[{ ...note, revision: 2 }]} />)

    fireEvent.click(screen.getByRole("button", { name: "Fix selected 1" }))

    await waitFor(() =>
      expect(props.onFixSelected).toHaveBeenCalledWith([
        expect.objectContaining({ id: 1, revision: 1 }),
      ]),
    )
  })

  it("clears a selection when a note becomes ineligible and does not restore it", () => {
    const open: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "open",
      originalPending: true,
      messages: [],
    }
    const ready: ImprovementThread = {
      ...open,
      id: 2,
      body: "Align the menus",
      status: "ready",
      originalPending: false,
    }
    const props = {
      threads: [open, ready],
      identity: "main",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
      onFixSelected: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)

    fireEvent.click(screen.getByRole("checkbox", { name: copy.select(open.body) }))
    fireEvent.click(screen.getByRole("checkbox", { name: copy.select(ready.body) }))
    expect(screen.getByText(copy.selected(2))).toBeInTheDocument()

    view.rerender(
      <ImprovementThreads {...props} threads={[open, { ...ready, status: "resolved" }]} />,
    )
    expect(screen.getByText(copy.selected(1))).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Mark as resolved/ })).not.toBeInTheDocument()

    view.rerender(
      <ImprovementThreads
        {...props}
        threads={[
          { ...open, status: "sent", originalPending: false },
          { ...ready, status: "resolved" },
        ]}
      />,
    )
    expect(screen.queryByText(/ selected$/)).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()

    view.rerender(
      <ImprovementThreads
        {...props}
        threads={[{ ...open, revision: 3, status: "ready", originalPending: false }]}
      />,
    )
    expect(screen.getByRole("checkbox", { name: copy.select(open.body) })).not.toBeChecked()
    expect(screen.queryByRole("button", { name: /^Mark as resolved/ })).not.toBeInTheDocument()
  })

  it("stops resolving selected notes when the branch changes during a save", async () => {
    const first: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "First ready note",
      target: "Save",
      path: "/projects",
      status: "ready",
      originalPending: false,
      messages: [],
    }
    const second: ImprovementThread = { ...first, id: 2, body: "Second ready note" }
    let finish: ((success: boolean) => void) | undefined
    const pending = new Promise<boolean>((resolve) => {
      finish = resolve
    })
    const onResolve = vi
      .fn()
      .mockImplementationOnce(() => pending)
      .mockResolvedValue(true)
    const props = {
      threads: [first, second],
      identity: "first branch",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve,
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)

    fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${first.body}` }))
    fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${second.body}` }))
    fireEvent.click(screen.getByRole("button", { name: "Mark as resolved 2" }))
    expect(onResolve).toHaveBeenCalledExactlyOnceWith(first)

    view.rerender(<ImprovementThreads {...props} identity="second branch" />)
    await act(async () => {
      if (!finish) throw new Error("Expected the first selected note to be saving.")
      finish(true)
      await pending
    })

    expect(onResolve).toHaveBeenCalledExactlyOnceWith(first)
  })

  it("stops bulk resolution when the branch changes away and back while a note is saving", async () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "ready",
      originalPending: false,
      messages: [],
    }
    let finish: (value: boolean) => void
    const onResolve = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve
        }),
    )
    const props = {
      threads: [thread, { ...thread, id: 2 }],
      identity: "first",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve,
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: filterButton }))
    fireEvent.click(screen.getByRole("menuitemradio", { name: copy.ready }))
    fireEvent.click(screen.getByRole("button", { name: copy.resolveAll }))
    view.rerender(<ImprovementThreads {...props} identity="second" />)
    view.rerender(<ImprovementThreads {...props} identity="first" />)
    await act(async () => {
      finish(true)
      await Promise.resolve()
    })
    expect(onResolve).toHaveBeenCalledExactlyOnceWith(thread)
  })

  it("blocks bulk resolution during saving and protects an unsaved follow-up", () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Keep the save action visible",
      target: "Save",
      path: "/projects",
      status: "ready",
      originalPending: false,
      messages: [],
    }
    const props = {
      threads: [thread],
      identity: "branch",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} busy />)
    fireEvent.click(screen.getByRole("button", { name: filterButton }))
    fireEvent.click(screen.getByRole("menuitemradio", { name: copy.ready }))
    const resolveAll = screen.getByRole("button", { name: copy.resolveAll })
    expect(resolveAll).toBeDisabled()
    view.rerender(<ImprovementThreads {...props} />)
    expect(resolveAll).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: `Open improvement: ${thread.body}` }))
    const input = screen.getByRole("textbox", { name: copy.comments.replyLabel })
    fireEvent.change(input, { target: { value: "Keep this follow-up" } })
    expect(resolveAll).toBeDisabled()
    fireEvent.click(resolveAll)
    expect(props.onResolve).not.toHaveBeenCalled()
    expect(input).toHaveValue("Keep this follow-up")
  })

  it.each([true, false])(
    "only closes its own selected conversation after successful deletion: %s",
    async (success) => {
      const thread: ImprovementThread = {
        id: 1,
        revision: 1,
        author: "You",
        body: "Original request",
        target: "Save",
        path: "/projects",
        status: "open",
        originalPending: true,
        messages: [],
        point: { x: 120, y: 100 },
      }
      const onDelete = vi
        .fn<(item: ImprovementThread) => Promise<boolean>>()
        .mockResolvedValue(success)
      function Harness() {
        const [threads, setThreads] = useState([thread])
        return (
          <ImprovementThreads
            threads={threads}
            identity="branch"
            open
            onOpen={vi.fn()}
            onClose={vi.fn()}
            onFollowUp={vi.fn().mockResolvedValue(true)}
            onResolve={vi.fn().mockResolvedValue(true)}
            onFix={vi.fn().mockResolvedValue(true)}
            error={success ? "" : "The improvement could not be deleted."}
            onDelete={async (item) => {
              const deleted: boolean = await onDelete(item)
              if (deleted) setThreads([])
              return deleted
            }}
          />
        )
      }
      render(<Harness />)
      fireEvent.click(screen.getByRole("button", { name: "Open improvement: Original request" }))
      fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
      const menuDelete = screen.getByRole("menuitem", { name: copy.delete })
      expect(menuDelete).toHaveAttribute("aria-disabled", "false")
      fireEvent.click(menuDelete)
      const confirmation = screen.getByRole("dialog", { name: copy.deleteTitle })
      expect(confirmation.querySelector("blockquote")).toHaveTextContent(thread.body)
      expect(confirmation).not.toHaveTextContent(
        "This improvement and its follow-ups will be removed",
      )
      await act(async () => {
        fireEvent.click(within(confirmation).getByRole("button", { name: copy.delete }))
        await Promise.resolve()
      })
      expect(onDelete).toHaveBeenCalledExactlyOnceWith(thread)
      if (success) {
        expect(screen.queryByRole("dialog", { name: copy.conversation })).not.toBeInTheDocument()
        expect(screen.queryByRole("dialog", { name: copy.deleteTitle })).not.toBeInTheDocument()
        expect(screen.queryByRole("button", { name: copy.point(1) })).not.toBeInTheDocument()
        expect(screen.getByRole("button", { name: copy.open })).toHaveFocus()
      } else {
        expect(screen.getByRole("dialog", { name: copy.conversation })).toBeInTheDocument()
        expect(screen.getByRole("dialog", { name: copy.deleteTitle })).toBeInTheDocument()
        expect(confirmation).toHaveTextContent("The improvement could not be deleted.")
        for (const alert of screen.getAllByRole("alert")) {
          expect(alert).toBeVisible()
        }
        expect(screen.getByRole("button", { name: copy.point(1) })).toHaveAttribute(
          "aria-expanded",
          "true",
        )
      }
    },
  )

  it("keeps Delete disabled during mutations and prevents opening its menu over an unsaved draft", () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Original request",
      target: "Save",
      path: "/projects",
      status: "open",
      originalPending: true,
      messages: [],
    }
    const props = {
      threads: [thread],
      identity: "branch",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
    view.rerender(<ImprovementThreads {...props} busy />)
    expect(screen.getByRole("menuitem", { name: copy.delete })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    fireEvent.click(screen.getByRole("menuitem", { name: copy.delete }))
    expect(screen.queryByRole("dialog", { name: copy.deleteTitle })).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole("menuitem", { name: copy.delete }), { key: "Escape" })
    view.rerender(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: "Open improvement: Original request" }))
    fireEvent.change(screen.getByRole("textbox", { name: copy.comments.replyLabel }), {
      target: { value: "Unsaved follow-up" },
    })
    expect(screen.getByRole("button", { name: "Improvement actions: 1" })).toBeDisabled()
    expect(screen.getByRole("textbox", { name: copy.comments.replyLabel })).toHaveValue(
      "Unsaved follow-up",
    )
    expect(props.onDelete).not.toHaveBeenCalled()
  })

  it.each([0, 1, 3])(
    "always shows a counter for %i pending requests, excluding history",
    (count) => {
      const thread: ImprovementThread = {
        id: 1,
        revision: 1,
        author: "You",
        body: "Original request",
        target: "Save",
        path: "/projects",
        status: count ? "open" : "ready",
        originalPending: count > 0,
        messages: [
          ...Array.from({ length: Math.max(0, count - 1) }, (_, id) => ({
            id: `pending-${id}`,
            role: "author" as const,
            body: "Follow-up",
            pending: true,
          })),
          { id: "answer", role: "copilot", body: "Earlier answer", pending: false },
          { id: "earlier-request", role: "author", body: "Earlier request", pending: false },
        ],
      }
      const onFix = vi.fn().mockResolvedValue(true)
      render(
        <ImprovementThreads
          threads={[
            thread,
            { ...thread, id: 2, status: "resolved", originalPending: false, messages: [] },
          ]}
          identity="branch"
          open
          onOpen={vi.fn()}
          onClose={vi.fn()}
          onFollowUp={vi.fn().mockResolvedValue(true)}
          onDelete={vi.fn().mockResolvedValue(true)}
          onResolve={vi.fn().mockResolvedValue(true)}
          onFix={onFix}
        />,
      )
      const fix = screen.getByRole("button", { name: copy.simulate(count) })
      expect(fix).toHaveTextContent(String(count))
      if (count) expect(fix).toBeEnabled()
      else expect(fix).toBeDisabled()
      expect(onFix).not.toHaveBeenCalled()
    },
  )

  it.each(["open", "sent", "blocked", "ready", "resolved"] as const)(
    "only renders sidebar resolution for ready work, not %s",
    (status) => {
      const thread: ImprovementThread = {
        id: 1,
        revision: 1,
        author: "You",
        body: "Original request",
        target: "Save",
        path: "/projects",
        status,
        originalPending: status === "open",
        messages: [],
      }
      const onResolve = vi.fn().mockResolvedValue(true)
      render(
        <ImprovementThreads
          threads={[thread]}
          identity="branch"
          open
          onOpen={vi.fn()}
          onClose={vi.fn()}
          onFollowUp={vi.fn().mockResolvedValue(true)}
          onDelete={vi.fn().mockResolvedValue(true)}
          onResolve={onResolve}
          onFix={vi.fn().mockResolvedValue(true)}
        />,
      )
      if (status === "resolved") {
        fireEvent.click(screen.getByRole("button", { name: /^Filter improvement notes:/ }))
        fireEvent.click(screen.getByRole("menuitemradio", { name: copy.resolved }))
      }
      fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
      expect(screen.queryByRole("menuitem", { name: "Add follow-up" })).not.toBeInTheDocument()
      const resolve = screen.queryByRole("menuitem", { name: copy.markResolved })
      if (status !== "ready") {
        expect(resolve).not.toBeInTheDocument()
        expect(screen.getByRole("menuitem", { name: copy.delete })).toBeVisible()
        expect(onResolve).not.toHaveBeenCalled()
        return
      }
      if (!resolve) throw new Error("Expected the ready-work resolution action.")
      expect(resolve).toBeEnabled()
      fireEvent.click(resolve)
      expect(onResolve).toHaveBeenCalledExactlyOnceWith(thread)
    },
  )

  it.each(["identity", "revision", "busy"] as const)(
    "blocks a sidebar resolution after its captured %s changes",
    (change) => {
      const thread: ImprovementThread = {
        id: 1,
        revision: 1,
        author: "You",
        body: "Original request",
        target: "Save",
        path: "/projects",
        status: "ready",
        originalPending: false,
        messages: [],
      }
      const props = {
        threads: [thread],
        identity: "first",
        open: true,
        onOpen: vi.fn(),
        onClose: vi.fn(),
        onFollowUp: vi.fn().mockResolvedValue(true),
        onResolve: vi.fn().mockResolvedValue(false),
        onDelete: vi.fn().mockResolvedValue(true),
        onFix: vi.fn().mockResolvedValue(true),
      }
      const view = render(<ImprovementThreads {...props} />)
      fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
      view.rerender(
        <ImprovementThreads
          {...props}
          identity={change === "identity" ? "second" : props.identity}
          threads={change === "revision" ? [{ ...thread, revision: 2 }] : props.threads}
          busy={change === "busy"}
        />,
      )
      fireEvent.click(screen.getByRole("menuitem", { name: copy.markResolved }))
      expect(props.onResolve).not.toHaveBeenCalled()
    },
  )

  it.each([
    ["blocked", copy.retry],
    ["sent", copy.returnToActive],
  ] as const)("dispatches %s work from an unchanged menu", (status, action) => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Original request",
      target: "Save",
      path: "/projects",
      status,
      retryStatus: status,
      originalPending: false,
      messages: [],
    }
    const onRetry = vi.fn().mockResolvedValue(true)
    const props = {
      threads: [thread],
      identity: "branch",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
      onRetry,
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
    view.rerender(<ImprovementThreads {...props} threads={[{ ...thread }]} />)
    fireEvent.click(screen.getByRole("menuitem", { name: action }))
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(thread)
  })

  it.each([
    ["identity", "blocked", copy.retry],
    ["revision", "sent", copy.returnToActive],
    ["busy", "blocked", copy.retry],
  ] as const)("blocks %s changes after opening a %s work menu", (change, status, action) => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Original request",
      target: "Save",
      path: "/projects",
      status,
      retryStatus: status,
      originalPending: false,
      messages: [],
    }
    const props = {
      threads: [thread],
      identity: "first",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
      onRetry: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
    view.rerender(
      <ImprovementThreads
        {...props}
        identity={change === "identity" ? "second" : props.identity}
        threads={change === "revision" ? [{ ...thread, revision: 2 }] : props.threads}
        busy={change === "busy"}
      />,
    )
    fireEvent.click(screen.getByRole("menuitem", { name: action }))
    expect(props.onRetry).not.toHaveBeenCalled()
  })

  it("keeps the focused composer and newer draft text while an earlier follow-up is saving", async () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Original request",
      target: "Save",
      path: "/projects",
      status: "open",
      originalPending: true,
      messages: [],
    }
    let complete: ((value: boolean) => void) | undefined
    const pending = new Promise<boolean>((resolve) => {
      complete = resolve
    })
    const onFollowUp = vi.fn(() => pending)
    render(
      <ImprovementThreads
        threads={[thread]}
        identity="branch"
        open
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onFollowUp={onFollowUp}
        onDelete={vi.fn().mockResolvedValue(true)}
        onResolve={vi.fn().mockResolvedValue(true)}
        onFix={vi.fn().mockResolvedValue(true)}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Open improvement: Original request" }))
    const input = screen.getByRole("textbox", { name: copy.comments.replyLabel })
    fireEvent.change(input, { target: { value: "First follow-up" } })
    fireEvent.click(screen.getByRole("button", { name: copy.comments.replySubmitLabel }))
    expect(input).toHaveFocus()
    expect(input).toBeEnabled()
    expect(screen.getByRole("button", { name: copy.comments.replySubmitLabel })).toBeDisabled()
    fireEvent.change(input, { target: { value: "A newer unsaved draft" } })
    await act(async () => {
      if (!complete) throw new Error("Expected a pending follow-up.")
      complete(true)
      await pending
    })
    expect(input).toHaveValue("A newer unsaved draft")
    expect(input).toHaveFocus()
    expect(onFollowUp).toHaveBeenCalledExactlyOnceWith(thread, "First follow-up")
  })

  it("blocks an opened deletion confirmation after the branch or author identity changes", () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Original request",
      target: "Save",
      path: "/projects",
      status: "open",
      originalPending: true,
      messages: [],
    }
    const props = {
      threads: [thread],
      identity: "first",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
    fireEvent.click(screen.getByRole("menuitem", { name: copy.delete }))
    view.rerender(<ImprovementThreads {...props} identity="second" />)
    expect(screen.getByRole("alert")).toHaveTextContent(copy.changedIdentity)
    const confirm = screen.getByRole("button", { name: copy.delete })
    expect(confirm).toBeDisabled()
    fireEvent.click(confirm)
    expect(props.onDelete).not.toHaveBeenCalled()
  })

  it("keeps an unavailable thread and its draft dismissible after another panel deletes the note", () => {
    const thread: ImprovementThread = {
      id: 1,
      revision: 1,
      author: "You",
      body: "Original request",
      target: "Save",
      path: "/projects",
      status: "open",
      originalPending: true,
      messages: [],
    }
    const props = {
      threads: [thread],
      identity: "first",
      open: true,
      onOpen: vi.fn(),
      onClose: vi.fn(),
      onFollowUp: vi.fn().mockResolvedValue(true),
      onResolve: vi.fn().mockResolvedValue(true),
      onDelete: vi.fn().mockResolvedValue(true),
      onFix: vi.fn().mockResolvedValue(true),
    }
    const view = render(<ImprovementThreads {...props} />)
    fireEvent.click(screen.getByRole("button", { name: "Open improvement: Original request" }))
    fireEvent.change(screen.getByRole("textbox", { name: copy.comments.replyLabel }), {
      target: { value: "Unsaved follow-up" },
    })
    view.rerender(<ImprovementThreads {...props} threads={[]} />)
    expect(screen.getByRole("alert")).toHaveTextContent(copy.removed)
    expect(screen.getByRole("textbox", { name: copy.comments.replyLabel })).toHaveValue(
      "Unsaved follow-up",
    )
    expect(screen.getByRole("button", { name: copy.back })).toHaveFocus()
    fireEvent.click(screen.getByRole("button", { name: copy.back }))
    fireEvent.click(screen.getByRole("button", { name: copy.comments.discardButtonLabel }))
    expect(screen.queryByRole("dialog", { name: copy.conversation })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: copy.open })).toHaveFocus()
    expect(props.onFollowUp).not.toHaveBeenCalled()
  })
})
