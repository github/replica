import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { z } from "zod"

import { octocatRootComment } from "@/storybook/fixtures/review/comments"
import { copy as notesCopy } from "@features/prototype-canvas-improvement-notes/en"
import type { Note } from "@features/prototype-canvas-improvement-notes/types"
import type * as AnnotationShortcut from "@utils/is-annotation-shortcut"
import { copy as threadsCopy } from "@features/prototype-canvas-improvement-threads/en"
import { REVIEW_ANCHOR_SCHEMA } from "@utils/review-anchor/schemas"
import { reviewCommentsCopy as commentsCopy } from "@utils/review-comment/en"
import { importedPrototype, publicationHub } from "@utils/resolve-prototype-publication/fixtures"
import { App } from ".."
import { sharingFixture } from "./sharing-fixture"

vi.mock("@utils/is-annotation-shortcut", async (importOriginal) => {
  const actual = await importOriginal<typeof AnnotationShortcut>()
  const { asTrustedKeyboardEvent } = await import("@/test/as-trusted-keyboard-event")
  return {
    ...actual,
    isAnnotationShortcut(event: KeyboardEvent, shortcut?: "s" | "c" | "o", shiftKey = false) {
      return actual.isAnnotationShortcut(asTrustedKeyboardEvent(event), shortcut, shiftKey)
    },
  }
})

// Load the canvas's lazy review surfaces once so the first test's limit covers behavior, not imports.
beforeAll(async () => {
  await Promise.all([
    import("@features/prototype-canvas-improvement-notes"),
    import("@features/prototype-canvas-thread-sample"),
  ])
})

afterEach(() => {
  Reflect.deleteProperty(navigator, "userActivation")
})

function reviewFixture() {
  const { fetch } = sharingFixture(undefined, {
    ...publicationHub,
    state: "connected",
    repositoryAuthorized: true,
    viewerLogin: "octocat",
    prototype: importedPrototype,
  })
  const original = fetch.getMockImplementation()!
  const comment = structuredClone(octocatRootComment)
  comment.anchor = REVIEW_ANCHOR_SCHEMA.parse({ ...comment.anchor, selector: "#comment-target" })
  const note: Note = {
    id: comment.id,
    localId: "saved-note",
    kind: "improvement_note",
    author: "local",
    body: "Make the primary action clearer.",
    route: "/",
    target: "Save",
    selector: "#note-target",
    rect: comment.anchor.rect,
    anchor: REVIEW_ANCHOR_SCHEMA.parse({ ...comment.anchor, selector: "#note-target" }),
    thread: { originalStatus: "open", messages: [] },
    status: "open",
    sync: "local",
    revision: 1,
  }
  const saved = {
    identity: "review-notes",
    revision: 1,
    notes: [note],
    syncError: null,
    activeBatch: null,
  }
  fetch.mockImplementation(async (path, options) => {
    if (path === "/api/hub/comments")
      return Response.json({ comments: [comment], hasMore: false, nextCursor: null })
    if (path === "/api/improvement-notes/capture")
      return Response.json({ identity: saved.identity, sourceId: "selected-source" })
    if (path === "/api/improvement-notes" || path === "/api/improvement-notes/sync")
      return Response.json(saved)
    return original(path, options)
  })
  return { fetch, comment, note, saved }
}

