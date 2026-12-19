import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useBlocker, useLocation, useRevalidator, useSearchParams } from "react-router"

import { useHubTheme } from "@hooks/use-hub-theme"
import { usePrototypeReview } from "@hooks/use-prototype-review"
import { useReviewLiveUpdates } from "@hooks/use-review-live-updates"
import { MentionProvider } from "@components/mention-provider"
import { PrototypesShowPage } from "@pages/prototypes-show-page"
import type { PrototypeDetailsInput } from "@pages/prototypes-show-page/types"
import type { PrototypeResponse, WorkspaceResponse } from "@application/hub/contracts/types"
import { recordIdentifierSchema } from "@application/hub/contracts"
import type { AppliedLearningResponse } from "@application/hub/learnings-contracts/types"
import { prototypeShowData } from "@application/hub/view-models/prototype-show-data"
import { createReviewTransport } from "@application/hub/create-review-transport"
import { readReviewQuery } from "@application/hub/read-review-query"
import { authorizeCopilotHandoff } from "@application/hub/requests/authorize-copilot-handoff"
import { requestJson } from "@application/hub/requests/request-json"
import { acknowledgeInboxActivity } from "@application/hub/requests/acknowledge-inbox-activity"
import { MENTION_CANDIDATES_SCHEMA } from "@utils/mention-candidate/schemas"
import { getUrlOrigin } from "@utils/get-url-origin"
import { privateReviewLink } from "@utils/private-review-link"
import { previewLogicalPathname } from "@utils/preview-logical-pathname"
import { readPreviewReturnPath } from "@utils/read-preview-return-path"

