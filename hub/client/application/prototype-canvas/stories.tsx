import { useEffect, useState } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor, within } from "storybook/test"
import { z } from "zod"

import { App } from "."
import { publicationExamples } from "@utils/resolve-prototype-publication/fixtures"
import { repliedReviewThread } from "@/storybook/fixtures/review/comments"
import type { ShareLink } from "@hooks/use-canvas-share-links/types"
import type { HubStatus, PrototypeState, PublishPreparation } from "@utils/prototype-canvas/types"
import type { ReviewComment } from "@utils/review-comment/types"
import type { Note } from "@features/prototype-canvas-improvement-notes/types"
import { REVIEW_ANCHOR_SCHEMA } from "@utils/review-anchor/schemas"

import "./stories.css"

function PublicationDemo({
  scenario,
  prototypeUrl,
  withShareLinks = false,
  withComments = false,
  withPickAndPolish = false,
  withPendingFix = false,
  feedbackReview,
}: {
  scenario: string
  prototypeUrl: string
  withShareLinks?: boolean
  withComments?: boolean
  withPickAndPolish?: boolean
  withPendingFix?: boolean
  feedbackReview?: "available" | "requesting" | "failed"
}) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const fixture = publicationExamples[scenario]
    if (!fixture) throw new Error(`Unknown publication example: ${scenario}`)
    let state: PrototypeState | null = structuredClone(fixture.state)
    let hub: HubStatus | null = structuredClone(fixture.hub)
    if (feedbackReview && hub) {
      hub.repositoryAuthorized = true
      hub.reviewConnectionId = "storybook-feedback-review-connection"
    }
    let remember = false
    if (withShareLinks && hub?.prototype)
      hub.prototype = {
        ...hub.prototype,
        publicSharingEnabled: true,
        canManageShareLinks: true,
        shareLinkExpirationOptions: ["one_day", "seven_days"],
      }
    if (withComments && hub?.prototype?.build)
      hub.prototype = {
        ...hub.prototype,
        build: {
          ...hub.prototype.build,
          number: 2,
          url: "https://hub.example.com/repositories/2001/prototypes/1?build=2",
        },
      }
    let comments: ReviewComment[] = withComments
      ? [
          repliedReviewThread.root,
          ...repliedReviewThread.replies,
          {
            ...repliedReviewThread.root,
            id: 3,
            buildNumber: 2,
            buildPath: "/repositories/2001/prototypes/1?build=2",
            body: "The updated button spacing looks good.",
            author: repliedReviewThread.replies[0]!.author,
            viewerLastSeenActivityVersion: 2,
          },
          {
            ...repliedReviewThread.root,
            id: 4,
            buildNumber: 2,
            buildPath: "/repositories/2001/prototypes/1?build=2",
            body: "Can we keep the heading aligned?",
          },
          {
            ...repliedReviewThread.replies[0]!,
            id: 5,
            rootId: 4,
            body: "I checked the narrow layout.",
          },
          {
            ...repliedReviewThread.replies[0]!,
            id: 6,
            rootId: 4,
            body: "Thanks, the heading now stays aligned.",
            author: repliedReviewThread.root.author,
          },
        ]
      : []
    let nextId = 1
    function demoShareLink(label: string, buildNumber: number, days: number): ShareLink {
      const id = `12345678-1234-4234-8234-${String(nextId++).padStart(12, "0")}`
      return {
        id,
        label,
        buildNumber,
        url: `https://hub.example.com/shared/${id}`,
        expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
        createdAt: new Date().toISOString(),
        createdBy: { login: "octocat", name: "The Octocat" },
        hasPassword: false,
        status: "active",
        viewerCanRevoke: true,
      }
    }
    let links = ["Usability review", "Design review"].map((label) => demoShareLink(label, 1, 7))
    const savedNotes: {
      identity: string
      revision: number
      syncError: null
      activeBatch: string | null
      notes: Note[]
    } = {
      identity: "storybook-notes",
      revision: 1,
      syncError: null,
      activeBatch: withPendingFix ? "storybook-running-batch" : null,
      notes: [
        {
          id: 1,
          localId: "storybook-save-action",
          kind: "improvement_note",
          author: "local",
          body: "Keep the save action visible while editing project details.",
          thread: { originalStatus: "open", messages: [] },
          anchor: repliedReviewThread.root.anchor,
          status: "open",
          sync: "local",
          revision: 1,
          route: "/",
          target: "Save",
          selector: "#save",
          rect: { x: 64, y: 180, width: 88, height: 44 },
        },
      ],
    }
    if (withPendingFix)
      savedNotes.notes.push({
        ...savedNotes.notes[0]!,
        id: 2,
        localId: "storybook-running-fix",
        body: "Keep the project heading aligned with the save action.",
        thread: { originalStatus: "sent", messages: [] },
        status: "sent",
        revision: 2,
      })
    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const path = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (!path.startsWith("/api/")) return originalFetch(input, init)
      let data: unknown
      if (path === "/api/state" || path === "/api/refresh") data = state
      else if (path === "/api/hub/status") data = hub
      else if (path === "/api/hub/feedback-review" && init?.method === "POST") {
        if (feedbackReview === "requesting") return new Promise<Response>(() => undefined)
        if (feedbackReview === "failed")
          return new Response(
            JSON.stringify({
              error:
                "The feedback review request may have reached chat. Check this conversation before trying again.",
            }),
            { status: 503, headers: { "Content-Type": "application/json" } },
          )
        data = { requested: true }
      } else if (path === "/api/hub/open" || path === "/api/hub/activity") data = hub
      else if (path === "/api/hub/discovery") data = hub
      else if (
        path === "/api/publish/prepare" &&
        state?.stats.repository &&
        state.stats.branch &&
        state.stats.commitSha
      )
        data = {
          target: {
            repository: state.stats.repository,
            branch: state.stats.branch,
            commitSha: state.stats.commitSha,
            originFingerprint: null,
            pushFingerprint: null,
          },
          workingTree: state.stats.workingTree === "changed" ? "changed" : "clean",
          remember,
        } satisfies PublishPreparation
      else if (path === "/api/publish/preference") {
        const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}")
        if (
          !body ||
          typeof body !== "object" ||
          !("remember" in body) ||
          typeof body.remember !== "boolean"
        )
          throw new Error("Invalid demo publishing preference.")

        remember = body.remember
        data = { remember }
      } else if (path === "/api/agent/next") data = { command: null }
      else if (withShareLinks && path.startsWith("/api/hub/share-links/")) {
        const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}")
        if (!body || typeof body !== "object") throw new Error("Invalid demo sharing input.")
        if (path.endsWith("/context")) {
          data = {
            target: "storybook-share-target",
            hubOrigin: hub?.hubOrigin,
            repository: hub?.repository,
            branch: hub?.branch,
            prototype: hub?.prototype,
          }
        } else if (path.endsWith("/list")) {
          data = { shareLinks: links, hasMore: false, nextCursor: null }
        } else if (path.endsWith("/create") && "label" in body && "expiration" in body) {
          if (typeof body.label !== "string" || !hub?.prototype?.build)
            throw new Error("Invalid demo share creation.")
          const days = body.expiration === "one_day" ? 1 : 7
          const link = demoShareLink(body.label.trim(), hub.prototype.build.number, days)
          links = [link, ...links]
          data = link
        } else if (path.endsWith("/delete") && "id" in body) {
          links = links.filter((link) => link.id !== body.id)
          data = { status: "revoked" }
        } else if (path.endsWith("/open")) {
          data = { opened: true }
        } else throw new Error("Unknown demo sharing action.")
      } else if (path === "/api/publish" && state) {
        state = {
          ...state,
          publishRequest: {
            state: "requested",
            requestedAt: new Date().toISOString(),
            commitSha: state.stats.commitSha,
          },
        }
        data = {
          message:
            "Demo only: Publish would push this branch and wait for its Hub Build. Select another scenario to continue.",
        }
      } else if (path === "/api/hub/prototype" && hub?.prototype) {
        hub = { ...hub, prototype: { ...hub.prototype, registered: true, published: true } }
        data = hub.prototype
      } else if (path === "/api/hub/comments" || path.startsWith("/api/hub/comments?"))
        data = {
          comments: new URL(path, window.location.origin).searchParams.has("local_only")
            ? comments.filter((comment) => comment.kind === "root" && comment.draftRevisionId)
            : comments,
          hasMore: false,
          nextCursor: null,
        }
      else if (withPickAndPolish && path.startsWith("/api/improvement-notes")) {
        const body = z
          .object({
            anchor: REVIEW_ANCHOR_SCHEMA.optional(),
            body: z.string().optional(),
            noteIds: z.array(z.object({ id: z.number(), revision: z.number() })).optional(),
            operation: z.string().optional(),
          })
          .parse(JSON.parse(typeof init?.body === "string" ? init.body : "{}"))
        if (path.endsWith("/capture"))
          data = { identity: savedNotes.identity, sourceId: "storybook-source" }
        else {
          if (
            path === "/api/improvement-notes" &&
            init?.method === "POST" &&
            body.operation === "create"
          ) {
            const anchor = REVIEW_ANCHOR_SCHEMA.parse(body.anchor)
            savedNotes.notes.push({
              ...savedNotes.notes[0]!,
              id: Math.max(...savedNotes.notes.map(({ id }) => id)) + 1,
              localId: crypto.randomUUID(),
              body: z.string().parse(body.body),
              anchor,
              rect: anchor.rect,
              thread: { originalStatus: "open", messages: [] },
              status: "open",
              revision: 1,
            })
            savedNotes.revision++
          }
          if (path.endsWith("/fix")) {
            for (const note of savedNotes.notes) {
              if (
                note.status !== "open" ||
                (body.noteIds &&
                  !body.noteIds.some(
                    ({ id, revision }) => note.id === id && note.revision === revision,
                  ))
              )
                continue
              note.status = "sent"
              note.thread.originalStatus = "sent"
              note.revision++
            }
            savedNotes.activeBatch ??= "storybook-batch"
            savedNotes.revision++
          }
          data = savedNotes
        }
      } else if (withComments && /^\/api\/hub\/comments\/\d+\/read$/.test(path)) {
        const id = Number(path.split("/").at(-2))
        const root = comments.find((comment) => comment.id === id && comment.kind === "root")
        if (!root || root.kind !== "root") throw new Error("Unknown demo conversation.")
        if (init?.method !== "POST" && init?.method !== "DELETE")
          throw new Error("Unsupported demo read-state action.")

        const updated = {
          ...root,
          viewerLastSeenActivityVersion: init.method === "DELETE" ? null : root.activityVersion,
        }
        comments = comments.map((comment) => (comment.id === root.id ? updated : comment))
        data = { comments: [updated] }
      } else if (path.startsWith("/api/hub/events?")) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"type":"ready"}\n'))
              init?.signal?.addEventListener("abort", () => controller.close(), { once: true })
            },
          }),
        )
      } else {
        return new Response(
          JSON.stringify({
            error:
              "Demo only: this action is disabled. Select another scenario; no real API was called.",
          }),
          { status: 409 },
        )
      }
      return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } })
    }
    const timer = window.setTimeout(() => setReady(true), 0)
    return () => {
      window.clearTimeout(timer)
      window.fetch = originalFetch
    }
  }, [scenario, withShareLinks, withComments, withPickAndPolish, withPendingFix, feedbackReview])
  return (
    <div className="publication-demo">
      <div className="publication-demo-canvas">
        {ready ? (
          <App
            config={{
              prototypeUrl,
              name: "Welcome prototype",
              token: "fixture-only",
              pickAndPolish: withPickAndPolish,
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

const configuredPrototypeUrl: unknown = import.meta.env.VITE_STORYBOOK_PROTOTYPE_URL
const meta = {
  title: "Prototype canvas/Publication example",
  component: PublicationDemo,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Uses story-only fixtures. No real commits, pushes, publication, or public share links. Open never launches a browser.",
      },
    },
  },
  args: {
    scenario: "Unpublished branch",
    prototypeUrl:
      typeof configuredPrototypeUrl === "string"
        ? configuredPrototypeUrl
        : new URL("/prototype-preview/index.html", window.location.href).href,
  },
  argTypes: { scenario: { control: "select", options: Object.keys(publicationExamples) } },
  render: (args) => (
    <PublicationDemo
      key={`${args.scenario}/${args.withShareLinks}/${args.withComments}/${args.withPickAndPolish}/${args.feedbackReview}`}
      {...args}
    />
  ),
} satisfies Meta<typeof PublicationDemo>

export default meta
type Story = StoryObj<typeof meta>
export const Playground: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Use the Light appearance and Dark appearance buttons to switch the preview and lower canvas UI together. The URL bar retains the Copilot app theme, with a system-theme fallback outside Copilot. Button colors switch immediately without transitions or backdrop blur. Open Controls, Hub, or a dialog to review the selected preview appearance on those surfaces.",
      },
    },
  },
}
export const Queued: Story = { args: { scenario: "Build queued" } }
export const UnpushedChanges: Story = { args: { scenario: "Unpushed changes" } }
export const AwaitingBuild: Story = { args: { scenario: "Awaiting build" } }
export const Building: Story = { args: { scenario: "Building" } }
export const Disconnected: Story = { args: { scenario: "Disconnected" } }
export const CheckingRemoteBranch: Story = { args: { scenario: "Checking remote branch" } }
export const WaitingForCopilot: Story = {
  args: { scenario: "Waiting for Copilot" },
  render: (args) => (
    <PublicationDemo
      {...args}
      prototypeUrl={new URL("/prototype-preview/index.html", window.location.href).href}
    />
  ),
}
export const PublishBlocked: Story = {
  ...WaitingForCopilot,
  args: { scenario: "Publish blocked" },
}
export const Importing: Story = { args: { scenario: "Awaiting Hub import" } }
export const AutomaticPublication: Story = { args: { scenario: "Automatic publication" } }
export const AutomaticPublicationFailed: Story = {
  args: { scenario: "Automatic publication failed" },
}
export const WriteAccessRequired: Story = { args: { scenario: "Write access required" } }
export const MissingRemoteBranch: Story = {
  args: { scenario: "Missing remote branch" },
  parameters: {
    docs: {
      description: {
        story:
          "The critical banner separates Branch not eligible for Hub registration from The branch no longer exists on the remote repository.",
      },
    },
  },
}
export const RegistrationAwaitingBuild: Story = {
  args: { scenario: "Registration awaiting Build" },
}
export const UnknownRegistrationReason: Story = {
  args: { scenario: "Unknown registration reason" },
}
export const Failed: Story = { args: { scenario: "Build failed" } }
export const Ready: Story = { args: { scenario: "Published" } }
export const FeedbackReviewAvailable: Story = {
  args: { scenario: "Unpublished branch", feedbackReview: "available" },
  play: async ({ canvas, userEvent }) => {
    const moreActions = await canvas.findByRole("button", { name: "More actions" })
    await userEvent.click(moreActions)
    await canvas.findByRole("menuitem", { name: "Improve context" })
  },
}
export const FeedbackReviewRequesting: Story = {
  ...FeedbackReviewAvailable,
  args: { scenario: "Unpublished branch", feedbackReview: "requesting" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "More actions" }))
    await userEvent.click(await canvas.findByRole("menuitem", { name: "Improve context" }))
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "More actions" })).toHaveAttribute(
        "aria-busy",
        "true",
      ),
    )
  },
}
export const FeedbackReviewFailed: Story = {
  ...FeedbackReviewAvailable,
  args: { scenario: "Unpublished branch", feedbackReview: "failed" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "More actions" }))
    await userEvent.click(await canvas.findByRole("menuitem", { name: "Improve context" }))
    await canvas.findByRole("alert")
  },
}
export const CommentsSidebar: Story = {
  args: {
    scenario: "Published",
    withComments: true,
  },
  render: (args) => (
    <PublicationDemo
      {...args}
      prototypeUrl={new URL("/prototype-preview/index.html", window.location.href).href}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: /^Comments, 3/ }, { timeout: 5_000 }),
    )
    const sidebar = await canvas.findByRole("complementary", { name: "Comments" })
    await userEvent.click(within(sidebar).getByRole("heading", { name: "Comments" }))
    await expect(canvas.getByRole("button", { name: /^Comments, 3/ })).not.toHaveFocus()
    await canvas.findByRole("link", { name: "build 1" })
    await canvas.findByText("1 reply")
    await canvas.findByText("2 replies")
    const link = await canvas.findByRole("link", { name: "build 1" })
    const row = link.closest("article")
    const unread = row?.querySelector(".review-comment-row__unread")
    if (!row || !unread) throw new Error("The unread comment fixture is missing.")
    const bounds = row.getBoundingClientRect()
    const surface = getComputedStyle(row, "::before")
    const surfaceLeft = bounds.left + parseFloat(surface.left)
    const surfaceRight = bounds.right - parseFloat(surface.right)
    const scroller = row.closest(".review-comments-sidebar__body")?.getBoundingClientRect()
    if (
      !scroller ||
      !Number.isFinite(surfaceLeft) ||
      !Number.isFinite(surfaceRight) ||
      surfaceLeft < scroller.left - 0.5 ||
      surfaceRight > scroller.right + 0.5
    )
      throw new Error("The wider hover surface must remain inside the comment scroll area.")
    const body = row.querySelector(".review-comment-row__body")?.getBoundingClientRect()
    const avatar = row.querySelector(".review-comment-row__avatar")?.getBoundingClientRect()
    const author = row.querySelector(".review-comment-row__author")?.getBoundingClientRect()
    const dot = unread.getBoundingClientRect()
    if (!body || Math.abs(dot.top + dot.height / 2 - body.top - body.height / 2) > 0.5)
      throw new Error("The unread dot must be vertically centered beside the comment text.")
    if (
      !avatar ||
      !author ||
      Math.abs(avatar.width - 20) > 0.5 ||
      Math.abs(avatar.left - surfaceLeft - 8) > 0.5 ||
      Math.abs(avatar.left + avatar.width / 2 - dot.left - dot.width / 2) > 0.5 ||
      Math.abs(avatar.top + avatar.height / 2 - author.top - author.height / 2) > 0.5
    )
      throw new Error("The compact avatar must align above the unread dot beside the author.")
  },
}
export const CommentsAndPickAndPolish: Story = {
  args: {
    scenario: "Published",
    withComments: true,
    withPickAndPolish: true,
  },
  render: (args) => (
    <PublicationDemo
      {...args}
      prototypeUrl={new URL("/prototype-preview/canvas-comments.html", window.location.href).href}
    />
  ),
  play: async ({ canvas }) => {
    await canvas.findByRole("button", { name: /^Comments, 3/ }, { timeout: 5_000 })
    const notes = await canvas.findByRole("button", { name: "Open improvement notes (1)" })
    if (notes.getAttribute("aria-expanded") !== "false")
      throw new Error("Pick & polish must start with its Notes sidebar closed.")
  },
}

