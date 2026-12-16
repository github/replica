import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { copy } from "@features/prototype-canvas-improvement-notes/en"
import { copy as threadCopy } from "@features/prototype-canvas-improvement-threads/en"
import { sharingFixture } from "./sharing-fixture"
import { App } from ".."
import type { Note } from "@features/prototype-canvas-improvement-notes/types"
import { REVIEW_ANCHOR_SCHEMA } from "@utils/review-anchor/schemas"
import { ImprovementNotesPrototype } from "@features/prototype-canvas-improvement-notes"

const nonce = "00000000-0000-4000-8000-000000000003"
const origin = "http://localhost:4321"
const selectImprovement = { type: "replica:canvas:select", nonce, mode: "improvement" }
const anchor = {
  schemaVersion: 1,
  kind: "element",
  route: { pathname: "/settings", search: "?tab=account", hash: "#profile" },
  selector: "#save",
  accessibleName: "Save",
  tagName: "button",
  selectedText: "",
  rect: { x: 20, y: 30, width: 120, height: 40 },
  viewport: { width: 960, height: 560, scrollX: 0, scrollY: 0 },
  elementOffset: { x: 0.5, y: 0.5 },
}

function receive(
  frame: HTMLIFrameElement,
  data: Record<string, unknown>,
  eventOrigin = new URL(frame.src).origin,
) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        source: frame.contentWindow,
        origin: eventOrigin,
        data: { nonce, ...data },
      }),
    )
  })
}