function previewBridge() {
  const element = screen.getByTitle("Demo prototype")
  if (!(element instanceof HTMLIFrameElement)) throw new Error("Expected the prototype iframe.")
  const frame: HTMLIFrameElement = element
  Object.defineProperties(frame, {
    clientWidth: { configurable: true, value: 960 },
    clientHeight: { configurable: true, value: 560 },
  })
  const post = vi.spyOn(frame.contentWindow!, "postMessage")
  const messageSchema = z.object({
    type: z.string(),
    nonce: z.string(),
    mode: z.string().optional(),
    selectionShortcut: z.boolean().optional(),
    anchors: z.array(z.object({ id: z.number(), anchor: REVIEW_ANCHOR_SCHEMA })).optional(),
  })
  function messages() {
    return post.mock.calls.flatMap(([data]) => {
      const parsed = messageSchema.safeParse(data)
      return parsed.success ? [parsed.data] : []
    })
  }
  function receive(nonce: string, data: Record<string, unknown>) {
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          origin: new URL(frame.src).origin,
          data: { nonce, ...data },
        }),
      )
    })
  }
  function ready() {
    for (const data of messages()) {
      if (data.type === "replica:canvas:request-ready")
        receive(data.nonce, {
          type: "replica:canvas:ready",
          protocolVersion: 1,
          improvementSelection: true,
          route: { pathname: "/", search: "", hash: "" },
        })
    }
  }
  function resolveNonce(selector: string) {
    const request = messages()
      .reverse()
      .find(
        (data) =>
          data.type === "replica:canvas:resolve" &&
          data.anchors?.some(
            ({ anchor }) => anchor.kind === "element" && anchor.selector === selector,
          ),
      )
    if (!request) throw new Error(`Expected an anchor resolution request for ${selector}.`)
    return String(request.nonce)
  }
  function resolve(nonce: string) {
    receive(nonce, {
      type: "replica:canvas:resolved",
      protocolVersion: 1,
      route: { pathname: "/", search: "", hash: "" },
      results: [{ id: 1, x: 180, y: 180, rect: { x: 120, y: 160, width: 120, height: 40 } }],
    })
  }
  fireEvent.load(frame)
  ready()
  return { frame, post, messages, ready, receive, resolve, resolveNonce }
}

function commentsToggle() {
  return screen.getByRole("button", { name: /^Comments,/ })
}