export const CommentsWithPickAndPolishSidebar: Story = {
  ...CommentsAndPickAndPolish,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: /^Comments, 3/ }, { timeout: 5_000 }),
    )
    const sidebar = await canvas.findByRole("complementary", { name: "Comments" })
    await userEvent.click(within(sidebar).getByRole("heading", { name: "Comments" }))
    await expect(canvas.getByRole("button", { name: /^Comments, 3/ })).not.toHaveFocus()
  },
}

export const PickAndPolishNotesSidebar: Story = {
  ...CommentsAndPickAndPolish,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Open improvement notes (1)" }, { timeout: 5_000 }),
    )
    const sidebar = await canvas.findByRole("complementary", { name: "Pick & polish" })
    await userEvent.click(within(sidebar).getByRole("heading", { name: "Pick & polish" }))
    await expect(
      canvas.getByRole("button", { name: "Open improvement notes (1)" }),
    ).not.toHaveFocus()
  },
}

export const PickAndPolishPicking: Story = {
  ...CommentsAndPickAndPolish,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() => expect(canvas.getByRole("button", { name: "Pick & polish" })).toBeEnabled())
    await userEvent.click(canvas.getByRole("button", { name: "Pick & polish" }))
    await canvas.findByRole("button", { name: "Fix 1" })
    await userEvent.click(canvasElement)
    await expect(canvas.getByRole("button", { name: "Cancel selection" })).not.toHaveFocus()
  },
}