async function pickingPreview() {
  const element = screen.getByTitle("Demo prototype")
  if (!(element instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
  const frame = element
  const picker = await screen.findByRole("button", { name: copy.annotate })
  const post = vi.spyOn(frame.contentWindow!, "postMessage")
  function ready() {
    receive(frame, {
      type: "replica:canvas:ready",
      protocolVersion: 1,
      improvementSelection: true,
      route: anchor.route,
    })
  }
  ready()
  await waitFor(() => expect(picker).toBeEnabled())
  return { frame, picker, post, ready }
}

function savedNotesFixture(captureFails = false) {
  const { fetch } = sharingFixture()
  const original = fetch.getMockImplementation()!
  const saved = {
    identity: "notes",
    revision: 0,
    notes: [] as Note[],
    syncError: null as string | null,
    syncErrorKind: null as "branch-undiscovered" | "local-only" | null | undefined,
    activeBatch: null as string | null,
  }
  fetch.mockImplementation(async (path, options) => {
    if (!path.startsWith("/api/improvement-notes")) return original(path, options)
    if (path.endsWith("/capture"))
      return captureFails
        ? Response.json({ error: "Source capture unavailable." }, { status: 409 })
        : Response.json({ identity: saved.identity, sourceId: "selected-source" })
    if (options?.method === "POST") {
      if (typeof options.body !== "string") throw new Error("Expected a JSON notes request.")
      const input: unknown = JSON.parse(options.body)
      if (path.endsWith("/fix")) {
        if (!input || typeof input !== "object") throw new Error("Expected a fix request.")
        if (
          !("identity" in input) ||
          input.identity !== saved.identity ||
          !("revision" in input) ||
          input.revision !== saved.revision
        )
          return Response.json({ error: "The notes changed." }, { status: 409 })
        const ids = "noteIds" in input && Array.isArray(input.noteIds) ? input.noteIds : null
        const selected = saved.notes.filter(
          (note) =>
            note.status === "open" &&
            (ids === null ||
              ids.some(
                (entry: { id: number; revision: number }) =>
                  entry.id === note.id && entry.revision === note.revision,
              )),
        )
        if (ids !== null && selected.length !== ids.length)
          return Response.json({ error: "This note changed while it was open." }, { status: 409 })
        saved.activeBatch ??= "batch"
        selected.forEach((note) => {
          note.status = "sent"
          if (note.thread.originalStatus === "open") note.thread.originalStatus = "sent"
          for (const message of note.thread.messages)
            if (message.role === "author" && message.status === "open") message.status = "sent"
          note.revision++
        })
      } else if (!path.endsWith("/sync")) {
        if (!input || typeof input !== "object") throw new Error("Expected a notes request.")
        if (
          "operation" in input &&
          ["edit", "follow-up", "delete"].includes(String(input.operation))
        ) {
          const note = saved.notes.find((item) => "id" in input && item.id === input.id)
          if (
            !note ||
            !("expectedNoteRevision" in input) ||
            note.revision !== input.expectedNoteRevision
          )
            return Response.json({ error: "This note changed while it was open." }, { status: 409 })
          if (input.operation === "delete")
            saved.notes = saved.notes.filter((item) => item !== note)
          else if (input.operation === "follow-up") {
            if (!("body" in input) || typeof input.body !== "string")
              throw new Error("Expected the follow-up body.")
            note.thread.messages.push({
              id: crypto.randomUUID(),
              role: "author",
              body: input.body,
              status: "open",
            })
            note.status = "open"
            note.revision++
          } else
            return Response.json({ error: "Improvement requests are read-only." }, { status: 409 })
          saved.revision++
          return Response.json(saved)
        }
        if (!("anchor" in input) || !("body" in input) || typeof input.body !== "string")
          throw new Error("Expected a note and its anchor.")
        const selected = REVIEW_ANCHOR_SCHEMA.parse(input.anchor)
        saved.notes.push({
          anchor: selected,
          body: input.body,
          thread: { originalStatus: "open", messages: [] },
          id: saved.notes.length + 1,
          localId: crypto.randomUUID(),
          kind: "improvement_note",
          author: "local",
          status: "open",
          sync: "local",
          revision: 1,
          route: selected.route.pathname + selected.route.search + selected.route.hash,
          target: selected.kind === "element" ? selected.accessibleName : "Selected region",
          selector: selected.kind === "element" ? selected.selector : null,
          rect: selected.rect,
        })
      }
      saved.revision++
    }
    return Response.json(saved)
  })
  return { fetch, saved }
}

describe("App()", () => {
  it.each(["delete-selected", "retry-selected"] as const)(
    "sends one revision-checked %s request through the saved-notes adapter",
    async (operation) => {
      const { fetch, saved } = savedNotesFixture()
      for (const body of [
        "First selected request",
        "Second selected request",
        "Unselected request",
      ])
        await fetch("/api/improvement-notes", {
          method: "POST",
          body: JSON.stringify({ anchor, body }),
        })
      for (const note of saved.notes) {
        note.status = "sent"
        note.thread.originalStatus = "sent"
        note.revision++
      }
      saved.revision++
      const selected = saved.notes.slice(0, 2).map(({ id, revision }) => ({ id, revision }))
      const sibling = structuredClone(saved.notes[2])
      if (!sibling) throw new Error("Expected an unselected sibling note.")
      let collectionRevision: number | undefined
      const original = fetch.getMockImplementation()!
      fetch.mockImplementation(async (path, options) => {
        if (path === "/api/improvement-notes" && options?.method === "POST") {
          if (typeof options.body !== "string") throw new Error("Expected a notes request.")
          const input = JSON.parse(options.body) as {
            operation: string
            noteIds?: { id: number; revision: number }[]
          }
          if (input.operation === operation) {
            collectionRevision = saved.revision
            if (
              !input.noteIds ||
              input.noteIds.some(
                ({ id, revision }) =>
                  !saved.notes.some((note) => note.id === id && note.revision === revision),
              )
            )
              return Response.json({ error: "The notes changed." }, { status: 409 })
            const ids = input.noteIds.map(({ id }) => id)
            if (operation === "delete-selected")
              saved.notes = saved.notes.filter((note) => !ids.includes(note.id))
            else
              for (const note of saved.notes.filter((note) => ids.includes(note.id))) {
                note.status = "open"
                note.thread.originalStatus = "open"
                note.revision++
              }
            saved.revision++
            return Response.json(saved)
          }
        }
        return original(path, options)
      })
      const toolbarTarget = document.createElement("div")
      document.body.append(toolbarTarget)
      const view = render(
        <ImprovementNotesPrototype
          canvas={{
            token: "local",
            frameRef: { current: null },
            toolbarTarget,
            prototypeUrl: origin,
            hubOpen: false,
            onOpenNotes: vi.fn(),
            onNavigate: vi.fn(),
          }}
        />,
      )
      try {
        fireEvent.click(await screen.findByRole("button", { name: copy.openNotes(3) }))
        for (const body of ["First selected request", "Second selected request"])
          fireEvent.click(screen.getByRole("checkbox", { name: `Select note: ${body}` }))
        fireEvent.click(screen.getByRole("button", { name: "Actions for selected notes" }))
        fireEvent.click(
          screen.getByRole("menuitem", {
            name: operation === "delete-selected" ? threadCopy.delete : threadCopy.returnToActive,
          }),
        )
        if (operation === "delete-selected")
          fireEvent.click(
            within(screen.getByRole("dialog", { name: "Delete selected notes?" })).getByRole(
              "button",
              { name: threadCopy.delete },
            ),
          )
        await waitFor(() =>
          expect(
            screen.queryByRole("region", { name: threadCopy.selection }),
          ).not.toBeInTheDocument(),
        )
        const writes = fetch.mock.calls.filter(([path, options]) => {
          if (path !== "/api/improvement-notes" || options?.method !== "POST") return false
          if (typeof options.body !== "string") return false
          return (JSON.parse(options.body) as { operation?: string }).operation === operation
        })
        expect(writes).toHaveLength(1)
        const body = writes[0]?.[1]?.body
        if (typeof body !== "string") throw new Error("Expected a selected notes request.")
        expect(JSON.parse(body)).toEqual({
          identity: saved.identity,
          revision: collectionRevision,
          operation,
          noteIds: selected,
        })
        expect(saved.notes.find((note) => note.id === sibling.id)).toEqual(sibling)
      } finally {
        view.unmount()
        toolbarTarget.remove()
      }
    },
  )

  it("only dismisses saved conversations through the current authenticated preview connection and protects drafts", async () => {
    const { saved } = savedNotesFixture()
    saved.notes.push({
      id: 1,
      localId: "original",
      kind: "improvement_note",
      author: "local",
      body: "Make the save action clearer.",
      route: "/settings?tab=account#profile",
      target: "Save",
      selector: "#save",
      rect: anchor.rect,
      thread: { originalStatus: "open", messages: [] },
      anchor: REVIEW_ANCHOR_SCHEMA.parse(anchor),
      status: "open",
      sync: "local",
      revision: 1,
    })
    const view = await act(async () => {
      const view = render(
        <App
          config={{
            name: "Demo",
            prototypeUrl: `${origin}/settings?tab=account#profile`,
            previewUrl: "http://127.0.0.1:6789/settings?tab=account#profile",
            token: "local",
            pickAndPolish: true,
          }}
        />,
      )
      await vi.dynamicImportSettled()
      return view
    })
    fireEvent.click(await screen.findByRole("button", { name: copy.openNotes(1) }))
    const card = await screen.findByRole("button", {
      name: "Open improvement: Make the save action clearer.",
    })
    const frame = screen.getByTitle("Demo prototype")
    if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
    const post = vi.spyOn(frame.contentWindow!, "postMessage")
    function selectionNonce() {
      for (const [data] of [...post.mock.calls].reverse()) {
        const message: unknown = data
        if (
          message &&
          typeof message === "object" &&
          "type" in message &&
          message.type === "replica:canvas:resolve" &&
          "anchors" in message &&
          Array.isArray(message.anchors) &&
          message.anchors.length === 1 &&
          "nonce" in message &&
          typeof message.nonce === "string"
        )
          return message.nonce
      }
      throw new Error("Expected a nonce for the saved improvement anchor.")
    }
    fireEvent.load(frame)
    const staleNonce = selectionNonce()
    fireEvent.load(frame)
    const currentNonce = selectionNonce()
    expect(currentNonce).not.toBe(staleNonce)
    receive(frame, {
      type: "replica:canvas:ready",
      nonce: currentNonce,
      protocolVersion: 1,
      improvementSelection: true,
      route: anchor.route,
    })
    await waitFor(() => expect(screen.getByRole("button", { name: copy.annotate })).toBeEnabled())
    receive(frame, {
      type: "replica:canvas:resolved",
      nonce: currentNonce,
      results: [{ id: 1, x: 80, y: 50 }],
    })
    fireEvent.click(card)
    const dismiss = { type: "replica:canvas:conversation-dismiss-requested", nonce: currentNonce }
    receive(frame, dismiss, origin)
    expect(screen.getByRole("dialog", { name: threadCopy.conversation })).toBeVisible()
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          origin: new URL(frame.src).origin,
          data: dismiss,
        }),
      )
    })
    expect(screen.getByRole("dialog", { name: threadCopy.conversation })).toBeVisible()
    receive(frame, { ...dismiss, nonce: staleNonce })
    expect(screen.getByRole("dialog", { name: threadCopy.conversation })).toBeVisible()
    receive(frame, dismiss)
    expect(screen.queryByRole("dialog", { name: threadCopy.conversation })).not.toBeInTheDocument()
    expect(card).toHaveFocus()

    fireEvent.click(card)
    fireEvent.change(screen.getByRole("textbox", { name: threadCopy.comments.replyLabel }), {
      target: { value: "Keep this unsent follow-up" },
    })
    receive(frame, dismiss)
    expect(screen.getByText(threadCopy.comments.threadDiscardPromptLabel)).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: threadCopy.comments.keepLabel }))
    expect(screen.getByRole("textbox", { name: threadCopy.comments.replyLabel })).toHaveValue(
      "Keep this unsent follow-up",
    )
    receive(frame, dismiss)
    fireEvent.click(screen.getByRole("button", { name: threadCopy.comments.discardButtonLabel }))
    expect(screen.queryByRole("dialog", { name: threadCopy.conversation })).not.toBeInTheDocument()
    expect(card).toHaveFocus()
    view.unmount()
  })

  it.each([copy.save, "Fix now"])(
    "keeps a failed %s visible with the draft intact",
    async (action) => {
      vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
      const { fetch, saved } = savedNotesFixture()
      const original = fetch.getMockImplementation()!
      fetch.mockImplementation((path, options) =>
        path === "/api/improvement-notes" && options?.method === "POST"
          ? Promise.resolve(Response.json({ error: "Notes could not be saved." }, { status: 503 }))
          : original(path, options),
      )
      render(
        <App
          config={{
            name: "Demo",
            prototypeUrl: `${origin}/settings?tab=account#profile`,
            token: "local",
            pickAndPolish: true,
          }}
        />,
      )
      const frame = screen.getByTitle("Demo prototype")
      if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
      const annotate = await screen.findByRole("button", { name: copy.annotate })
      receive(frame, {
        type: "replica:canvas:ready",
        protocolVersion: 1,
        improvementSelection: true,
        route: anchor.route,
      })
      await waitFor(() => expect(annotate).toBeEnabled())
      fireEvent.click(annotate)
      await waitFor(() => expect(annotate).toHaveAttribute("aria-pressed", "true"))
      receive(frame, { type: "replica:canvas:selected", anchor })
      const composer = within(screen.getByRole("dialog", { name: copy.add }))
      fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
        target: { value: "Keep the save action visible." },
      })
      fireEvent.click(composer.getByRole("button", { name: action }))
      const alert = await composer.findByRole("alert")
      expect(alert).toBeVisible()
      expect(alert).toHaveTextContent("Notes could not be saved.")
      expect(composer.getByRole("textbox", { name: copy.label })).toHaveValue(
        "Keep the save action visible.",
      )
      expect(saved.notes).toHaveLength(0)
    },
  )

  it.each([copy.save, "Fix now"])(
    "protects the submitted draft while %s is saving",
    async (action) => {
      vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
      const { fetch, saved } = savedNotesFixture()
      let releaseSave: (() => void) | undefined
      const pendingSave = new Promise<void>((resolve) => {
        releaseSave = resolve
      })
      const original = fetch.getMockImplementation()!
      fetch.mockImplementation(async (path, options) => {
        if (path === "/api/improvement-notes" && options?.method === "POST") await pendingSave
        return original(path, options)
      })
      render(
        <App
          config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }}
        />,
      )
      const frame = screen.getByTitle("Demo prototype")
      if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
      const picker = await screen.findByRole("button", { name: copy.annotate })
      receive(frame, {
        type: "replica:canvas:ready",
        protocolVersion: 1,
        improvementSelection: true,
        route: anchor.route,
      })
      await waitFor(() => expect(picker).toBeEnabled())
      fireEvent.click(picker)
      await waitFor(() => expect(picker).toHaveAttribute("aria-pressed", "true"))
      receive(frame, { type: "replica:canvas:selected", anchor })
      const composer = within(await screen.findByRole("dialog", { name: copy.add }))
      const textbox = composer.getByRole("textbox", { name: copy.label })
      fireEvent.change(textbox, { target: { value: "Submitted draft" } })
      fireEvent.click(composer.getByRole("button", { name: action }))
      await waitFor(() =>
        expect(
          fetch.mock.calls.filter(
            ([path, options]) => path === "/api/improvement-notes" && options?.method === "POST",
          ),
        ).toHaveLength(1),
      )
      const locked =
        textbox.hasAttribute("disabled") ||
        textbox.hasAttribute("readonly") ||
        textbox.getAttribute("aria-disabled") === "true"
      if (!locked) fireEvent.change(textbox, { target: { value: "Edited while saving" } })
      await act(async () => {
        releaseSave?.()
        await pendingSave
      })
      await waitFor(() => {
        expect(saved.notes).toHaveLength(1)
        if (action === "Fix now")
          expect(fetch.mock.calls.filter(([path]) => path.endsWith("/fix"))).toHaveLength(1)
      })
      expect(saved.notes[0]?.body).toBe("Submitted draft")
      if (!locked) {
        await waitFor(() =>
          expect(screen.getByRole("textbox", { name: copy.label })).toHaveValue(
            "Edited while saving",
          ),
        )
        expect(screen.getByRole("button", { name: copy.save })).toBeEnabled()
      }
    },
  )

  it("keeps saved pins and their protected conversation available in selection mode without a sidebar", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { saved, fetch } = savedNotesFixture()
    saved.notes.push({
      id: 1,
      localId: "original",
      kind: "improvement_note",
      author: "local",
      body: "Make the save action clearer.",
      route: "/settings?tab=account#profile",
      target: "Save",
      selector: "#save",
      rect: anchor.rect,
      thread: { originalStatus: "open", messages: [] },
      anchor: REVIEW_ANCHOR_SCHEMA.parse(anchor),
      status: "open",
      sync: "local",
      revision: 1,
    })
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: `${origin}/settings?tab=account#profile`,
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    const frame = screen.getByTitle("Demo prototype")
    if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
    const picker = await screen.findByRole("button", { name: copy.annotate })
    fireEvent.click(await screen.findByRole("button", { name: copy.openNotes(1) }))
    await screen.findByRole("button", {
      name: "Open improvement: Make the save action clearer.",
    })
    receive(frame, {
      type: "replica:canvas:ready",
      protocolVersion: 1,
      improvementSelection: true,
      route: anchor.route,
    })
    await waitFor(() => expect(picker).toBeEnabled())
    receive(frame, {
      type: "replica:canvas:resolved",
      results: [{ id: 1, x: 80, y: 50 }],
    })
    expect(screen.getByRole("button", { name: threadCopy.point(1) })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: threadCopy.close }))
    expect(screen.queryByRole("button", { name: threadCopy.point(1) })).not.toBeInTheDocument()
    fireEvent.click(picker)
    await waitFor(() => expect(picker).toHaveAttribute("aria-pressed", "true"))
    expect(screen.queryByRole("complementary", { name: copy.notes })).not.toBeInTheDocument()
    const marker = screen.getByRole("button", { name: threadCopy.point(1) })
    expect(marker).toBeVisible()
    fireEvent.click(marker)
    const dialog = screen.getByRole("dialog", { name: threadCopy.conversation })
    expect(dialog).toBeVisible()
    expect(screen.queryByRole("complementary", { name: copy.notes })).not.toBeInTheDocument()
    const input = within(dialog).getByRole("textbox", { name: threadCopy.comments.replyLabel })
    fireEvent.change(input, { target: { value: "Keep this unsent follow-up" } })
    fireEvent.keyDown(input, { key: "Escape" })
    expect(screen.getByText(threadCopy.comments.threadDiscardPromptLabel)).toBeVisible()
    expect(picker).toHaveAttribute("aria-pressed", "true")
    fireEvent.keyDown(dialog, { key: "Escape" })
    const retainedInput = within(dialog).getByRole("textbox", {
      name: threadCopy.comments.replyLabel,
    })
    expect(retainedInput).toHaveValue("Keep this unsent follow-up")
    fireEvent.change(retainedInput, { target: { value: "" } })
    fireEvent.click(within(dialog).getByRole("button", { name: threadCopy.back }))
    expect(marker).toHaveFocus()
    fireEvent.click(picker)
    expect(screen.queryByRole("button", { name: threadCopy.point(1) })).not.toBeInTheDocument()
    fireEvent.click(picker)
    await waitFor(() => expect(picker).toHaveAttribute("aria-pressed", "true"))
    expect(screen.getByRole("button", { name: threadCopy.point(1) })).toBeVisible()
    receive(frame, { type: "replica:canvas:resolved", results: [] })
    expect(screen.queryByRole("button", { name: threadCopy.point(1) })).not.toBeInTheDocument()
    expect(
      fetch.mock.calls.some(
        ([path, options]) => path === "/api/improvement-notes" && options?.method === "POST",
      ),
    ).toBe(false)
    view.unmount()
  })

  it.each([
    {
      syncError: "Notes are saved locally until Hub discovers this branch.",
      kind: undefined,
      visible: true,
    },
    {
      syncError: "Notes are saved locally until Hub discovers this branch.",
      kind: "branch-undiscovered" as const,
      visible: false,
    },
    {
      syncError: "Waiting for repository discovery.",
      kind: "branch-undiscovered" as const,
      visible: false,
    },
    {
      syncError: "Notes are saved locally because the source has unpublished changes.",
      kind: "local-only" as const,
      visible: false,
    },
    {
      syncError: "Hub sync failed: Connection refused. Your notes remain saved locally.",
      kind: null,
      visible: true,
    },
  ])(
    "uses the error kind rather than copy to suppress a sync notice: $kind $syncError",
    async ({ syncError, kind, visible }) => {
      vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
      const { saved } = savedNotesFixture()
      saved.syncError = syncError
      saved.syncErrorKind = kind
      const view = render(
        <App
          config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }}
        />,
      )
      await waitFor(() => expect(saved.revision).toBeGreaterThan(0))
      const { picker, post, ready } = await pickingPreview()
      fireEvent.click(picker)
      ready()
      await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
      if (visible) expect(await screen.findByRole("alert")).toHaveTextContent(syncError)
      else expect(screen.queryByRole("alert")).not.toBeInTheDocument()
      expect(saved.syncError).toBe(syncError)
      view.unmount()
    },
  )

  it.each([
    {
      route: "/settings?tab=account#profile",
      destination: `${origin}/settings?tab=account#profile`,
    },
    {
      route: `${origin}/settings?tab=account#profile`,
      destination: `${origin}/settings?tab=account#profile`,
    },
    {
      route: "https://untrusted.example/settings",
      destination: null,
      refreshError: "Could not sync saved notes.",
    },
    { route: "//untrusted.example/settings", destination: null },
    { route: "http://user:password@localhost:4321/settings", destination: null },
    { route: "http://[invalid", destination: null },
  ])(
    "only navigates to a safe same-origin saved note route: $route",
    async ({ route, destination, refreshError }) => {
      const { saved } = savedNotesFixture()
      if (refreshError) saved.syncError = refreshError
      saved.notes.push({
        id: 1,
        localId: "original",
        kind: "improvement_note",
        author: "local",
        body: "Make the save action clearer.",
        route,
        target: "Save",
        selector: "#save",
        rect: anchor.rect,
        thread: { originalStatus: "open", messages: [] },
        anchor: REVIEW_ANCHOR_SCHEMA.parse(anchor),
        status: "open",
        sync: "local",
        revision: 1,
      })
      if (!destination) {
        saved.notes.push({
          ...saved.notes[0]!,
          id: 2,
          localId: "valid",
          body: "Check the account page.",
          route: "/account",
        })
      }
      const onNavigate = vi.fn()
      const toolbar = document.body.appendChild(document.createElement("div"))
      const view = render(
        <ImprovementNotesPrototype
          canvas={{
            token: "local",
            frameRef: { current: null },
            toolbarTarget: toolbar,
            prototypeUrl: `${origin}/projects`,
            hubOpen: false,
            onOpenNotes: vi.fn(),
            onNavigate,
          }}
        />,
      )

      fireEvent.click(
        await screen.findByRole("button", { name: copy.openNotes(saved.notes.length) }),
      )
      if (refreshError) expect(await screen.findByText(refreshError)).toBeVisible()
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Open improvement: Make the save action clearer.",
        }),
      )

      if (destination) {
        expect(onNavigate).toHaveBeenCalledExactlyOnceWith(destination)
        expect(screen.queryByText(copy.previewUnavailable)).not.toBeInTheDocument()
      } else {
        expect(onNavigate).not.toHaveBeenCalled()
        if (refreshError) expect(screen.getAllByText(refreshError).length).toBeGreaterThan(0)
        const error = screen
          .getAllByRole("alert")
          .find((element) => /route|address/i.test(element.textContent ?? ""))
        expect(error).toBeDefined()
        expect(error).toBeVisible()
        expect(error?.closest(".visually-hidden")).toBeNull()
        fireEvent.click(
          screen.getByRole("button", { name: "Open improvement: Check the account page." }),
        )
        expect(onNavigate).toHaveBeenCalledExactlyOnceWith(`${origin}/account`)
        expect(
          screen
            .queryAllByRole("alert")
            .some((element) => /route|address/i.test(element.textContent ?? "")),
        ).toBe(false)
      }
      view.unmount()
      toolbar.remove()
    },
  )

  it("clears an unavailable saved route when its conversation closes or the branch changes", async () => {
    vi.useFakeTimers()
    const { saved } = savedNotesFixture()
    saved.notes.push({
      id: 1,
      localId: "original",
      kind: "improvement_note",
      author: "local",
      body: "Make the save action clearer.",
      route: "https://untrusted.example/settings",
      target: "Save",
      selector: "#save",
      rect: anchor.rect,
      thread: { originalStatus: "open", messages: [] },
      anchor: REVIEW_ANCHOR_SCHEMA.parse(anchor),
      status: "open",
      sync: "local",
      revision: 1,
    })
    function routeAlert() {
      return screen
        .queryAllByRole("alert")
        .some((element) => /route|address/i.test(element.textContent ?? ""))
    }
    function open() {
      fireEvent.click(
        screen.getByRole("button", { name: "Open improvement: Make the save action clearer." }),
      )
    }
    const toolbar = document.body.appendChild(document.createElement("div"))
    const view = render(
      <ImprovementNotesPrototype
        canvas={{
          token: "local",
          frameRef: { current: null },
          toolbarTarget: toolbar,
          prototypeUrl: `${origin}/projects`,
          hubOpen: false,
          onOpenNotes: vi.fn(),
          onNavigate: vi.fn(),
        }}
      />,
    )
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      fireEvent.click(screen.getByRole("button", { name: copy.openNotes(1) }))
      open()
      expect(routeAlert()).toBe(true)
      fireEvent.click(screen.getByRole("button", { name: threadCopy.back }))
      expect(routeAlert()).toBe(false)

      open()
      expect(routeAlert()).toBe(true)
      saved.identity = "other-branch"
      saved.revision++
      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(routeAlert()).toBe(false)
    } finally {
      view.unmount()
      toolbar.remove()
      vi.useRealTimers()
    }
  })

  it("mounts sample threads instead of accessing real improvement notes only with explicit opt-in", async () => {
    const { fetch } = savedNotesFixture()
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: origin,
          token: "local",
          pickAndPolish: true,
          improvementThreadsSample: true,
        }}
      />,
    )
    await screen.findByRole("button", { name: "Open improvements" }, { timeout: 5000 })
    expect(screen.getAllByRole("button", { name: /^Open improvement:/ })).toHaveLength(3)
    expect(screen.queryByText(/visual experiment/i)).not.toBeInTheDocument()
    expect(fetch.mock.calls.some(([path]) => path.startsWith("/api/improvement-notes"))).toBe(false)
    view.unmount()
  })

  it("keeps controls hidden for a bootstrap without Pick & polish", async () => {
    sharingFixture()
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: `${origin}/projects`, token: "local" }} />,
    )
    await waitFor(() => expect(screen.getByTitle("Demo prototype")).toBeInTheDocument())
    expect(view.container.querySelector("#canvas-improvement-controls")).toBeNull()
    expect(screen.queryByRole("group", { name: copy.title })).not.toBeInTheDocument()
    view.unmount()
  })

  it.each([undefined, "http://127.0.0.1:6789/projects"])(
    "saves real local notes and dispatches only through Fix all with preview %s",
    async (previewUrl) => {
      vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
      const previewOrigin = new URL(previewUrl ?? origin).origin
      const { fetch, saved } = savedNotesFixture()
      const view = render(
        <App
          config={{
            name: "Demo",
            prototypeUrl: `${origin}/projects`,
            previewUrl,
            token: "local",
            pickAndPolish: true,
          }}
        />,
      )
      const frame = screen.getByTitle("Demo prototype")
      if (!(frame instanceof HTMLIFrameElement))
        throw new Error("Expected the live prototype iframe.")
      const controls = within(await screen.findByRole("group", { name: copy.title }))
      const annotate = controls.getByRole("button", { name: copy.annotate })
      expect(annotate).toBeDisabled()
      fireEvent.click(controls.getByRole("button", { name: copy.openNotes(0) }))
      expect(screen.getByRole("complementary", { name: copy.notes })).toBeVisible()
      expect(screen.getByRole("button", { name: threadCopy.simulate(0) })).toBeDisabled()
      expect(view.container.querySelector(".canvas-review-controls")).toBeNull()
      const initialWrites = fetch.mock.calls.filter(([, options]) => options?.method === "POST")

      const ready = {
        type: "replica:canvas:ready",
        protocolVersion: 1,
        improvementSelection: true,
        route: { pathname: "/projects", search: "", hash: "" },
      }
      if (previewUrl) {
        receive(frame, ready, origin)
        expect(annotate).toBeDisabled()
      }
      receive(frame, ready)
      await waitFor(() => expect(annotate).toBeEnabled())
      const post = vi.spyOn(frame.contentWindow!, "postMessage")
      fireEvent.click(annotate)
      await waitFor(() =>
        expect(post).toHaveBeenCalledWith(
          { type: "replica:canvas:select", nonce, mode: "improvement" },
          previewOrigin,
        ),
      )
      expect(annotate).toHaveAttribute("aria-pressed", "true")
      expect(screen.queryByRole("complementary", { name: copy.notes })).not.toBeInTheDocument()

      receive(frame, { type: "replica:canvas:selected", anchor }, "https://unrelated.example")
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument()
      receive(frame, { type: "replica:canvas:selected", anchor, capturePending: true })
      const dialog = screen.getByRole("dialog", { name: copy.add })
      const composer = within(dialog)
      expect(composer.queryByRole("img")).not.toBeInTheDocument()
      expect(composer.queryByRole("status")).not.toBeInTheDocument()
      expect(composer.queryByText("/settings?tab=account#profile")).not.toBeInTheDocument()
      expect(dialog.querySelector("code")).toBeNull()
      expect(composer.queryByRole("button", { name: copy.cancel })).not.toBeInTheDocument()
      expect(composer.getByRole("button", { name: "Fix now" })).toBeDisabled()
      expect(composer.getByRole("button", { name: copy.closeComposer })).toBeEnabled()
      expect(composer.getByRole("textbox", { name: copy.label })).toHaveFocus()
      fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
        target: { value: "Clarify this action." },
      })
      expect(composer.getByRole("button", { name: copy.save })).toBeEnabled()
      receive(
        frame,
        { type: "replica:canvas:captured", anchor, captureError: true },
        "https://unrelated.example",
      )
      expect(composer.getByRole("button", { name: copy.save })).toBeEnabled()
      receive(frame, {
        type: "replica:canvas:captured",
        anchor,
        capture: "data:image/png;base64,aGVsbG8=",
      })
      expect(composer.queryByRole("img")).not.toBeInTheDocument()
      expect(composer.getByRole("textbox", { name: copy.label })).toHaveValue(
        "Clarify this action.",
      )
      receive(frame, {
        type: "replica:canvas:selected",
        anchor: { ...anchor, accessibleName: "Late selection" },
      })
      expect(composer.getByRole("textbox", { name: copy.label })).toHaveValue(
        "Clarify this action.",
      )
      fireEvent.click(composer.getByRole("button", { name: copy.save }))
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
      )
      expect(annotate).toHaveAttribute("aria-pressed", "true")
      expect(screen.queryByRole("complementary", { name: copy.notes })).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Fix 1" })).toBeVisible()
      expect(fetch.mock.calls.filter(([path]) => path.endsWith("/fix"))).toHaveLength(0)
      fireEvent.click(screen.getByRole("button", { name: copy.openNotes(1) }))
      expect(screen.getByRole("complementary", { name: copy.notes })).toBeVisible()

      fireEvent.click(
        screen.getByRole("button", {
          name: "Open improvement: Clarify this action.",
        }),
      )
      expect(screen.getByTitle("Demo prototype")).toHaveAttribute(
        "src",
        `${previewOrigin}/settings?tab=account#profile`,
      )
      expect(screen.getByDisplayValue(`${origin}/settings?tab=account#profile`)).toBeInTheDocument()
      receive(frame, { ...ready, route: anchor.route })
      receive(frame, {
        type: "replica:canvas:resolved",
        results: [{ id: 1, x: 80, y: 50 }],
      })
      expect(screen.getByRole("button", { name: "Open improvement 1" })).toBeVisible()
      expect(screen.getAllByText("Clarify this action.")).toHaveLength(2)
      fireEvent.click(screen.getByRole("button", { name: threadCopy.back }))
      expect(
        controls.queryByRole("button", { name: threadCopy.simulate(1) }),
      ).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: threadCopy.simulate(1) }))
      await waitFor(() =>
        expect(screen.getByRole("button", { name: threadCopy.simulate(0) })).toBeDisabled(),
      )
      const writes = fetch.mock.calls
        .filter(([, options]) => options?.method === "POST")
        .slice(initialWrites.length)
      expect(writes.map(([path]) => path)).toEqual([
        "/api/improvement-notes/capture",
        "/api/improvement-notes",
        "/api/improvement-notes/capture",
        "/api/improvement-notes/fix",
      ])
      const savedBody = writes.find(([path]) => path === "/api/improvement-notes")?.[1]?.body
      if (typeof savedBody !== "string") throw new Error("Expected a serialized improvement.")
      expect(JSON.parse(savedBody)).toMatchObject({ sourceId: "selected-source", anchor })
      expect(saved.notes[0]).toMatchObject({ anchor, body: "Clarify this action." })
      expect(saved.notes[0]).not.toHaveProperty("capture")
      view.unmount()
    },
  )

  it("opens the note composer beside its target and lets users move it out of the way", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    savedNotesFixture()
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(960)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(560)
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320)
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })

    const dialog = screen.getByRole("dialog", { name: copy.add })
    // The pick's center is (80, 50); the card sits just below and to its right.
    expect(dialog).not.toBeInstanceOf(HTMLDialogElement)
    expect(dialog).toHaveStyle({ left: "92px", top: "62px" })

    const move = within(dialog).getByRole("button", { name: copy.moveComposer })
    fireEvent.keyDown(move, { key: "ArrowRight", shiftKey: true })
    expect(dialog).toHaveStyle({ left: "132px", top: "62px" })
    vi.stubGlobal(
      "PointerEvent",
      class extends MouseEvent {
        pointerId = 1
        isPrimary = true
      },
    )
    let captured = false
    Object.assign(move, {
      setPointerCapture: () => (captured = true),
      releasePointerCapture: () => (captured = false),
      hasPointerCapture: () => captured,
    })
    fireEvent.pointerDown(move, { clientX: 0, clientY: 0 })
    fireEvent.pointerMove(move, { clientX: 2000, clientY: 2000 })
    // The 320 by 200 card stays 8px inside the 960 by 560 preview.
    expect(dialog).toHaveStyle({ left: "632px", top: "352px" })
    fireEvent.keyDown(move, { key: "Escape" })
    expect(dialog).toHaveStyle({ left: "132px", top: "62px" })
    expect(screen.getByRole("dialog", { name: copy.add })).toBe(dialog)
    fireEvent.pointerDown(move, { clientX: 0, clientY: 0 })
    fireEvent.pointerMove(move, { clientX: -1000, clientY: 100 })
    fireEvent.pointerUp(move)
    expect(dialog).toHaveStyle({ left: "8px", top: "162px" })
    expect(captured).toBe(false)
    fireEvent.click(picker)
    expect(screen.getByRole("dialog", { name: copy.add })).toBe(dialog)
    const textbox = within(dialog).getByRole("textbox", { name: copy.label })
    act(() => textbox.focus())

    fireEvent.keyDown(textbox, { key: "Escape" })
    expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument()
    expect(picker).toHaveFocus()

    fireEvent.click(picker)
    ready()
    receive(frame, { type: "replica:canvas:selected", anchor })
    fireEvent.change(screen.getByRole("textbox", { name: copy.label }), {
      target: { value: "Keep this draft" },
    })
    const outside = document.querySelector(".note-composer-backdrop")
    if (!(outside instanceof HTMLButtonElement)) throw new Error("Expected the outside layer.")
    fireEvent.click(outside)
    const discard = within(screen.getByRole("dialog", { name: copy.discardTitle }))
    fireEvent.click(discard.getByRole("button", { name: copy.keep }))
    expect(screen.getByRole("textbox", { name: copy.label })).toHaveValue("Keep this draft")
  })

  it.each(["pill", "address"])("handles focus when the Fix pill disappears: %s", async (focus) => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    await fetch("/api/improvement-notes", {
      method: "POST",
      body: JSON.stringify({ anchor, body: "Original request" }),
    })
    saved.notes[0]!.thread.messages.push(
      { id: "follow-up-1", role: "author", body: "First follow-up", status: "open" },
      { id: "follow-up-2", role: "author", body: "Second follow-up", status: "open" },
      { id: "history", role: "author", body: "Already handled", status: "ready" },
      { id: "answer", role: "copilot", body: "Earlier result", status: "ready", requestIds: [] },
    )
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { picker, ready } = await pickingPreview()
    expect(screen.queryByRole("button", { name: /^Fix \d+$/ })).not.toBeInTheDocument()
    fireEvent.click(picker)
    ready()
    expect(await screen.findByRole("button", { name: "Fix 3" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: copy.openNotes(1) }))
    expect(screen.getByRole("button", { name: threadCopy.simulate(3) })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: threadCopy.close }))
    const pill = screen.getByRole("button", { name: "Fix 3" })
    const address = screen.getByRole("textbox", { name: "Prototype address" })
    act(() => pill.focus())
    fireEvent.click(pill)
    if (focus === "address") act(() => address.focus())
    await waitFor(() => expect(saved.activeBatch).toBe("batch"))
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Fix \d+$/ })).not.toBeInTheDocument(),
    )
    expect(picker).toHaveAttribute("aria-pressed", "true")
    expect(focus === "address" ? address : picker).toHaveFocus()
    const body = fetch.mock.calls.find(([path]) => path.endsWith("/fix"))?.[1]?.body
    if (typeof body !== "string") throw new Error("Expected a serialized Fix all request.")
    expect(JSON.parse(body)).toMatchObject({
      scope: "all",
      noteIds: [{ id: 1, revision: 1 }],
    })
  })

  it("keeps fix controls enabled in flight and queues later fixes in click order", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    await fetch("/api/improvement-notes", {
      method: "POST",
      body: JSON.stringify({ anchor, body: "Existing request" }),
    })
    let releaseFix: (() => void) | undefined
    const pendingFix = new Promise<void>((resolve) => {
      releaseFix = resolve
    })
    const original = fetch.getMockImplementation()!
    fetch.mockImplementation(async (path, options) => {
      if (path.endsWith("/fix")) await pendingFix
      return original(path, options)
    })
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const frame = screen.getByTitle("Demo prototype")
    if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
    const picker = await screen.findByRole("button", { name: copy.annotate })
    receive(frame, {
      type: "replica:canvas:ready",
      protocolVersion: 1,
      improvementSelection: true,
      route: anchor.route,
    })
    await waitFor(() => expect(picker).toBeEnabled())
    fireEvent.click(picker)
    const pill = await screen.findByRole("button", { name: "Fix 1" })
    fireEvent.click(pill)
    function mutations(): [string, Record<string, unknown>][] {
      return fetch.mock.calls
        .filter(
          ([path, options]) =>
            options?.method === "POST" &&
            (path === "/api/improvement-notes" || path.endsWith("/fix")),
        )
        .map(([path, options]) => {
          if (typeof options?.body !== "string") throw new Error("Expected a serialized mutation.")
          return [path, JSON.parse(options.body) as Record<string, unknown>]
        })
    }
    await waitFor(() => expect(mutations()).toHaveLength(2))
    expect(pill).toBeEnabled()
    fireEvent.click(pill)
    receive(frame, { type: "replica:canvas:selected", anchor })
    const composer = within(await screen.findByRole("dialog", { name: copy.add }))
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Queued request" },
    })
    const fixNow = composer.getByRole("button", { name: "Fix now" })
    expect(fixNow).toBeEnabled()
    fireEvent.click(fixNow)
    expect(mutations()).toHaveLength(2)
    act(() => releaseFix?.())
    await waitFor(() => expect(saved.notes[1]?.status).toBe("sent"))
    const sent = mutations().slice(1)
    expect(sent).toHaveLength(3)
    expect(sent[0]?.[0]).toMatch(/\/fix$/)
    expect(sent[0]?.[1]).toMatchObject({ scope: "all", noteIds: [{ id: 1, revision: 1 }] })
    expect(sent[1]?.[1]).toMatchObject({ body: "Queued request" })
    expect(sent[2]?.[0]).toMatch(/\/fix$/)
    expect(sent[2]?.[1]).toMatchObject({ noteIds: [{ id: 2, revision: 1 }] })
    expect(saved.notes[0]?.status).toBe("sent")
  })

  it("keeps a failed Fix visible after a queued Save and its automatic capture", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    await fetch("/api/improvement-notes", {
      method: "POST",
      body: JSON.stringify({ anchor, body: "Existing request" }),
    })
    let finishFix!: (response: Response) => void
    const original = fetch.getMockImplementation()!
    fetch.mockImplementation((path, options) =>
      path.endsWith("/fix")
        ? new Promise<Response>((resolve) => {
            finishFix = resolve
          })
        : original(path, options),
    )
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    fireEvent.click(screen.getByRole("button", { name: "Fix 1" }))
    await waitFor(() => expect(finishFix).toBeTypeOf("function"))
    const reads = fetch.mock.calls.length
    receive(frame, { type: "replica:canvas:selected", anchor })
    // The Save is queued before Fix fails once the pick's branch read has settled.
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(reads))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Save this while Fix is pending" },
    })
    fireEvent.click(composer.getByRole("button", { name: copy.save }))
    expect(saved.notes).toHaveLength(1)
    post.mockClear()
    await act(() => {
      finishFix(Response.json({ error: "Fix could not start." }, { status: 409 }))
      return Promise.resolve()
    })
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
    )
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    expect(saved.notes[1]).toMatchObject({ body: "Save this while Fix is pending", status: "open" })
    expect(await screen.findByRole("alert")).toHaveTextContent("Fix could not start.")
  })

  it.each(["success", "rejected", "uncertain", "undiscovered"])(
    "Fix now retains the new note and reports dispatch errors with closed panels: %s",
    async (delivery) => {
      vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
      const { fetch, saved } = savedNotesFixture()
      await fetch("/api/improvement-notes", {
        method: "POST",
        body: JSON.stringify({ anchor, body: "Existing request" }),
      })
      const untouched = structuredClone(saved.notes[0])
      const original = fetch.getMockImplementation()!
      const syncError =
        delivery === "uncertain"
          ? "Copilot dispatch failed or its outcome is unknown. The fix queue is paused."
          : delivery === "undiscovered"
            ? "Notes are saved locally until Hub discovers this branch."
            : null
      fetch.mockImplementation(async (path, options) => {
        if (delivery === "rejected" && path.endsWith("/fix"))
          return Response.json({ error: "Fix could not start." }, { status: 409 })
        const response = await original(path, options)
        if (path.endsWith("/fix") && syncError) {
          saved.syncError = syncError
          if (delivery === "undiscovered") saved.syncErrorKind = "branch-undiscovered"
          return Response.json(saved)
        }
        return response
      })
      render(
        <App
          config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }}
        />,
      )
      const frame = screen.getByTitle("Demo prototype")
      if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
      const picker = await screen.findByRole("button", { name: copy.annotate })
      receive(frame, {
        type: "replica:canvas:ready",
        protocolVersion: 1,
        improvementSelection: true,
        route: anchor.route,
      })
      await waitFor(() => expect(picker).toBeEnabled())
      fireEvent.click(picker)
      await waitFor(() => expect(picker).toHaveAttribute("aria-pressed", "true"))
      receive(frame, { type: "replica:canvas:selected", anchor })
      const composer = within(await screen.findByRole("dialog", { name: copy.add }))
      fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
        target: { value: "Only fix this new request" },
      })
      fireEvent.click(composer.getByRole("button", { name: "Fix now" }))
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
      )
      expect(saved.notes).toHaveLength(2)
      expect(saved.notes[0]).toEqual(untouched)
      expect(saved.notes[1]).toMatchObject({
        body: "Only fix this new request",
        status: delivery === "rejected" ? "open" : "sent",
      })
      expect(picker).toHaveAttribute("aria-pressed", "false")
      expect(screen.queryByRole("complementary", { name: copy.notes })).not.toBeInTheDocument()
      const fixes = fetch.mock.calls.filter(([path]) => path.endsWith("/fix"))
      expect(fixes).toHaveLength(1)
      const body = fixes[0]?.[1]?.body
      if (typeof body !== "string") throw new Error("Expected a serialized scoped fix.")
      expect(JSON.parse(body)).toMatchObject({
        identity: saved.identity,
        noteIds: [{ id: 2, revision: 1 }],
      })
      if (delivery === "uncertain") {
        expect(await screen.findByRole("alert")).toHaveTextContent(syncError!)
        expect(saved.activeBatch).toBe("batch")
      } else if (delivery === "undiscovered") {
        expect(screen.queryByText(syncError!)).not.toBeInTheDocument()
      } else if (delivery === "rejected") {
        expect(await screen.findByRole("alert")).toHaveTextContent("Fix could not start.")
        fireEvent.click(screen.getByRole("button", { name: copy.openNotes(2) }))
        expect(screen.getByRole("button", { name: threadCopy.simulate(2) })).toBeEnabled()
      }
    },
  )

  it("explains capture failure while still allowing an improvement to be saved privately", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture(true)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    expect(composer.getByRole("alert")).toHaveTextContent(copy.sourceUnavailable)
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Keep this private local request" },
    })
    fireEvent.click(composer.getByRole("button", { name: copy.save }))
    await waitFor(() => expect(saved.notes).toHaveLength(1))
    const write = fetch.mock.calls.find(
      ([path, options]) => path === "/api/improvement-notes" && options?.method === "POST",
    )
    if (typeof write?.[1]?.body !== "string") throw new Error("Expected a local save.")
    expect(JSON.parse(write[1].body)).not.toHaveProperty("sourceId")
  })

  it("uses only the current source when selecting successive improvements", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch } = savedNotesFixture()
    const original = fetch.getMockImplementation()!
    let attempts = 0
    const captures = new Map<number, (response: Response) => void>()
    fetch.mockImplementation((path, options) => {
      if (path !== "/api/improvement-notes/capture") return original(path, options)
      const attempt = ++attempts
      if (attempt === 1 || attempt === 3)
        return new Promise<Response>((resolve) => {
          captures.set(attempt, resolve)
        })
      return original(path, options)
    })
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(captures.get(1)).toBeTypeOf("function"))
    fireEvent.click(picker)
    fireEvent.click(picker)
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    await act(() => {
      captures.get(1)?.(Response.json({ error: "Cancelled capture failed." }, { status: 409 }))
      return Promise.resolve()
    })

    receive(frame, { type: "replica:canvas:selected", anchor })
    const first = within(screen.getByRole("dialog", { name: copy.add }))
    expect(first.queryByRole("alert")).not.toBeInTheDocument()
    fireEvent.change(first.getByRole("textbox", { name: copy.label }), {
      target: { value: "First request" },
    })
    post.mockClear()
    fireEvent.click(first.getByRole("button", { name: copy.save }))
    await waitFor(() => {
      expect(captures.get(3)).toBeTypeOf("function")
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument()
    })
    ready()
    expect(picker).toHaveAttribute("aria-pressed", "true")
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    const secondary = { ...anchor, accessibleName: "Preview changes", selector: "#preview" }
    receive(frame, { type: "replica:canvas:selected", anchor: secondary })
    const second = within(screen.getByRole("dialog", { name: copy.add }))
    fireEvent.change(second.getByRole("textbox", { name: copy.label }), {
      target: { value: "Second request" },
    })
    fireEvent.click(second.getByRole("button", { name: copy.save }))
    await waitFor(() =>
      expect(second.getByRole("textbox", { name: copy.label })).toHaveAttribute("readonly"),
    )
    function notesWrites() {
      return fetch.mock.calls.filter(
        ([path, options]) => path === "/api/improvement-notes" && options?.method === "POST",
      )
    }
    expect(notesWrites()).toHaveLength(1)

    await act(() => {
      captures.get(3)?.(Response.json({ identity: "notes", sourceId: "fresh-source" }))
      return Promise.resolve()
    })
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
    )
    const writes = notesWrites().map(([, options]) => {
      if (typeof options?.body !== "string") throw new Error("Expected a serialized note.")
      return JSON.parse(options.body) as unknown
    })
    expect(writes).toMatchObject([
      { body: "First request", sourceId: "selected-source" },
      { body: "Second request", sourceId: "fresh-source", anchor: secondary },
    ])
  })

  function pendingCaptures(fetch: ReturnType<typeof savedNotesFixture>["fetch"]) {
    const original = fetch.getMockImplementation()!
    const finish: ((response: Response) => void)[] = []
    fetch.mockImplementation((path, options) => {
      if (path !== "/api/improvement-notes/capture") return original(path, options)
      return new Promise<Response>((resolve) => {
        finish.push(resolve)
      })
    })
    function mutations() {
      return fetch.mock.calls.flatMap(([path, options]) => {
        if (
          options?.method !== "POST" ||
          (path !== "/api/improvement-notes" && !path.endsWith("/fix"))
        )
          return []
        if (typeof options.body !== "string") throw new Error("Expected a serialized mutation.")
        return [[path, JSON.parse(options.body) as Record<string, unknown>] as const]
      })
    }
    async function settle(index: number, response: Response) {
      await act(() => {
        finish[index]?.(response)
        return Promise.resolve()
      })
    }
    return { finish, mutations, settle }
  }

  it.each([
    ["capture only", false, false, 200],
    ["poll before the pick", true, true, 200],
    ["poll after the pick", true, false, 200],
    ["poll before the pick with a failed capture", true, true, 409],
  ] as const)(
    "does not save or fix a note when the branch changes around a pending capture: %s",
    async (_case, poll, beforePick, status) => {
      const realSetInterval = window.setInterval.bind(window)
      const polls: (() => void)[] = []
      vi.spyOn(window, "setInterval").mockImplementation(((
        handler: () => void,
        timeout?: number,
      ) => {
        if (timeout === 3000) polls.push(handler)
        return realSetInterval(handler, timeout)
      }) as typeof window.setInterval)
      vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
      const { fetch, saved } = savedNotesFixture()
      const { finish, mutations, settle } = pendingCaptures(fetch)
      render(
        <App
          config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }}
        />,
      )
      const { frame, picker, post, ready } = await pickingPreview()
      fireEvent.click(picker)
      ready()
      await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
      expect(finish).toHaveLength(1)
      async function moveBranch() {
        saved.identity = "other-branch"
        saved.revision++
        function reads() {
          return fetch.mock.calls.filter(
            ([path, options]) => path === "/api/improvement-notes" && !options?.method,
          ).length
        }
        const before = reads()
        act(() => polls.forEach((refresh) => refresh()))
        await waitFor(() => expect(reads()).toBeGreaterThan(before))
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      }
      if (poll && beforePick) await moveBranch()
      receive(frame, { type: "replica:canvas:selected", anchor })
      const composer = within(screen.getByRole("dialog", { name: copy.add }))
      fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
        target: { value: "Picked before the snapshot finished" },
      })
      if (poll && !beforePick) await moveBranch()
      if (poll) {
        expect(await composer.findByText(copy.branchChanged)).toBeInTheDocument()
        expect(composer.getByRole("button", { name: "Fix now" })).toBeDisabled()
      } else fireEvent.click(composer.getByRole("button", { name: "Fix now" }))

      await settle(
        0,
        status === 200
          ? Response.json({ identity: "other-branch", sourceId: "other-source" })
          : Response.json({ error: "The checkout changed." }, { status }),
      )
      expect(await composer.findByText(copy.branchChanged)).toBeInTheDocument()
      expect(composer.getByRole("button", { name: copy.save })).toBeDisabled()
      expect(composer.getByRole("button", { name: "Fix now" })).toBeDisabled()
      expect(composer.queryByText(copy.sourceUnavailable)).not.toBeInTheDocument()
      expect(mutations()).toEqual([])
    },
  )

  it("creates and fixes a note once with its own source after a pending capture", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch } = savedNotesFixture()
    const { finish, mutations, settle } = pendingCaptures(fetch)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Fix this once" },
    })
    fireEvent.click(composer.getByRole("button", { name: "Fix now" }))
    await waitFor(() =>
      expect(composer.getByRole("textbox", { name: copy.label })).toHaveAttribute("readonly"),
    )
    // Nothing has been written yet, so the draft can still be closed.
    expect(composer.getByRole("button", { name: copy.closeComposer })).toBeEnabled()
    expect(mutations()).toEqual([])

    await settle(0, Response.json({ identity: "notes", sourceId: "fix-source" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
    )
    expect(mutations()).toMatchObject([
      ["/api/improvement-notes", { body: "Fix this once", sourceId: "fix-source" }],
      ["/api/improvement-notes/fix", { noteIds: [{ id: 1, revision: 1 }] }],
    ])
    expect(picker).toHaveAttribute("aria-pressed", "false")
    expect(finish).toHaveLength(1)
  })

  it("shows a capture failure before an informed local-only save", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch } = savedNotesFixture()
    const { mutations, settle } = pendingCaptures(fetch)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Keep this locally" },
    })
    fireEvent.click(composer.getByRole("button", { name: copy.save }))
    await settle(0, Response.json({ error: "Source capture unavailable." }, { status: 409 }))

    expect(await composer.findByRole("alert")).toHaveTextContent(copy.sourceUnavailable)
    await waitFor(() => expect(composer.getByRole("button", { name: copy.save })).toBeEnabled())
    expect(mutations()).toEqual([])
    fireEvent.click(composer.getByRole("button", { name: copy.save }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
    )
    expect(mutations()).toHaveLength(1)
    expect(mutations()[0]?.[1]).toMatchObject({ body: "Keep this locally" })
    expect(mutations()[0]?.[1]).not.toHaveProperty("sourceId")
  })

  it("does not save locally when the checkout switches after a capture failure and before the retry", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    const { mutations, settle } = pendingCaptures(fetch)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Keep this locally" },
    })
    fireEvent.click(composer.getByRole("button", { name: copy.save }))
    await settle(0, Response.json({ error: "The checkout changed." }, { status: 409 }))
    expect(await composer.findByRole("alert")).toHaveTextContent(copy.sourceUnavailable)
    await waitFor(() => expect(composer.getByRole("button", { name: copy.save })).toBeEnabled())

    // The checkout moves without a poll, so the panel still shows the original branch.
    saved.identity = "other-branch"
    saved.revision++
    fireEvent.click(composer.getByRole("button", { name: copy.save }))

    expect(await composer.findByText(copy.branchChanged)).toBeInTheDocument()
    expect(composer.getByRole("button", { name: copy.save })).toBeDisabled()
    expect(composer.getByRole("button", { name: "Fix now" })).toBeDisabled()
    expect(mutations()).toEqual([])
  })

  function capturePolls() {
    const realSetInterval = window.setInterval.bind(window)
    const polls: (() => void)[] = []
    vi.spyOn(window, "setInterval").mockImplementation(((handler: () => void, timeout?: number) => {
      if (timeout === 3000) polls.push(handler)
      return realSetInterval(handler, timeout)
    }) as typeof window.setInterval)
    return () => act(() => polls.forEach((refresh) => refresh()))
  }

  it("does not save a pick made on another branch when the checkout returns before a poll", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    const { mutations, settle } = pendingCaptures(fetch)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    await settle(0, Response.json({ identity: "notes", sourceId: "notes-source" }))

    // The checkout switches away for the pick and back before the panel polls again.
    saved.identity = "other-branch"
    const reads = fetch.mock.calls.length
    receive(frame, { type: "replica:canvas:selected", anchor })
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(reads))
    saved.identity = "notes"
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Picked on the other branch" },
    })

    expect(await composer.findByText(copy.branchChanged)).toBeInTheDocument()
    expect(composer.getByRole("button", { name: copy.save })).toBeDisabled()
    expect(composer.getByRole("button", { name: "Fix now" })).toBeDisabled()
    expect(mutations()).toEqual([])
  })

  it("saves a pick on the checkout's branch once a stale poll catches up", async () => {
    const poll = capturePolls()
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    const { mutations, settle } = pendingCaptures(fetch)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    // The checkout switched before activation, but the panel hasn't polled yet.
    saved.identity = "other-branch"
    saved.revision++
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    fireEvent.change(composer.getByRole("textbox", { name: copy.label }), {
      target: { value: "Picked on the current checkout" },
    })
    await settle(0, Response.json({ identity: "other-branch", sourceId: "other-source" }))
    expect(await composer.findByText(copy.branchChanged)).toBeInTheDocument()

    poll()
    await waitFor(() => expect(composer.queryByText(copy.branchChanged)).not.toBeInTheDocument())
    fireEvent.click(composer.getByRole("button", { name: copy.save }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
    )
    expect(mutations()).toMatchObject([
      [
        "/api/improvement-notes",
        {
          identity: "other-branch",
          body: "Picked on the current checkout",
          sourceId: "other-source",
        },
      ],
    ])
  })

  it("lets a stalled capture be abandoned with its draft and never writes for it later", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch } = savedNotesFixture()
    const { mutations, settle } = pendingCaptures(fetch)
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })
    const composer = within(screen.getByRole("dialog", { name: copy.add }))
    const draft = composer.getByRole("textbox", { name: copy.label })
    fireEvent.change(draft, { target: { value: "Keep this draft" } })
    fireEvent.click(composer.getByRole("button", { name: copy.save }))
    await waitFor(() => expect(draft).toHaveAttribute("readonly"))

    fireEvent.click(composer.getByRole("button", { name: copy.closeComposer }))
    const discard = within(screen.getByRole("dialog", { name: copy.discardTitle }))
    fireEvent.click(discard.getByRole("button", { name: copy.keep }))
    const restored = within(screen.getByRole("dialog", { name: copy.add }))
    expect(restored.getByRole("textbox", { name: copy.label })).toHaveValue("Keep this draft")
    expect(restored.getByRole("textbox", { name: copy.label })).not.toHaveAttribute("readonly")

    await settle(0, Response.json({ identity: "notes", sourceId: "late-source" }))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(mutations()).toEqual([])

    const original = fetch.getMockImplementation()!
    let finishCreate: (() => void) | undefined
    fetch.mockImplementation((path, options) =>
      path === "/api/improvement-notes" && options?.method === "POST" && !finishCreate
        ? new Promise<Response>((resolve) => {
            finishCreate = () => resolve(original(path, options))
          })
        : original(path, options),
    )
    fireEvent.click(restored.getByRole("button", { name: copy.save }))
    await waitFor(() => expect(finishCreate).toBeTypeOf("function"))
    expect(restored.getByRole("button", { name: copy.closeComposer })).toBeDisabled()
    await act(() => {
      finishCreate?.()
      return Promise.resolve()
    })
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
    )
    expect(mutations()).toMatchObject([
      ["/api/improvement-notes", { body: "Keep this draft", sourceId: "late-source" }],
    ])
  })

  it("toggles the notes sidebar from its counter like Comments and keeps unsaved follow-ups", async () => {
    vi.useFakeTimers()
    const { saved } = savedNotesFixture()
    saved.notes.push({
      id: 1,
      localId: "original",
      kind: "improvement_note",
      author: "local",
      body: "Original feedback.",
      route: "/settings",
      target: "Save",
      selector: "#save",
      rect: anchor.rect,
      thread: { originalStatus: "open", messages: [] },
      anchor: REVIEW_ANCHOR_SCHEMA.parse(anchor),
      status: "open",
      sync: "local",
      revision: 1,
    })
    const toolbarTarget = document.createElement("div")
    document.body.append(toolbarTarget)
    const view = render(
      <ImprovementNotesPrototype
        canvas={{
          token: "local",
          frameRef: { current: null },
          toolbarTarget,
          prototypeUrl: origin,
          hubOpen: false,
          onOpenNotes: vi.fn(),
          onNavigate: vi.fn(),
        }}
      />,
    )
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      const counter = screen.getByRole("button", { name: copy.openNotes(1) })
      function sidebar() {
        return screen.queryByRole("complementary", { name: threadCopy.title })
      }
      fireEvent.click(counter)
      expect(sidebar()).toBeInTheDocument()
      expect(counter).toHaveAttribute("aria-expanded", "true")

      fireEvent.click(counter)
      expect(sidebar()).not.toBeInTheDocument()
      expect(counter).toHaveAttribute("aria-expanded", "false")
      expect(counter).toHaveFocus()

      fireEvent.click(counter)
      fireEvent.click(screen.getByRole("button", { name: "Open improvement: Original feedback." }))
      fireEvent.change(screen.getByRole("textbox", { name: threadCopy.comments.replyLabel }), {
        target: { value: "Unsaved follow-up." },
      })
      fireEvent.click(counter)
      expect(sidebar()).toBeInTheDocument()
      expect(counter).toHaveAttribute("aria-expanded", "true")
      expect(
        screen.getByText(threadCopy.comments.threadDiscardPromptLabel, { exact: false }),
      ).toBeInTheDocument()
    } finally {
      view.unmount()
      toolbarTarget.remove()
      vi.useRealTimers()
    }
  })

  it("saves a new note after another panel's write instead of leaving a discardable draft", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    const original = fetch.getMockImplementation()!
    const staleWrites: string[] = []
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/improvement-notes" && options?.method === "POST") {
        if (typeof options.body !== "string") throw new Error("Expected a JSON notes request.")
        const input = JSON.parse(options.body) as { operation?: string; revision?: number }
        if (input.revision !== saved.revision) {
          staleWrites.push(String(input.operation))
          return Response.json(
            { error: "These notes changed in another panel. Reload before making changes." },
            { status: 409 },
          )
        }
      }
      return original(path, options)
    })
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    const { frame, picker, post, ready } = await pickingPreview()
    fireEvent.click(picker)
    ready()
    await waitFor(() => expect(post).toHaveBeenCalledWith(selectImprovement, origin))
    receive(frame, { type: "replica:canvas:selected", anchor })
    const dialog = screen.getByRole("dialog", { name: copy.add })
    fireEvent.change(within(dialog).getByRole("textbox", { name: copy.label }), {
      target: { value: "Keep this note" },
    })
    // Another panel or Copilot's results write moves the saved revision on.
    saved.revision++
    fireEvent.click(within(dialog).getByRole("button", { name: copy.save }))

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.add })).not.toBeInTheDocument(),
    )
    expect(staleWrites).toEqual(["create"])
    expect(saved.notes).toEqual([expect.objectContaining({ body: "Keep this note" })])
    expect(screen.queryByRole("dialog", { name: copy.discardTitle })).not.toBeInTheDocument()
  })

  it("offers one Resume for an interrupted Fix and sends those notes only when chosen", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const { fetch, saved } = savedNotesFixture()
    for (const body of ["First", "Second"])
      await fetch("/api/improvement-notes", {
        method: "POST",
        body: JSON.stringify({ anchor, body }),
      })
    await fetch("/api/improvement-notes/fix", {
      method: "POST",
      body: JSON.stringify({ identity: saved.identity, revision: saved.revision }),
    })
    const stopped = "Fix was interrupted when the Copilot turn stopped."
    Object.assign(saved, { interruptedNoteIds: [1, 2], syncError: stopped, activeBatch: null })
    const original = fetch.getMockImplementation()!
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/improvement-notes" && typeof options?.body === "string") {
        const input = JSON.parse(options.body) as {
          operation?: string
          id?: number
          expectedNoteRevision?: number
        }
        if (input.operation === "status") {
          const note = saved.notes.find(
            (item) => item.id === input.id && item.revision === input.expectedNoteRevision,
          )
          if (!note) return Response.json({ error: "This note changed." }, { status: 409 })
          note.status = "open"
          note.thread.originalStatus = "open"
          note.revision++
          if (saved.notes.every((item) => item.status === "open"))
            Object.assign(saved, { interruptedNoteIds: [], syncError: null })
          saved.revision++
          return Response.json(saved)
        }
      }
      return original(path, options)
    })
    render(
      <App config={{ name: "Demo", prototypeUrl: origin, token: "local", pickAndPolish: true }} />,
    )
    await pickingPreview()
    fireEvent.click(await screen.findByRole("button", { name: copy.openNotes(2) }))
    expect(await screen.findByText(threadCopy.interruptedTitle)).toBeInTheDocument()
    expect(screen.getByText(threadCopy.interruptedBody(2))).toBeInTheDocument()
    expect(screen.queryByText(stopped)).not.toBeInTheDocument()
    function writes(): Record<string, unknown>[] {
      return fetch.mock.calls.flatMap(([path, options]) =>
        options?.method === "POST" && typeof options.body === "string"
          ? [{ path, ...(JSON.parse(options.body) as Record<string, unknown>) }]
          : [],
      )
    }
    const before = writes().length

    fireEvent.click(screen.getByRole("button", { name: threadCopy.resume }))
    await waitFor(() =>
      expect(screen.queryByText(threadCopy.interruptedTitle)).not.toBeInTheDocument(),
    )
    expect(
      writes()
        .slice(before)
        .filter(({ path }) => path !== "/api/improvement-notes/sync"),
    ).toMatchObject([
      { path: "/api/improvement-notes", operation: "status", id: 1, expectedNoteRevision: 2 },
      { path: "/api/improvement-notes", operation: "status", id: 2, expectedNoteRevision: 2 },
      {
        path: "/api/improvement-notes/fix",
        noteIds: [
          { id: 1, revision: 3 },
          { id: 2, revision: 3 },
        ],
      },
    ])
    expect(saved.notes.map(({ status }) => status)).toEqual(["sent", "sent"])
  })

  it("keeps follow-up drafts while polling and protects a deletion against later revisions", async () => {
    vi.useFakeTimers()
    const { saved, fetch } = savedNotesFixture()
    saved.notes.push({
      id: 1,
      localId: "original",
      kind: "improvement_note",
      author: "local",
      body: "Original feedback.",
      route: "/settings",
      target: "Save",
      selector: "#save",
      rect: anchor.rect,
      thread: { originalStatus: "open", messages: [] },
      anchor: REVIEW_ANCHOR_SCHEMA.parse(anchor),
      status: "open",
      sync: "local",
      revision: 1,
    })
    const toolbarTarget = document.createElement("div")
    document.body.append(toolbarTarget)
    const view = render(
      <ImprovementNotesPrototype
        canvas={{
          token: "local",
          frameRef: { current: null },
          toolbarTarget,
          prototypeUrl: origin,
          hubOpen: false,
          onOpenNotes: vi.fn(),
          onNavigate: vi.fn(),
        }}
      />,
    )
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      fireEvent.click(screen.getByRole("button", { name: copy.openNotes(1) }))
      fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
      expect(screen.queryByRole("menuitem", { name: copy.editAction })).not.toBeInTheDocument()
      expect(screen.queryByRole("menuitem", { name: "Add follow-up" })).not.toBeInTheDocument()
      fireEvent.keyDown(screen.getByRole("menuitem", { name: threadCopy.delete }), {
        key: "Escape",
      })
      fireEvent.click(screen.getByRole("button", { name: "Open improvement: Original feedback." }))
      fireEvent.change(screen.getByRole("textbox", { name: threadCopy.comments.replyLabel }), {
        target: { value: "Older unsaved draft." },
      })
      const serverNote = saved.notes[0]
      if (!serverNote) throw new Error("Expected the saved test note.")
      serverNote.thread = {
        originalStatus: "open",
        messages: [
          { id: "other", role: "author", body: "Another panel's request.", status: "open" },
        ],
      }
      serverNote.revision = 2
      saved.revision++
      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(screen.getByRole("textbox", { name: threadCopy.comments.replyLabel })).toHaveValue(
        "Older unsaved draft.",
      )
      fireEvent.click(screen.getByRole("button", { name: threadCopy.comments.replySubmitLabel }))
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(serverNote.body).toBe("Original feedback.")
      expect(serverNote.thread.messages.map((entry) => entry.body)).toEqual([
        "Another panel's request.",
        "Older unsaved draft.",
      ])
      expect(fetch.mock.calls.at(-1)?.[1]?.body).toContain('"expectedNoteRevision":2')
      fireEvent.click(screen.getByRole("button", { name: threadCopy.back }))
      fireEvent.click(screen.getByRole("button", { name: "Improvement actions: 1" }))
      fireEvent.click(screen.getByRole("menuitem", { name: threadCopy.delete }))
      serverNote.revision = 4
      saved.revision++
      await act(() => vi.advanceTimersByTimeAsync(3000))
      const confirmation = within(screen.getByRole("dialog", { name: threadCopy.deleteTitle }))
      fireEvent.click(confirmation.getByRole("button", { name: threadCopy.delete }))
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(saved.notes).toHaveLength(1)
      expect(fetch.mock.calls.at(-1)?.[1]?.body).toContain('"expectedNoteRevision":3')
    } finally {
      view.unmount()
      toolbarTarget.remove()
      vi.useRealTimers()
    }
  })
  it("preserves a follow-up draft and the original request when a ready answer arrives", async () => {
    vi.useFakeTimers()
    const { saved, fetch } = savedNotesFixture()
    saved.notes.push({
      id: 1,
      localId: "original",
      kind: "improvement_note",
      author: "local",
      body: "Original feedback.",
      route: "/settings",
      target: "Save",
      selector: "#save",
      rect: anchor.rect,
      thread: { originalStatus: "sent", messages: [] },
      anchor: REVIEW_ANCHOR_SCHEMA.parse(anchor),
      status: "sent",
      sync: "local",
      revision: 1,
    })
    const toolbarTarget = document.createElement("div")
    document.body.append(toolbarTarget)
    const view = render(
      <ImprovementNotesPrototype
        canvas={{
          token: "local",
          frameRef: { current: null },
          toolbarTarget,
          prototypeUrl: origin,
          hubOpen: false,
          onOpenNotes: vi.fn(),
          onNavigate: vi.fn(),
        }}
      />,
    )
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      fireEvent.click(screen.getByRole("button", { name: copy.openNotes(1) }))
      fireEvent.click(screen.getByRole("button", { name: "Open improvement: Original feedback." }))
      fireEvent.change(screen.getByRole("textbox", { name: threadCopy.comments.replyLabel }), {
        target: { value: "Unsaved request." },
      })
      const note = saved.notes[0]!
      note.status = "ready"
      const answer = "Implemented the requested change.\nReview the updated control."
      note.thread = {
        originalStatus: "ready",
        messages: [
          {
            id: "answer",
            role: "copilot",
            body: answer,
            status: "ready",
            requestIds: ["original"],
          },
        ],
      }
      note.revision++
      saved.revision++
      await act(() => vi.advanceTimersByTimeAsync(3000))
      const textbox = screen.getByRole("textbox", { name: threadCopy.comments.replyLabel })
      expect(textbox).not.toHaveAttribute("readonly")
      expect(textbox).toHaveValue("Unsaved request.")
      expect(screen.getByRole("button", { name: threadCopy.resolve })).toBeDisabled()
      fetch.mockClear()
      fireEvent.click(screen.getByRole("button", { name: threadCopy.comments.replySubmitLabel }))
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(fetch).toHaveBeenCalled()
      expect(note.body).toBe("Original feedback.")
      expect(note.status).toBe("open")
      expect(note.thread.messages.map((entry) => entry.body)).toEqual([answer, "Unsaved request."])
      const conversation = screen.getByRole("dialog", { name: threadCopy.conversation })
      expect(
        conversation.querySelector(
          ".review-thread-message:nth-child(2) .review-thread-message__body",
        )?.textContent,
      ).toBe(answer)
      expect(screen.getByRole("complementary", { name: copy.notes })).toBeVisible()
    } finally {
      view.unmount()
      toolbarTarget.remove()
      vi.useRealTimers()
    }
  })

  it("keeps an older bridge disabled instead of pretending combined selection works", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    savedNotesFixture()
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: `${origin}/projects`,
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    const controls = within(await screen.findByRole("group", { name: copy.title }))
    const frame = screen.getByTitle("Demo prototype")
    if (!(frame instanceof HTMLIFrameElement))
      throw new Error("Expected the live prototype iframe.")
    receive(frame, {
      type: "replica:canvas:ready",
      protocolVersion: 1,
      route: { pathname: "/projects", search: "", hash: "" },
    })
    expect(controls.getByRole("button", { name: copy.annotate })).toBeDisabled()
    expect(
      screen
        .getAllByText(copy.bridgeUnavailable)
        .some((element) => element.closest(".hub-sidebar")),
    ).toBe(true)
    view.unmount()
  })
})