describe("App()", () => {
  it("keeps both review surfaces available and resolves only the active surface's saved pins", async () => {
    const { fetch, note, saved } = reviewFixture()
    // Let the lazy surface and mocked startup requests settle before querying the toolbar.
    const view = await act(async () => {
      const view = render(
        <App
          config={{
            name: "Demo",
            prototypeUrl: "http://localhost:4321/",
            token: "local",
            pickAndPolish: true,
          }}
        />,
      )
      await vi.dynamicImportSettled()
      return view
    })
    const reviewControls = within(screen.getByRole("group", { name: commentsCopy.heading }))
    const polishControls = within(screen.getByRole("group", { name: notesCopy.title }))
    const improvements = polishControls.getByRole("button", { name: notesCopy.openNotes(1) })
    expect(reviewControls.getByRole("button", { name: /^Comments, 1/ })).toBeVisible()
    expect(
      reviewControls.getByRole("button", { name: commentsCopy.commentMenuLabel }),
    ).toBeVisible()
    expect(polishControls.getByRole("button", { name: notesCopy.annotate })).toBeVisible()
    const bridge = previewBridge()
    await act(() => Promise.resolve(fireEvent.click(improvements)))
    bridge.ready()
    const notesPanel = screen.getByRole("complementary", { name: notesCopy.notes })
    expect(notesPanel).toBeVisible()
    const openNote = within(notesPanel).getByRole("button", {
      name: `Open improvement: ${note.body}`,
    })
    expect(openNote).toBeVisible()
    const noteNonce = bridge.resolveNonce("#note-target")
    bridge.resolve(noteNonce)
    expect(screen.getByRole("button", { name: threadsCopy.point(1) })).toBeVisible()
    await act(() => Promise.resolve(fireEvent.click(openNote)))
    const conversation = screen.getByRole("dialog", { name: threadsCopy.conversation })
    expect(
      bridge.messages().findLast((data) => data.selectionShortcut !== undefined)?.selectionShortcut,
    ).toBe(false)
    const reply = within(conversation).getByRole("textbox", {
      name: threadsCopy.comments.replyLabel,
    })
    fireEvent.change(reply, { target: { value: "Keep this follow-up draft." } })
    const disabledComments = commentsToggle()
    expect(disabledComments).toBeDisabled()
    fireEvent.click(disabledComments)
    expect(conversation).toBeVisible()
    expect(reply).toHaveValue("Keep this follow-up draft.")
    fireEvent.change(reply, { target: { value: "" } })
    fireEvent.click(within(conversation).getByRole("button", { name: threadsCopy.back }))

    bridge.post.mockClear()
    await act(() => Promise.resolve(fireEvent.click(commentsToggle())))
    bridge.ready()
    const commentsPanel = within(screen.getByRole("complementary", { name: commentsCopy.heading }))
    expect(commentsPanel.getByRole("searchbox", { name: commentsCopy.searchLabel })).toBeVisible()
    expect(commentsPanel.getByRole("button", { name: /Please align this control/ })).toBeVisible()
    expect(screen.queryByRole("complementary", { name: notesCopy.notes })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: threadsCopy.point(1) })).not.toBeInTheDocument()
    const commentNonce = bridge.resolveNonce("#comment-target")
    expect(commentNonce).not.toBe(noteNonce)
    expect(
      bridge
        .messages()
        .some(
          (data) =>
            data.type === "replica:canvas:resolve" &&
            data.anchors?.some(
              ({ anchor }) => anchor.kind === "element" && anchor.selector === "#note-target",
            ),
        ),
    ).toBe(false)
    bridge.resolve(noteNonce)
    expect(
      screen.queryByRole("button", { name: "Unread thread started by @octocat" }),
    ).not.toBeInTheDocument()
    bridge.resolve(commentNonce)
    expect(screen.getByRole("button", { name: "Unread thread started by @octocat" })).toBeVisible()

    bridge.post.mockClear()
    await act(() => Promise.resolve(fireEvent.click(improvements)))
    bridge.ready()
    const reopenedNotes = screen.getByRole("complementary", { name: notesCopy.notes })
    expect(reopenedNotes).toBeVisible()
    expect(
      within(reopenedNotes).getByRole("button", { name: `Open improvement: ${note.body}` }),
    ).toBeVisible()
    expect(
      screen.queryByRole("searchbox", { name: commentsCopy.searchLabel }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Unread thread started by @octocat" }),
    ).not.toBeInTheDocument()
    bridge.resolve(bridge.resolveNonce("#note-target"))
    expect(screen.getByRole("button", { name: threadsCopy.point(1) })).toBeVisible()
    expect(saved.notes).toEqual([note])
    expect(
      fetch.mock.calls.filter(
        ([path, options]) =>
          options?.method === "POST" &&
          (path.startsWith("/api/hub/comments") || path.startsWith("/api/improvement-notes")) &&
          path !== "/api/improvement-notes/sync",
      ),
    ).toEqual([])
    view.unmount()
  })

  it("opens only the selected comment composer or improvement composer and protects its draft", async () => {
    const { comment } = reviewFixture()
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: "http://localhost:4321/",
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    await screen.findByRole("button", { name: /^Comments, 1/ })
    const improvements = await screen.findByRole("button", { name: notesCopy.openNotes(1) })
    const bridge = previewBridge()
    fireEvent.click(improvements)
    bridge.ready()
    const noteNonce = bridge.resolveNonce("#note-target")
    fireEvent.click(improvements)
    fireEvent.click(screen.getByRole("button", { name: commentsCopy.commentMenuLabel }))
    fireEvent.click(screen.getByRole("menuitem", { name: commentsCopy.commentMenuLabel }))
    bridge.ready()
    const commentNonce = bridge.resolveNonce("#comment-target")
    await waitFor(() =>
      expect(bridge.post).toHaveBeenCalledWith(
        { type: "replica:canvas:select", nonce: commentNonce, mode: "comment" },
        "http://localhost:4321",
      ),
    )
    fireEvent.click(screen.getByRole("button", { name: notesCopy.annotate }))
    expect(improvements).toBeDisabled()
    const anchor = comment.anchor
    bridge.receive(noteNonce, { type: "replica:canvas:selected", anchor })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    bridge.receive(commentNonce, { type: "replica:canvas:selected", anchor })
    const composer = screen.getByRole("dialog", { name: commentsCopy.composerHeading })
    expect(screen.getAllByRole("dialog")).toEqual([composer])
    const draft = within(composer).getByRole("textbox", { name: commentsCopy.composerLabel })
    fireEvent.change(draft, { target: { value: "Keep this comment draft." } })
    fireEvent.click(improvements)
    expect(composer).toBeVisible()
    expect(draft).toHaveValue("Keep this comment draft.")
    fireEvent.keyDown(draft, { key: "Escape" })
    fireEvent.click(screen.getByRole("button", { name: commentsCopy.discardButtonLabel }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole("button", { name: notesCopy.annotate }))
    bridge.ready()
    const currentNoteNonce = bridge.resolveNonce("#note-target")
    await waitFor(() =>
      expect(bridge.post).toHaveBeenCalledWith(
        { type: "replica:canvas:select", nonce: currentNoteNonce, mode: "improvement" },
        "http://localhost:4321",
      ),
    )
    bridge.receive(commentNonce, { type: "replica:canvas:selected", anchor })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    bridge.receive(currentNoteNonce, { type: "replica:canvas:selected", anchor })
    const noteComposer = screen.getByRole("dialog", { name: notesCopy.add })
    expect(screen.getAllByRole("dialog")).toEqual([noteComposer])
    const noteDraft = within(noteComposer).getByRole("textbox", { name: notesCopy.label })
    fireEvent.change(noteDraft, { target: { value: "Keep this improvement draft." } })
    await waitFor(() =>
      expect(
        bridge.messages().findLast((data) => data.selectionShortcut !== undefined)
          ?.selectionShortcut,
      ).toBe(false),
    )
    fireEvent.click(commentsToggle())
    expect(noteComposer).toBeVisible()
    expect(noteDraft).toHaveValue("Keep this improvement draft.")
    expect(screen.getByRole("button", { name: commentsCopy.commentMenuLabel })).toBeDisabled()
    view.unmount()
  })

  it("shows one notification for a failed comment save", async () => {
    const { fetch, comment } = reviewFixture()
    const reviewFetch = fetch.getMockImplementation()!
    fetch.mockImplementation(async (path, options) =>
      path === "/api/hub/comments" && options?.method === "POST"
        ? Response.json({ error: "Hub is temporarily unavailable." }, { status: 503 })
        : reviewFetch(path, options),
    )
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: "http://localhost:4321/",
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    await screen.findByRole("button", { name: /^Comments, 1/ })
    const bridge = previewBridge()
    fireEvent.click(screen.getByRole("button", { name: commentsCopy.commentMenuLabel }))
    fireEvent.click(screen.getByRole("menuitem", { name: commentsCopy.commentMenuLabel }))
    bridge.ready()
    const nonce = bridge.resolveNonce("#comment-target")
    await waitFor(() =>
      expect(bridge.post).toHaveBeenCalledWith(
        { type: "replica:canvas:select", nonce, mode: "comment" },
        "http://localhost:4321",
      ),
    )
    bridge.receive(nonce, { type: "replica:canvas:selected", anchor: comment.anchor })
    const composer = screen.getByRole("dialog", { name: commentsCopy.composerHeading })
    fireEvent.change(within(composer).getByRole("textbox", { name: commentsCopy.composerLabel }), {
      target: { value: "Keep this comment draft." },
    })
    fireEvent.click(within(composer).getByRole("button", { name: commentsCopy.submitLabel }))
    const notifications = await screen.findByRole("region", { name: "Comment notifications" })
    await waitFor(() =>
      expect(within(notifications).getByRole("alert")).toHaveTextContent(
        `${commentsCopy.createErrorLabel} Hub is temporarily unavailable.`,
      ),
    )
    fireEvent.click(within(notifications).getByRole("button", { name: "Dismiss notification" }))
    expect(screen.queryByRole("region", { name: "Comment notifications" })).not.toBeInTheDocument()
    expect(within(composer).getByRole("textbox", { name: commentsCopy.composerLabel })).toHaveValue(
      "Keep this comment draft.",
    )
    view.unmount()
  })

  it("starts every load with Pick & polish closed and selection off", async () => {
    reviewFixture()
    const config = {
      name: "Demo",
      prototypeUrl: "http://localhost:4321/",
      token: "local",
      pickAndPolish: true,
    }
    for (let load = 0; load < 2; load++) {
      const view = render(<App config={config} />)
      const notes = await screen.findByRole("button", { name: notesCopy.openNotes(1) })
      expect(notes).toHaveAttribute("aria-expanded", "false")
      expect(screen.getByRole("button", { name: notesCopy.annotate })).toHaveAttribute(
        "aria-pressed",
        "false",
      )
      expect(screen.queryByRole("complementary", { name: notesCopy.notes })).toBeNull()
      expect(await screen.findByRole("button", { name: /^Comments, 1/ })).toBeVisible()
      if (load === 0) {
        fireEvent.click(notes)
        expect(await screen.findByRole("complementary", { name: notesCopy.notes })).toBeVisible()
      }
      view.unmount()
    }
  })

  it("toggles Pick & polish selection with S outside typing, overlays and comment drafts", async () => {
    const { comment } = reviewFixture()
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: "http://localhost:4321/",
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    await screen.findByRole("button", { name: notesCopy.openNotes(1) })
    const picker = screen.getByRole("button", { name: notesCopy.annotate })
    expect(picker).toHaveAttribute("aria-keyshortcuts", "S")
    const bridge = previewBridge()
    function improvementSelect() {
      return bridge
        .messages()
        .filter((data) => data.type === "replica:canvas:select" && data.mode === "improvement")
    }
    await waitFor(() =>
      expect(bridge.messages().some((data) => data.selectionShortcut === true)).toBe(true),
    )

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Prototype address" }), { key: "s" })
    for (const role of ["menu", "dialog"]) {
      const overlay = document.createElement("div")
      overlay.setAttribute("role", role)
      document.body.append(overlay)
      fireEvent.keyDown(window, { key: "s" })
      overlay.remove()
    }
    expect(picker).toHaveAttribute("aria-pressed", "false")

    fireEvent.keyDown(window, { key: "s" })
    bridge.ready()
    await waitFor(() => expect(improvementSelect()).not.toEqual([]))
    expect(screen.getByRole("button", { name: notesCopy.cancelSelection })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    fireEvent.keyDown(window, { key: "S" })
    expect(screen.getByRole("button", { name: notesCopy.annotate })).toHaveAttribute(
      "aria-pressed",
      "false",
    )

    const nonce = bridge.messages().findLast((data) => data.selectionShortcut === true)!.nonce
    bridge.receive(nonce, { type: "replica:canvas:selection-toggle-requested" })
    expect(screen.getByRole("button", { name: notesCopy.annotate })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
    Object.defineProperty(navigator, "userActivation", {
      configurable: true,
      value: { isActive: true },
    })
    bridge.frame.focus()
    bridge.receive(nonce, { type: "replica:canvas:selection-toggle-requested" })
    expect(await screen.findByRole("button", { name: notesCopy.cancelSelection })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    fireEvent.keyDown(window, { key: "s" })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: notesCopy.annotate })).toHaveAttribute(
        "aria-pressed",
        "false",
      ),
    )

    fireEvent.click(screen.getByRole("button", { name: commentsCopy.commentMenuLabel }))
    fireEvent.click(screen.getByRole("menuitem", { name: commentsCopy.commentMenuLabel }))
    bridge.ready()
    const commentNonce = bridge.resolveNonce("#comment-target")
    await waitFor(() =>
      expect(bridge.post).toHaveBeenCalledWith(
        { type: "replica:canvas:select", nonce: commentNonce, mode: "comment" },
        "http://localhost:4321",
      ),
    )
    bridge.receive(commentNonce, { type: "replica:canvas:selected", anchor: comment.anchor })
    const draft = within(
      screen.getByRole("dialog", { name: commentsCopy.composerHeading }),
    ).getByRole("textbox", { name: commentsCopy.composerLabel })
    fireEvent.change(draft, { target: { value: "Keep this comment draft." } })
    await waitFor(() =>
      expect(
        bridge.messages().findLast((data) => data.selectionShortcut !== undefined)
          ?.selectionShortcut,
      ).toBe(false),
    )
    bridge.post.mockClear()
    fireEvent.keyDown(window, { key: "s" })
    expect(improvementSelect()).toEqual([])
    expect(draft).toHaveValue("Keep this comment draft.")
    view.unmount()
  })

  it("stops resolving saved notes when switching to an empty Comments list", async () => {
    const { fetch } = reviewFixture()
    const original = fetch.getMockImplementation()!
    fetch.mockImplementation((path, options) =>
      path === "/api/hub/comments"
        ? Promise.resolve(Response.json({ comments: [], hasMore: false, nextCursor: null }))
        : original(path, options),
    )
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: "http://localhost:4321/",
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    const improvements = await screen.findByRole("button", { name: notesCopy.openNotes(1) })
    const bridge = previewBridge()
    fireEvent.click(improvements)
    bridge.ready()
    const noteNonce = bridge.resolveNonce("#note-target")
    bridge.post.mockClear()
    fireEvent.click(await screen.findByRole("button", { name: /^Comments, 0/ }))
    expect(await screen.findByRole("searchbox", { name: commentsCopy.searchLabel })).toBeVisible()
    expect(
      bridge.messages().findLast((data) => data.type === "replica:canvas:resolve"),
    ).toMatchObject({ nonce: noteNonce, anchors: [] })
    view.unmount()
  })

  it("cancels a pending improvement source capture with S", async () => {
    const { fetch } = reviewFixture()
    const original = fetch.getMockImplementation()!
    let completeCapture!: (response: Response) => void
    fetch.mockImplementation((path, options) =>
      path === "/api/improvement-notes/capture"
        ? new Promise<Response>((resolve) => {
            completeCapture = resolve
          })
        : original(path, options),
    )
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: "http://localhost:4321/",
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    await screen.findByRole("button", { name: /^Comments, 1/ })
    await screen.findByRole("button", { name: notesCopy.openNotes(1) })
    const bridge = previewBridge()
    const picker = screen.getByRole("button", { name: notesCopy.annotate })
    function selects() {
      return bridge
        .messages()
        .filter((data) => data.type === "replica:canvas:select" && data.mode === "improvement")
    }
    fireEvent.keyDown(window, { key: "s" })
    bridge.ready()
    await waitFor(() => expect(completeCapture).toBeTypeOf("function"))
    expect(picker).toHaveAttribute("aria-pressed", "true")
    expect(picker).toBeEnabled()
    expect(commentsToggle()).toBeDisabled()
    await waitFor(() => expect(selects()).not.toEqual([]))

    fireEvent.keyDown(window, { key: "s" })
    expect(screen.getByRole("button", { name: notesCopy.annotate })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
    expect(commentsToggle()).toBeEnabled()
    const selectsBeforeCapture = selects().length
    act(() => {
      completeCapture(Response.json({ error: "Late capture failed." }, { status: 409 }))
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.getByRole("button", { name: notesCopy.annotate })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
    expect(selects()).toHaveLength(selectsBeforeCapture)
    expect(screen.queryByText(/Late capture failed/)).not.toBeInTheDocument()
    view.unmount()
  })

  it("does not let comments cross-start while an improvement source capture is pending", async () => {
    const { fetch } = reviewFixture()
    const original = fetch.getMockImplementation()!
    let completeCapture!: (response: Response) => void
    fetch.mockImplementation((path, options) =>
      path === "/api/improvement-notes/capture"
        ? new Promise<Response>((resolve) => {
            completeCapture = resolve
          })
        : original(path, options),
    )
    const view = render(
      <App
        config={{
          name: "Demo",
          prototypeUrl: "http://localhost:4321/",
          token: "local",
          pickAndPolish: true,
        }}
      />,
    )
    await screen.findByRole("button", { name: /^Comments, 1/ })
    await screen.findByRole("button", { name: notesCopy.openNotes(1) })
    const bridge = previewBridge()
    fireEvent.click(screen.getByRole("button", { name: notesCopy.annotate }))
    bridge.ready()
    await waitFor(() => expect(completeCapture).toBeTypeOf("function"))
    expect(commentsToggle()).toBeDisabled()
    const addComment = screen.getByRole("button", { name: commentsCopy.commentMenuLabel })
    expect(addComment).toBeDisabled()
    fireEvent.click(commentsToggle())
    fireEvent.click(addComment)
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("searchbox", { name: commentsCopy.searchLabel }),
    ).not.toBeInTheDocument()
    act(() => {
      completeCapture(Response.json({ identity: "review-notes", sourceId: "selected-source" }))
    })
    await waitFor(() =>
      expect(bridge.post).toHaveBeenCalledWith(
        {
          type: "replica:canvas:select",
          nonce: bridge.resolveNonce("#note-target"),
          mode: "improvement",
        },
        "http://localhost:4321",
      ),
    )
    const modes = bridge
      .messages()
      .filter((data) => data.type === "replica:canvas:select")
      .map((data) => data.mode)
    expect(new Set(modes)).toEqual(new Set(["improvement"]))
    view.unmount()
  })
})
