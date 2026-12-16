import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { createRef } from "react"
import { describe, expect, it, vi } from "vitest"

import { CanvasThemeProvider as ThemeProvider } from "@components/canvas-theme-provider"

import { shareCopy } from "@hooks/use-canvas-share-links/en"
import type { SharingState } from "@hooks/use-canvas-share-links/types"
import { importedPrototype } from "@utils/resolve-prototype-publication/fixtures"

import { ShareLinksPage } from "."

const hubOrigin = "https://hub.example.com"
const readerOrigin = "https://reader.example"
const shareId = "12345678-1234-4234-8234-123456789abc"
const state: SharingState = {
  open: true,
  context: {
    target: "test",
    hubOrigin,
    repository: "github/prototype",
    branch: "prototype/welcome",
    prototype: { ...importedPrototype, canManageShareLinks: true },
  },
  links: [
    {
      id: shareId,
      label: "Review",
      buildNumber: 2,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      url: `${hubOrigin}/shared/${shareId}`,
      createdAt: "2026-10-05T07:00:00Z",
      createdBy: { login: "octocat", name: null },
      hasPassword: false,
      viewerCanRevoke: true,
      status: "active",
    },
  ],
  loading: false,
  busy: false,
  stale: false,
  error: "",
  notice: "",
  created: null,
}

const readerContext = {
  ...state.context!,
  prototype: { ...state.context!.prototype, publicShareOrigin: readerOrigin },
}

function fixture(display = state, extra: Partial<Parameters<typeof ShareLinksPage>[0]> = {}) {
  const props = {
    state: display,
    shareButtonRef: createRef<HTMLButtonElement>(),
    onClose: vi.fn(),
    onRefresh: vi.fn(),
    onCreate: vi.fn(() => Promise.resolve(true)),
    onDelete: vi.fn(() => Promise.resolve(true)),
    onOpen: vi.fn(),
    onAuthorize: vi.fn(),
    ...extra,
  }
  const view = render(
    <ThemeProvider colorMode="light">
      <ShareLinksPage {...props} />
    </ThemeProvider>,
  )
  return { ...view, props }
}