export const PickAndPolishWhileFixing: Story = {
  ...PickAndPolishPicking,
  args: { ...CommentsAndPickAndPolish.args, withPendingFix: true },
}

export const PickAndPolishQueued: Story = {
  ...PickAndPolishWhileFixing,
  play: async (context) => {
    await PickAndPolishPicking.play?.(context)
    await context.userEvent.click(await context.canvas.findByRole("button", { name: "Fix 1" }))
    await waitFor(() =>
      expect(context.canvas.queryByRole("button", { name: "Fix 1" })).not.toBeInTheDocument(),
    )
    await expect(context.canvas.getByRole("button", { name: "Cancel selection" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await context.userEvent.click(context.canvasElement)
    await expect(context.canvas.getByRole("button", { name: "Cancel selection" })).not.toHaveFocus()
  },
}

export const PickAndPolishComposer: Story = {
  ...CommentsAndPickAndPolish,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() => expect(canvas.getByRole("button", { name: "Pick & polish" })).toBeEnabled())
    await userEvent.click(canvas.getByRole("button", { name: "Pick & polish" }))
    const target = canvasElement.querySelector("iframe")?.contentDocument?.querySelector("button")
    if (!target) throw new Error("The preview save action is unavailable.")
    await waitFor(() => expect(target).toHaveAttribute("data-selection-active", "true"))
    await userEvent.click(target)
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Add improvement note",
    })
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "What should change?" }),
      "Keep the save action aligned with the project name.",
    )
  },
}

export const ShareManagement: Story = {
  args: {
    scenario: "Published",
    withShareLinks: true,
    prototypeUrl:
      typeof configuredPrototypeUrl === "string"
        ? configuredPrototypeUrl
        : new URL("/prototype-preview/index.html", window.location.href).href,
  },
}
export const NarrowShareManagement: Story = {
  ...ShareManagement,
  render: (args) => (
    <div style={{ width: "24rem", maxWidth: "100%", height: "100vh" }}>
      <PublicationDemo {...args} />
    </div>
  ),
}