export function PrototypeScreen({
  workspace,
  data,
  appliedLearnings,
  onSaveDetails,
  savingDetails,
  detailsError,
  detailsSaved,
  onDeletePrototype,
  deletingPrototype,
  deletePrototypeError,
}: {
  workspace: WorkspaceResponse
  data: PrototypeResponse
  appliedLearnings?: AppliedLearningResponse[]
  onSaveDetails: (details: PrototypeDetailsInput) => void
  savingDetails: boolean
  detailsError: string | null
  detailsSaved: boolean
  onDeletePrototype?: () => void
  deletingPrototype?: boolean
  deletePrototypeError?: string | null
}) {
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const query = useMemo(() => readReviewQuery(params), [params])
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const { resolvedColorMode } = useHubTheme()
  const repositoryCapabilities = workspace.repositories.find(
    ({ id }) => id === data.repository.id,
  )?.capabilities
  const pageData = prototypeShowData(
    workspace,
    data,
    new URLSearchParams(location.search),
    appliedLearnings,
  )
  pageData.reviewReadOnly = !repositoryCapabilities?.reviewPrototypes
  if (pageData.reviewReadOnly) {
    pageData.reviewComments = {
      ...pageData.reviewComments,
      copy: {
        ...pageData.reviewComments.copy,
        selectionBlockedLabel: "You do not have permission to add review comments.",
      },
    }
  }
  const routeUrl = `${window.location.origin}${location.pathname}`
  const preview = pageData.selectedBuild && new URL(pageData.selectedBuild.previewUrl, routeUrl)
  const isolated = Boolean(preview && getUrlOrigin(preview.href) !== preview.origin)
  const requestedRoutes = params.getAll("return_path")
  const requestedRoute =
    requestedRoutes.length === 1 ? readPreviewReturnPath(requestedRoutes[0]) : null
  const logicalRequest = params.get("return_path_kind") === "logical"
  if (isolated && requestedRoute && preview && pageData.selectedBuild) {
    preview.searchParams.set("route", requestedRoute)
    if (logicalRequest) preview.searchParams.set("route_kind", "logical")
    pageData.selectedBuild.previewUrl = preview.href
  }
  const inline = pageData.inlinePreviewUrl
  if (inline) {
    const shell = new URL(inline, window.location.origin)
    if (requestedRoute) {
      shell.searchParams.set("route", requestedRoute)
      if (logicalRequest) shell.searchParams.set("route_kind", "logical")
    }
    pageData.inlinePreviewUrl = `${shell.pathname}${shell.search}`
    // The review bridge needs the shell's absolute address to check its origin and Build mount.
    if (pageData.selectedBuild) pageData.selectedBuild.previewUrl = shell.href
  }
  const transport = useMemo(() => createReviewTransport(routeUrl), [routeUrl])
  const mentionSource = useMemo(
    () => ({
      load: async (query: string, signal: AbortSignal) => {
        const url = new URL(`${pageData.reviewCommentsPath}/mention-candidates`, routeUrl)
        url.searchParams.set("q", query)
        const { candidates } = await requestJson(url, MENTION_CANDIDATES_SCHEMA, { signal })
        return candidates
      },
      copy: {
        suggestions: "Mention a collaborator",
        error: "Collaborators could not be loaded.",
        loading: "Loading collaborators…",
        empty: "No matching collaborators",
        retry: "Retry",
        limit: "Mention up to 10 people in each message.",
      },
    }),
    [pageData.reviewCommentsPath, routeUrl],
  )
  const selectThread = useCallback(
    (id: number | null) => {
      if (
        id === null &&
        !params.has("comment") &&
        !params.has("notification") &&
        !params.has("message")
      )
        return
      setParams((current) => {
        const next = new URLSearchParams(current)
        if (next.get("comment") !== String(id)) {
          next.delete("notification")
          next.delete("message")
        }
        if (id === null) next.delete("comment")
        else next.set("comment", String(id))
        return next
      })
    },
    [params, setParams],
  )
  const review = usePrototypeReview({
    iframeRef,
    previewTheme: resolvedColorMode,
    repositoryId: data.repository.id,
    prototypeId: data.prototype.id,
    reviewCommentsPath: pageData.reviewCommentsPath,
    viewerLogin: workspace.viewer.login,
    selectedBuild: pageData.selectedBuild,
    reviewReadOnly: pageData.reviewReadOnly,
    optionsShortcut: Boolean(pageData.controlsIdentity),
    transport,
    filters: query.filters,
    selectedThreadId: query.commentId,
    onSelectedThreadChange: selectThread,
    onFiltersChange: (filters) => {
      const next = new URLSearchParams(params)
      if (filters.search) next.set("commentSearch", filters.search)
      else next.delete("commentSearch")
      if (filters.participant) next.set("commentParticipant", filters.participant)
      else next.delete("commentParticipant")
      for (const [name, enabled] of [
        ["commentBuild", filters.currentBuildOnly],
        ["commentPage", filters.currentPageOnly],
        ["commentResolved", filters.showResolved],
        ["commentUnread", !filters.showRead],
        ["commentMine", filters.onlyMine],
      ] as const) {
        if (enabled) next.set(name, "1")
        else next.delete(name)
      }
      setParams(next)
    },
  })
  const [commentDraftActive, setCommentDraftActive] = useState(false)
  const commentComposerOpen = review.bridge.selectedAnchor !== null
  const protectComment =
    commentComposerOpen && (commentDraftActive || review.comments.mutation?.kind === "create")
  const commentNavigation = useBlocker(({ currentLocation, nextLocation }) => {
    if (!protectComment) return false
    if (currentLocation.pathname !== nextLocation.pathname) return true

    // Comment and filter query edits, including opening a saved comment, keep the same preview.
    const current = new URLSearchParams(currentLocation.search)
    const next = new URLSearchParams(nextLocation.search)
    return ["build", "return_path", "return_path_kind"].some(
      (key) => current.get(key) !== next.get(key),
    )
  })
  useEffect(() => {
    if (!protectComment) return

    function protectUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
    }

    window.addEventListener("beforeunload", protectUnload)
    return () => window.removeEventListener("beforeunload", protectUnload)
  }, [protectComment])
  useEffect(() => {
    if (!commentComposerOpen && commentNavigation.state === "blocked") commentNavigation.reset()
  }, [commentComposerOpen, commentNavigation])
  const { notificationId, messageId, commentId } = query
  const thread = review.selectedThread
  const route = thread?.root.anchor.route ?? review.bridge.route
  // A thread from a different Build keeps its original address.
  const mount =
    !thread || thread.root.buildNumber === data.selectedBuild?.number
      ? review.bridge.previewMount
      : undefined
  const reviewLink = !pageData.privatePreviewUrl
    ? undefined
    : inline && !thread
      ? // Inline playback copies a link to this Build, as its label says, rather than its current page.
        privateReviewLink({ baseUrl: routeUrl, buildNumber: data.selectedBuild?.number })
      : privateReviewLink({
          baseUrl: routeUrl,
          buildNumber:
            thread?.root.buildNumber ??
            (pageData.buildPinned ? data.selectedBuild?.number : undefined),
          route: route
            ? `${previewLogicalPathname(route.pathname, mount)}${route.search}${route.hash}`
            : (requestedRoute ?? pageData.startPage ?? undefined),
          logicalRoute: route ? mount !== undefined : Boolean(requestedRoute && logicalRequest),
          threadId: thread?.root.id,
        })
  const channel =
    !pageData.reviewReadOnly &&
    recordIdentifierSchema.safeParse(data.repository.id).success &&
    recordIdentifierSchema.safeParse(data.prototype.id).success
      ? `review:${data.repository.id}:${data.prototype.id}`
      : null
  useReviewLiveUpdates(channel, review.comments.refreshComments)

  const [opened, setOpened] = useState<{ notificationId: number; messageId: number } | null>(null)
  const [failedNotification, setFailedNotification] = useState<number | null>(null)
  const messageOpened = useCallback(
    (commentId: number) => {
      if (notificationId !== null) setOpened({ notificationId, messageId: commentId })
    },
    [notificationId],
  )

  const targetExists = review.comments.comments.some(
    (message) =>
      message.id === messageId &&
      !message.deletedAt &&
      (message.kind === "root" ? message.id : message.rootId) === commentId,
  )
  const viewerId = workspace.viewer.id
  const { revalidate } = useRevalidator()
  const acknowledgement = useRef<{ notificationId: number; controller: AbortController } | null>(
    null,
  )
  useEffect(() => {
    if (
      !notificationId ||
      !commentId ||
      !messageId ||
      !targetExists ||
      opened?.notificationId !== notificationId ||
      opened.messageId !== messageId ||
      acknowledgement.current?.notificationId === notificationId
    )
      return
    const controller = new AbortController()
    acknowledgement.current = { notificationId, controller }
    void acknowledgeInboxActivity(
      {
        viewerId,
        notificationId,
        prototypeId: data.prototype.id,
        threadId: commentId,
        commentId: messageId,
      },
      controller.signal,
    ).then(
      // Selecting comments no longer reloads Hub, so refresh the Inbox dot in the background.
      (marked) => {
        if (marked && !controller.signal.aborted) void revalidate()
      },
      () => {
        if (!controller.signal.aborted) setFailedNotification(notificationId)
      },
    )
  }, [
    notificationId,
    commentId,
    messageId,
    targetExists,
    opened,
    data.prototype.id,
    viewerId,
    revalidate,
  ])
  // Closing the conversation drops `notification` from the URL; a started read still finishes.
  useEffect(
    () => () => {
      acknowledgement.current?.controller.abort()
      acknowledgement.current = null
    },
    [data.prototype.id, viewerId],
  )
  let notificationError: string | undefined
  if (notificationId !== null) {
    if (!review.comments.loading && !targetExists) {
      notificationError = "This review message is no longer available."
    } else if (notificationId === failedNotification) {
      notificationError = "The Inbox activity could not be marked as read."
    }
  }

  return (
    <MentionProvider source={mentionSource}>
      <PrototypesShowPage
        key={`${data.repository.id}:${data.prototype.id}`}
        data={{
          ...pageData,
          privateReviewLink: reviewLink,
          initialNotificationId: notificationId ?? undefined,
          initialCommentId: messageId ?? undefined,
          notificationErrorLabel: notificationError,
        }}
        iframeRef={iframeRef}
        previewTheme={resolvedColorMode}
        // Branch prompts describe a page only after an isolated or inline preview is ready.
        monitorPreview={isolated || Boolean(inline)}
        review={review}
        onCommentDraftChange={setCommentDraftActive}
        pendingCommentNavigation={
          commentNavigation.state === "blocked"
            ? { onKeep: commentNavigation.reset, onDiscard: commentNavigation.proceed }
            : undefined
        }
        onNotificationMessageOpened={messageOpened}
        initialMinimized={pageData.minimizedPreview}
        onSaveDetails={data.prototype.canEdit ? onSaveDetails : undefined}
        savingDetails={savingDetails}
        detailsError={detailsError}
        detailsSaved={detailsSaved}
        onDeletePrototype={data.prototype.canDelete ? onDeletePrototype : undefined}
        deletingPrototype={deletingPrototype}
        deletePrototypeError={deletePrototypeError}
        authorizeHandoff={() => authorizeCopilotHandoff(data.repository.id)}
      />
    </MentionProvider>
  )
}
