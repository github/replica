/**
 * Response and request shapes of the canvas endpoints under `/api/canvas`. Presenters are
 * typed against these, and canvas client code may import them as types only.
 */

import type { ReviewAnchor } from "../../../domains/review-comments/types.ts"

export type IsoTimestamp = string

export interface CanvasTemplateCatalog {
  templates: { id: string; name: string; route: string }[]
  copy: {
    heading: string
    descriptionPlaceholder: string
    templateLabel: string
    previewUnavailable: string
    addDetails: string
    editDetails: string
    detailsHeading: string
    detailsDescription: string
    changeLabel: string
    changePlaceholder: string
    audienceLabel: string
    audiencePlaceholder: string
    outcomeLabel: string
    outcomePlaceholder: string
    closeDetails: string
    saveDetails: string
    submitLabel: string
  }
}

export interface CanvasAuthor {
  login: string
  name: string | null
  /** The GitHub avatar for the saved login; null on local repositories. */
  avatarUrl: string | null
}

export interface CanvasReaction {
  /** One of the review reaction contents: +1, -1, laugh, hooray, confused, heart, rocket or eyes. */
  content: string
  count: number
  viewerHasReacted: boolean
}

export interface CanvasPrototypeReference {
  id: number
  name: string | null
  branch: string
}

interface CanvasCommentBase {
  id: number
  body: string | null
  mentions: { login: string; githubId?: number }[]
  createdAt: IsoTimestamp
  updatedAt: IsoTimestamp
  editedAt: IsoTimestamp | null
  deletedAt: IsoTimestamp | null
  /** Set only for the viewer's own deleted comment while they can still restore it. */
  undoExpiresAt: IsoTimestamp | null
  author: CanvasAuthor
  viewerCanEdit: boolean
  viewerCanDelete: boolean
  reactions: CanvasReaction[]
}

export interface CanvasRootComment extends CanvasCommentBase {
  kind: "root"
  buildNumber: number
  buildPath: string
  anchor: ReviewAnchor
  resolvedAt: IsoTimestamp | null
  resolvedBy: CanvasAuthor | null
  activityVersion: number
  viewerLastSeenActivityVersion: number | null
}

export interface CanvasReplyComment extends CanvasCommentBase {
  kind: "reply"
  rootId: number
}

export type CanvasComment = CanvasRootComment | CanvasReplyComment

export type CanvasRepositoryComment = (CanvasComment | CanvasImprovementNote) & {
  prototype: CanvasPrototypeReference
}

export interface CanvasCommentChange {
  comments: CanvasComment[]
}

export interface CanvasCommentCollection<Comment> {
  comments: Comment[]
  nextCursor: null
  hasMore: false
}

export interface CanvasPage {
  nextCursor: string | null
  hasMore: boolean
}

export interface CanvasThreadPage extends CanvasPage {
  root: CanvasRootComment & { prototype: CanvasPrototypeReference }
  replies: CanvasReplyComment[]
  replyCount: number
}

interface CanvasReviewRoute {
  pathname: string
  search: string
  hash: string
}

export interface CanvasCommentSummary {
  id: number
  body: string
  authorLogin: string
  createdAt: IsoTimestamp
  editedAt: IsoTimestamp | null
  prototype: CanvasPrototypeReference
  buildNumber: number
  buildPath: string
  resolvedAt: IsoTimestamp | null
  replyCount: number
  targetContext:
    | {
        kind: "element"
        route: CanvasReviewRoute
        accessibleName: string
        tagName: string
        selectedText: string
      }
    | {
        kind: "area"
        route: CanvasReviewRoute
        elements: { accessibleName: string; tagName: string; role: string; textExcerpt: string }[]
      }
  screenshotReference: null
}

export interface CanvasSummaryPage extends CanvasPage {
  comments: CanvasCommentSummary[]
}

export interface CanvasMentionCandidates {
  candidates: { login: string; avatarUrl: string | null; githubId?: number }[]
}

/** A 30-second ticket for one prototype's review invalidations on `/api/realtime`. */
export interface CanvasRealtimeTicket {
  url: string
  /** Offer as the second subprotocol, after `replica-canvas.v1`. */
  protocol: string
  /** Subscribe to exactly this channel. */
  channel: string
}

export interface CanvasShareLink {
  /** The public share UUID, also the last path segment of `url`. */
  id: string
  /** Null for an export link while public share exports are turned off. */
  url: string | null
  buildNumber: number
  label: string
  expiresAt: IsoTimestamp
  createdAt: IsoTimestamp
  createdBy: { login: string; name: string | null }
  viewerCanRevoke: boolean
  /** Export links report their copy's state; other links are always active. */
  status: "active" | "pending" | "updating" | "failed" | "revoking"
  hasPassword: boolean
}

export interface CanvasShareLinkPage extends CanvasPage {
  /** The public reader origin used to project this page, or null without a reader. */
  publicShareOrigin: string | null
  shareLinkPasswordRequirement?: "required" | "optional" | null
  shareableBuilds?: number[]
  shareLinks: CanvasShareLink[]
}

export interface CanvasImprovementNote {
  id: number
  kind: "improvement_note"
  localId: string
  revision: number
  status: "open" | "sent" | "ready" | "blocked" | "resolved"
  buildNumber: number
  body: string | null
  anchor: unknown
  /** The note's conversation as the extension saved it; null once deleted. */
  thread: unknown
  deletedAt: IsoTimestamp | null
  createdAt: IsoTimestamp
  updatedAt: IsoTimestamp
  author: CanvasAuthor
  viewerCanEdit: boolean
  viewerCanDelete: boolean
}

export interface CanvasRecall {
  text: string
  memories: { id: string; digest: string }[]
}

export interface CanvasError {
  error: string
  code?: string
}