describe("ShareLinksPage()", () => {
  it("explains signed-out access and excludes local changes before creation", () => {
    fixture()
    expect(screen.getByText(shareCopy.warning)).toHaveTextContent(
      "Anyone with a link can view the build without signing in",
    )
    expect(screen.getByText(shareCopy.warning)).toHaveTextContent(
      "Local and uncommitted changes are not included.",
    )
    expect(screen.getByRole("button", { name: shareCopy.create })).toBeInTheDocument()
  })

  it.each<[string[], string]>([
    [["one_day", "seven_days"], "seven_days"],
    [["one_day"], "one_day"],
  ])("uses the deployment expiry choices %j and a permitted default", async (options, selected) => {
    const f = fixture({
      ...state,
      context: {
        ...state.context!,
        prototype: {
          ...state.context!.prototype,
          shareLinkExpirationOptions: options,
        },
      },
    })
    const expiry = screen.getByRole("combobox", { name: shareCopy.expiry })
    expect(
      within(expiry)
        .getAllByRole("option")
        .map((option) => option.getAttribute("value")),
    ).toEqual(options)
    expect(screen.getByRole("combobox", { name: shareCopy.expiry })).toHaveValue(selected)
    fireEvent.change(screen.getByRole("textbox", { name: "Label" }), {
      target: { value: "Bounded review" },
    })
    fireEvent.click(screen.getByRole("button", { name: shareCopy.create }))
    await waitFor(() =>
      expect(f.props.onCreate).toHaveBeenCalledExactlyOnceWith(
        "Bounded review",
        selected,
        state.context!.prototype.build!.number,
      ),
    )
  })

  it("replaces a selected never expiry when a refreshed context disallows it", () => {
    const f = fixture()
    fireEvent.change(screen.getByRole("combobox", { name: shareCopy.expiry }), {
      target: { value: "never" },
    })
    expect(screen.getByRole("combobox", { name: shareCopy.expiry })).toHaveValue("never")
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          state={{
            ...state,
            context: {
              ...state.context!,
              prototype: {
                ...state.context!.prototype,
                shareLinkExpirationOptions: ["one_day", "seven_days"],
              },
            },
          }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole("combobox", { name: shareCopy.expiry })).toHaveValue("seven_days")
    expect(screen.queryByRole("option", { name: "Never" })).not.toBeInTheDocument()
  })

  it.each(["context", "denial"])(
    "keeps the internal link but hides public links when deployment sharing is disabled by %s",
    (source) => {
      const rememberedId = "12345678-1234-4234-8234-123456789def"
      fixture({
        ...state,
        stale: true,
        created: {
          ...state.links[0]!,
          id: rememberedId,
          url: `${hubOrigin}/shared/${rememberedId}`,
          label: "Remembered public link",
        },
        sharingDisabled: source === "denial",
        context: {
          ...state.context!,
          prototype: {
            ...state.context!.prototype,
            publicSharingEnabled: source === "context" ? false : true,
          },
        },
      })
      expect(screen.getByRole("textbox", { name: shareCopy.internal })).toHaveValue(
        state.context!.prototype.build!.url,
      )
      expect(screen.getByRole("link", { name: shareCopy.internalOpen })).toBeInTheDocument()
      expect(screen.getByText(shareCopy.disabled)).toBeInTheDocument()
      expect(screen.queryByRole("textbox", { name: "Label" })).not.toBeInTheDocument()
      expect(
        screen.queryByRole("textbox", { name: "Review, Build #2 URL" }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("textbox", { name: "Remembered public link" }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Open Review, Build #2" }),
      ).not.toBeInTheDocument()
    },
  )

  it("mutes older-Build link titles without muting current or newer Build links", () => {
    const currentId = "12345678-1234-4234-8234-123456789def"
    const newerId = "12345678-1234-4234-8234-123456789fed"
    const f = fixture({
      ...state,
      context: {
        ...state.context!,
        prototype: {
          ...state.context!.prototype,
          build: { ...state.context!.prototype.build!, number: 2 },
        },
      },
      links: [
        { ...state.links[0]!, buildNumber: 1, label: "Older review" },
        {
          ...state.links[0]!,
          id: currentId,
          url: `${hubOrigin}/shared/${currentId}`,
          buildNumber: 2,
          label: "Current review",
        },
        {
          ...state.links[0]!,
          id: newerId,
          url: `${hubOrigin}/shared/${newerId}`,
          buildNumber: 3,
          label: "Newer review",
        },
      ],
    })
    expect(screen.getByRole("heading", { name: "Older review" }).closest("li")).toHaveClass(
      "canvas-share-link--older-build",
    )
    for (const name of ["Current review", "Newer review"]) {
      expect(screen.getByRole("heading", { name }).closest("li")).not.toHaveClass(
        "canvas-share-link--older-build",
      )
    }
    expect(screen.getByRole("button", { name: "Open Older review, Build #1" })).toBeEnabled()
    expect(f.props.onOpen).not.toHaveBeenCalled()
  })

  it("makes created-link Build labels bold without inventing details for real links", () => {
    fixture()
    expect(screen.getByText("Build 2", { selector: "strong" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Build 2" })).not.toBeInTheDocument()
    expect(screen.queryByText(/^Commit:/)).not.toBeInTheDocument()
  })

  it("offers hover and keyboard-focus details only when presentation metadata is provided", async () => {
    const f = fixture()
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          buildDetails={{
            2: {
              commitSha: "b".repeat(40),
              author: "octocat",
              publishedAt: "2026-10-04T08:00:00Z",
            },
          }}
        />
      </ThemeProvider>,
    )
    const build = screen.getByRole("button", { name: "Build 2" })
    const tooltip = document.getElementById(build.getAttribute("aria-describedby")!)!
    expect(build.querySelector("strong")).toHaveTextContent("Build 2")
    expect(build).toHaveAccessibleDescription(
      /Commit: bbbbbbb\s+Committed by: @octocat\s+Published:/,
    )
    fireEvent.mouseEnter(build)
    await waitFor(() => expect(tooltip.matches(":popover-open")).toBe(true))
    fireEvent.mouseLeave(build)
    await waitFor(() => expect(tooltip.matches(":popover-open")).toBe(false))
    fireEvent.keyDown(document, { key: "Tab", code: "Tab" })
    act(() => build.focus())
    await waitFor(() => expect(tooltip.matches(":popover-open")).toBe(true))
    expect(tooltip).toHaveTextContent("Published:")
    expect(f.props.onOpen).not.toHaveBeenCalled()
    expect(f.props.onCreate).not.toHaveBeenCalled()
  })

  it("uses matching icon-only Open controls after the internal and public URLs", () => {
    const f = fixture({ ...state, links: [{ ...state.links[0]!, viewerCanRevoke: false }] })
    const internal = screen.getByRole("link", { name: shareCopy.internalOpen })
    const publicOpen = screen.getByRole("button", { name: "Open Review, Build #2" })
    for (const control of [internal, publicOpen]) {
      expect(control).toHaveAccessibleDescription(control.getAttribute("aria-label")!)
      expect(control.textContent).toBe("")
    }
    expect(internal).toHaveAttribute("href", state.context!.prototype.build!.url)
    expect(internal).toHaveAttribute("target", "_blank")
    expect(internal).toHaveAttribute("rel", "noopener")
    fireEvent.click(publicOpen)
    expect(f.props.onOpen).toHaveBeenCalledExactlyOnceWith(shareId)
    const remove = screen.queryByRole("button", { name: "Delete Review, Build #2" })
    if (remove) {
      expect(remove).toBeDisabled()
      expect(remove).toHaveAccessibleDescription("Delete Review, Build #2")
    }
  })

  it.each([
    { name: "pending", status: "pending", message: shareCopy.status.pending },
    { name: "updating", status: "updating", message: shareCopy.status.updating },
    { name: "failed", status: "failed", message: shareCopy.status.failed },
    { name: "revoking", status: "revoking", message: shareCopy.status.revoking },
    { name: "missing URL", status: "active", message: shareCopy.urlUnavailable },
  ] as const)(
    "shows the $name state without copy or open, while preserving permitted deletion",
    ({ status, message }) => {
      const source = state.links[0]!
      const link = {
        ...source,
        status,
        url: status === "active" ? null : `${readerOrigin}/s/${source.id}`,
        viewerCanRevoke: status !== "revoking",
      }
      fixture({
        ...state,
        context: status === "active" ? state.context : readerContext,
        links: [link],
      })
      const row = within(screen.getByRole("heading", { name: link.label }).closest("li")!)
      expect(row.getByRole("status")).toHaveTextContent(message)
      expect(row.queryByRole("textbox")).not.toBeInTheDocument()
      expect(row.queryByRole("button", { name: /^Copy / })).not.toBeInTheDocument()
      const open = row.queryByRole("button", { name: shareCopy.open(link.label, link.buildNumber) })
      if (open) expect(open).toBeDisabled()
      const remove = row.queryByRole("button", {
        name: shareCopy.delete(link.label, link.buildNumber),
      })
      if (link.viewerCanRevoke) expect(remove).toBeEnabled()
      else if (remove) expect(remove).toBeDisabled()
    },
  )

  it.each([false, undefined])(
    "offers internal review without public-sharing permission %s",
    async (permission) => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      vi.stubGlobal("navigator", { clipboard: { writeText } })
      const f = fixture({
        ...state,
        context: {
          ...state.context!,
          prototype: {
            ...state.context!.prototype,
            canEdit: false,
            canManageShareLinks: permission,
          },
        },
      })
      const url = state.context!.prototype.build!.url
      expect(screen.getByRole("heading", { name: shareCopy.title })).toBeInTheDocument()
      expect(screen.getByRole("textbox", { name: shareCopy.internal })).toHaveValue(url)
      expect(screen.getByText(shareCopy.internalDescription)).toBeInTheDocument()
      expect(screen.getByRole("link", { name: shareCopy.internalOpen })).toHaveAttribute(
        "href",
        url,
      )
      fireEvent.click(screen.getByRole("button", { name: shareCopy.internalCopy }))
      await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(url))
      expect(screen.queryByRole("textbox", { name: "Label" })).not.toBeInTheDocument()
      expect(
        screen.queryByRole("textbox", { name: "Review, Build #2 URL" }),
      ).not.toBeInTheDocument()
      expect(f.props.onCreate).not.toHaveBeenCalled()
    },
  )

  it.each(["", "javascript:alert(1)", "https://another-hub.example.com/builds/1"])(
    "does not invent or expose an internal link for invalid URL %s",
    (url) => {
      fixture({
        ...state,
        context: {
          ...state.context!,
          prototype: {
            ...state.context!.prototype,
            build: { ...state.context!.prototype.build!, url },
          },
        },
      })
      expect(screen.getByText(shareCopy.internalUnavailable)).toBeInTheDocument()
      expect(screen.queryByRole("textbox", { name: shareCopy.internal })).not.toBeInTheDocument()
      expect(screen.queryByRole("link", { name: shareCopy.internalOpen })).not.toBeInTheDocument()
    },
  )

  it("decorates internal, public and recovery URLs consistently without changing stored links", async () => {
    const f = fixture()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    const query = "rc.page.title=%22Configured%22"
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          controlSettings={{ included: true, query, onChange: vi.fn() }}
        />
      </ThemeProvider>,
    )
    const link = state.links[0]!
    expect(screen.getByRole("textbox", { name: "Review, Build #2 URL" })).toHaveValue(
      `${link.url}?${query}`,
    )
    fireEvent.click(screen.getByRole("button", { name: "Open Review, Build #2" }))
    expect(f.props.onOpen).toHaveBeenCalledExactlyOnceWith(shareId, query)
    expect(state.links[0]!.url).toBe(link.url)
    const internalUrl = new URL(state.context!.prototype.build!.url)
    internalUrl.searchParams.set("rc.page.title", '"Configured"')
    expect(screen.getByRole("textbox", { name: shareCopy.internal })).toHaveValue(
      internalUrl.toString(),
    )
    expect(screen.getByRole("link", { name: shareCopy.internalOpen })).toHaveAttribute(
      "href",
      internalUrl.toString(),
    )
    fireEvent.click(screen.getByRole("button", { name: shareCopy.internalCopy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(internalUrl.toString()))
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          state={{ ...state, links: [], created: link, stale: true }}
          controlSettings={{ included: true, query, onChange: vi.fn() }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole("textbox", { name: "Review" })).toHaveValue(`${link.url}?${query}`)
  })

  it("copies and opens a hosted reader URL without control settings, including recovery", async () => {
    const link = { ...state.links[0]!, url: `${readerOrigin}/s/${shareId}` }
    const display = { ...state, context: readerContext, links: [link] }
    const f = fixture(display)
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    const controlSettings = {
      included: true,
      query: "rc.page.title=%22Configured%22",
      onChange: vi.fn(),
    }
    const note = /(?:export|reader).*settings|settings.*(?:export|reader)/i
    expect(screen.queryByText(note)).not.toBeInTheDocument()
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage {...f.props} controlSettings={controlSettings} />
      </ThemeProvider>,
    )
    expect(screen.getByRole("checkbox", { name: shareCopy.includeControlSettings })).toBeChecked()
    expect(screen.getByText(note)).toBeVisible()
    expect(screen.getByRole("textbox", { name: "Review, Build #2 URL" })).toHaveValue(link.url)
    fireEvent.click(screen.getByRole("button", { name: "Copy Review, Build #2" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(link.url))
    fireEvent.click(screen.getByRole("button", { name: "Open Review, Build #2" }))
    expect(f.props.onOpen).toHaveBeenCalledExactlyOnceWith(link.id)

    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          state={{ ...display, links: [], created: link, stale: true, error: "Hub unavailable." }}
          controlSettings={controlSettings}
        />
      </ThemeProvider>,
    )
    expect(screen.getByText(note)).toBeVisible()
    expect(screen.getByRole("textbox", { name: link.label })).toHaveValue(link.url)
    fireEvent.click(screen.getByRole("button", { name: "Copy Review, Build #2" }))
    await waitFor(() => expect(writeText).toHaveBeenNthCalledWith(2, link.url))
  })

  it("links to the latest successful Build and remembers the full screen preview choice", () => {
    const onChange = vi.fn()
    const pinned = {
      ...state,
      context: {
        ...state.context!,
        prototype: {
          ...state.context!.prototype,
          build: { ...state.context!.prototype.build!, url: `${hubOrigin}/prototypes/1?build=7` },
        },
      },
    }
    const { rerender, props } = fixture(pinned, {
      previewPreference: { fullScreenPreview: true, error: "", onChange },
    })
    expect(screen.getByRole("textbox", { name: shareCopy.internal })).toHaveValue(
      `${hubOrigin}/prototypes/1?view=minimized`,
    )
    fireEvent.click(screen.getByRole("checkbox", { name: shareCopy.fullScreenPreview }))
    expect(onChange).toHaveBeenCalledWith(false)

    rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...props}
          previewPreference={{ fullScreenPreview: false, error: "Could not save.", onChange }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole("textbox", { name: shareCopy.internal })).toHaveValue(
      `${hubOrigin}/prototypes/1`,
    )
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save.")
  })

  it("does not expose a plain link as a successful configured share when encoding fails", () => {
    const f = fixture()
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          controlSettings={{
            included: true,
            query: "",
            blocked: true,
            error: "Settings exceed 8 KB.",
            onChange: vi.fn(),
          }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole("alert")).toHaveTextContent("Settings exceed 8 KB.")
    expect(screen.queryByRole("button", { name: "Open Review, Build #2" })).not.toBeInTheDocument()
    expect(screen.queryByRole("textbox", { name: shareCopy.internal })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: shareCopy.internalCopy })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: shareCopy.internalOpen })).not.toBeInTheDocument()
  })

  it("disables the checkbox while its preference is being saved", () => {
    const f = fixture()
    const onChange = vi.fn()
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          controlSettings={{ included: true, pending: true, onChange }}
        />
      </ThemeProvider>,
    )
    const checkbox = screen.getByRole("checkbox", { name: shareCopy.includeControlSettings })
    expect(checkbox).toBeDisabled()
    checkbox.click()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("keeps the settings opt-in below the page heading and above both sharing sections", () => {
    const f = fixture()
    expect(
      screen.queryByRole("checkbox", { name: shareCopy.includeControlSettings }),
    ).not.toBeInTheDocument()
    const onChange = vi.fn()
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          currentCommit={"b".repeat(40)}
          controlSettings={{ included: true, onChange }}
        />
      </ThemeProvider>,
    )
    const checkbox = screen.getByRole("checkbox", { name: shareCopy.includeControlSettings })
    expect(screen.getByRole("alert")).toHaveTextContent(shareCopy.controlSettingsWarning)
    const form = screen.getByRole("textbox", { name: "Label" }).closest("form")!
    expect(form).not.toContainElement(checkbox)
    const heading = screen.getByRole("heading", { name: shareCopy.title })
    expect(heading.compareDocumentPosition(checkbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    const internalHeading = screen.getByRole("heading", { name: shareCopy.internal })
    expect(
      checkbox.compareDocumentPosition(internalHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(f.container.querySelector('[data-component="PageHeader.Description"]')).toBeNull()
    fireEvent.click(checkbox)
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(f.props.onCreate).not.toHaveBeenCalled()
    expect(f.props.onOpen).not.toHaveBeenCalled()

    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          currentCommit={state.context!.prototype.build!.commitSha}
          controlSettings={{ included: true, onChange }}
        />
      </ThemeProvider>,
    )
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it.each(["reader", "sharing disabled"])(
    "keeps internal settings available for %s and removes them when unchecked",
    (mode) => {
      const f = fixture({
        ...state,
        context: {
          ...state.context!,
          prototype: {
            ...state.context!.prototype,
            canManageShareLinks: mode !== "reader",
            publicSharingEnabled: mode !== "sharing disabled",
          },
        },
      })
      const onChange = vi.fn()
      const query = "rc.page.enabled=false"
      for (const included of [true, false]) {
        f.rerender(
          <ThemeProvider colorMode="light">
            <ShareLinksPage {...f.props} controlSettings={{ included, query, onChange }} />
          </ThemeProvider>,
        )
        const url = new URL(state.context!.prototype.build!.url)
        if (included) url.searchParams.set("rc.page.enabled", "false")
        expect(screen.getByRole("textbox", { name: shareCopy.internal })).toHaveValue(
          url.toString(),
        )
        expect(screen.getByRole("link", { name: shareCopy.internalOpen })).toHaveAttribute(
          "href",
          url.toString(),
        )
        const checkbox = screen.getByRole("checkbox", { name: shareCopy.includeControlSettings })
        expect(checkbox).toBeEnabled()
        fireEvent.click(checkbox)
        expect(onChange).toHaveBeenLastCalledWith(!included)
        expect(screen.queryByRole("textbox", { name: "Label" })).not.toBeInTheDocument()
      }
    },
  )

  it("warns for uncommitted changes but not an unknown commit with no confirmed local changes", () => {
    const f = fixture()
    const settings = { included: true, onChange: vi.fn() }
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          currentCommit={state.context!.prototype.build!.commitSha}
          hasLocalChanges
          controlSettings={settings}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole("alert")).toHaveTextContent(shareCopy.controlSettingsWarning)
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage {...f.props} controlSettings={settings} />
      </ThemeProvider>,
    )
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("offers explicit GitHub verification without creating a link or opening a browser on mount", () => {
    const f = fixture({
      ...state,
      stale: true,
      error: "Fresh GitHub authorization is required. No changes were made.",
      authorization: {
        url: "https://hub.example.com/authorization/example",
        expiresAt: "2026-10-05T23:00:00Z",
      },
    })
    expect(f.props.onCreate).not.toHaveBeenCalled()
    expect(f.props.onAuthorize).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Create share link" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Verify with GitHub" }))
    expect(f.props.onAuthorize).toHaveBeenCalledOnce()
    expect(f.props.onCreate).not.toHaveBeenCalled()
  })

  it("shows a created URL recovery field only after loading fails and the URL is absent from the list", () => {
    const created = state.links[0]
    if (!created) throw new Error("The fixture requires a share link.")
    const f = fixture({ ...state, created, stale: true, loading: true })
    expect(screen.queryByRole("textbox", { name: created.label })).not.toBeInTheDocument()
    for (const display of [
      { ...state, created, stale: true, error: "Hub unavailable." },
      { ...state, created, links: [], stale: true, loading: true },
      { ...state, created, links: [] },
      {
        ...state,
        created: { ...created, status: "pending" as const },
        links: [],
        stale: true,
        error: "Hub unavailable.",
      },
    ]) {
      f.rerender(
        <ThemeProvider colorMode="light">
          <ShareLinksPage {...f.props} state={display} />
        </ThemeProvider>,
      )
      expect(screen.queryByRole("textbox", { name: created.label })).not.toBeInTheDocument()
    }
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          state={{ ...state, created, links: [], stale: true, error: "Hub unavailable." }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole("textbox", { name: created.label })).toHaveValue(created.url)
  })

  it("explains public access, displays the creation Build separately from older link Builds, and makes no mutation on mount", () => {
    const f = fixture()
    expect(screen.getByRole("main", { name: shareCopy.title })).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByText(shareCopy.warning)).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Version" })).toHaveDisplayValue("Build 1 (latest)")
    expect(screen.queryByRole("heading", { name: "Build 1" })).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: shareCopy.internal })).toBeInTheDocument()
    const publicHeading = screen.getByRole("heading", { name: shareCopy.public })
    expect(publicHeading.closest(".canvas-share-public-header")).toContainElement(
      screen.getByText(shareCopy.warning),
    )
    expect(screen.getByText("Build 2").closest(".share-link-item__metadata")).toHaveTextContent(
      /Created by @octocat .*Expires /,
    )
    expect(screen.getByRole("combobox", { name: "Expires after" })).toHaveValue("seven_days")
    expect(screen.getByRole("textbox", { name: "Label" })).toBeRequired()
    expect(screen.queryByText("Required. Up to 100 UTF-8 bytes.")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Load more links" })).not.toBeInTheDocument()
    expect(f.props.onCreate).not.toHaveBeenCalled()
    expect(f.props.onDelete).not.toHaveBeenCalled()
    expect(screen.getByRole("heading", { name: shareCopy.title, level: 2 })).toHaveFocus()
    expect(
      screen
        .getByRole("heading", { name: shareCopy.title, level: 2 })
        .closest(".prototype-workspace__body"),
    ).not.toBeNull()
    expect(
      screen
        .getByRole("button", { name: "Back to preview" })
        .closest('[data-component="PH_Actions"]'),
    ).not.toBeNull()
    expect(
      screen.getByRole("textbox", { name: "Label" }).closest(".share-links__form"),
    ).not.toBeNull()
  })

  it("omits prototype header chrome and uses an accessible icon-only close button", () => {
    const f = fixture()
    expect(f.container.querySelector(".review-shell__header")).toBeNull()
    expect(screen.queryByText("Welcome")).not.toBeInTheDocument()
    expect(screen.queryByText("v1")).not.toBeInTheDocument()
    const close = screen.getByRole("button", { name: "Back to preview" })
    expect(close).not.toHaveTextContent("Back to preview")
    act(() => close.focus())
    expect(close).toHaveFocus()
    fireEvent.click(close)
    expect(f.props.onClose).toHaveBeenCalledOnce()
  })

  it("requires a byte-valid label and an explicit submit, and offers all expiry choices", async () => {
    const f = fixture()
    const label = screen.getByRole("textbox", { name: "Label" })
    fireEvent.change(label, { target: { value: "é".repeat(51) } })
    fireEvent.submit(label.closest("form")!)
    expect(await screen.findByRole("alert")).toHaveTextContent(/100 UTF-8 bytes/)
    expect(f.props.onCreate).not.toHaveBeenCalled()
    fireEvent.change(label, { target: { value: "Review" } })
    fireEvent.change(screen.getByRole("combobox", { name: shareCopy.expiry }), {
      target: { value: "never" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }))
    expect(f.props.onCreate).toHaveBeenCalledExactlyOnceWith(
      "Review",
      "never",
      state.context!.prototype.build!.number,
    )
    expect(
      within(screen.getByRole("combobox", { name: shareCopy.expiry })).getAllByRole("option"),
    ).toHaveLength(4)
  })

  it("shares an older selected Build without changing the internal link", () => {
    const f = fixture({ ...state, context: { ...state.context!, shareableBuilds: [3, 1] } })
    const version = screen.getByRole("combobox", { name: "Version" })
    expect(version).toHaveDisplayValue("Build 3 (latest)")
    const internal = screen.getByRole("link", { name: shareCopy.internalOpen })
    const latest = internal.getAttribute("href")
    expect(latest).not.toContain("build=")
    fireEvent.change(version, { target: { value: "1" } })
    fireEvent.change(screen.getByRole("textbox", { name: "Label" }), {
      target: { value: "Review" },
    })
    fireEvent.click(screen.getByRole("button", { name: shareCopy.create }))
    expect(f.props.onCreate).toHaveBeenCalledExactlyOnceWith("Review", "seven_days", 1)
    expect(internal).toHaveAttribute("href", latest)
  })

  it("does not delete on cancellation and deletes only after confirmation", async () => {
    const f = fixture()
    fireEvent.click(screen.getByRole("button", { name: "Delete Review, Build #2" }))
    // Hub's own dialog follows Hub's theme, unlike the browser's confirm().
    expect(
      screen.getByRole("alertdialog", { name: shareCopy.deletePrompt("Review") }),
    ).toBeVisible()
    fireEvent.click(screen.getAllByRole("button", { name: shareCopy.deleteCancel }).at(-1)!)
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect(f.props.onDelete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Delete Review, Build #2" }))
    fireEvent.click(screen.getByRole("button", { name: shareCopy.deleteConfirm }))
    await waitFor(() => expect(f.props.onDelete).toHaveBeenCalledExactlyOnceWith(shareId))
  })

  it("announces copying and retains a selectable URL on clipboard failure", async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Denied"))
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    fixture()
    fireEvent.click(screen.getByRole("button", { name: "Copy Review, Build #2" }))
    await screen.findByRole("button", { name: "Link copied" })
    expect(screen.getByText("Link copied", { selector: '[aria-live="polite"]' })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Link copied" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not copy/)
    expect(screen.getByRole("textbox", { name: "Review, Build #2 URL" })).toHaveAttribute(
      "readonly",
    )
  })

  it("uses explicit Open and Back without modal dismissal", () => {
    const f = fixture()
    fireEvent.click(screen.getByRole("button", { name: "Open Review, Build #2" }))
    expect(f.props.onOpen).toHaveBeenCalledExactlyOnceWith(shareId)
    fireEvent.keyDown(screen.getByRole("main"), { key: "Escape" })
    expect(f.props.onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Back to preview" }))
    expect(f.props.onClose).toHaveBeenCalledOnce()
  })

  it("keeps the internal link even when the published Builds cannot be shared externally", () => {
    fixture({
      ...state,
      context: { ...state.context!, shareableBuilds: [] },
    })

    expect(screen.getByRole("link", { name: shareCopy.internalOpen })).toBeInTheDocument()
    expect(screen.getByText(shareCopy.noShareableBuild)).toBeInTheDocument()
    expect(screen.queryByRole("combobox", { name: "Version" })).not.toBeInTheDocument()
  })

  it("distinguishes no Build and insufficient permission from an empty list", () => {
    const f = fixture({
      ...state,
      links: [],
      context: {
        ...state.context!,
        prototype: {
          ...importedPrototype,
          published: false,
          build: null,
          canManageShareLinks: true,
        },
      },
    })
    expect(screen.getByText(shareCopy.noBuild)).toBeInTheDocument()
    expect(screen.getByText(shareCopy.empty)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create share link" })).not.toBeInTheDocument()
    f.rerender(
      <ThemeProvider colorMode="light">
        <ShareLinksPage
          {...f.props}
          state={{
            ...state,
            context: {
              ...state.context!,
              prototype: { ...importedPrototype, canManageShareLinks: false },
            },
          }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByText(shareCopy.denied)).toBeInTheDocument()
    expect(screen.queryByText("Review")).not.toBeInTheDocument()
  })

  it("disables creation/open/deletion during stale or busy states and does not claim an empty success", () => {
    const f = fixture({ ...state, links: [], stale: true, error: "Hub unavailable." })
    expect(screen.getByRole("button", { name: "Create share link" })).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("Hub unavailable.")
    expect(screen.queryByText(shareCopy.empty)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Refresh links" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Refresh links" }))
    expect(f.props.onRefresh).toHaveBeenCalledOnce()
    expect(f.props.onCreate).not.toHaveBeenCalled()
  })
})
