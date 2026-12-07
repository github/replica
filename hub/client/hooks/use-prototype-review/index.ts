import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { usePreviewBridge } from "@hooks/use-preview-bridge"
import { useReviewComments } from "@hooks/use-review-comments"
import { getAreaAnchorGeometry } from "@utils/get-area-anchor-geometry"
import { groupReviewCommentsIntoThreads } from "@utils/group-review-comments-into-threads"
import type { ReviewThread } from "@utils/review-comment/types"
import { reviewThreadMatchesFilters } from "@utils/review-thread-matches-filters"

import { DEFAULT_REVIEW_COMMENT_FILTERS } from "./constants"
import type { PrototypeReviewOptions } from "./types"

export function usePrototypeReview({
  iframeRef,
  previewTheme,
  reviewCommentsPath,
  viewerLogin,
  selectedBuild,
  transport,
  reviewReadOnly = false,
  optionsShortcut = false,
  filters: controlledFilters,
  onFiltersChange,
  selectedThreadId: controlledThreadId,
  onSelectedThreadChange,
}: PrototypeReviewOptions) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [localFilters, setLocalFilters] = useState(DEFAULT_REVIEW_COMMENT_FILTERS)
  const filters = controlledFilters ?? localFilters
  const [showPins, setShowPins] = useState(true)
  const [localThreadId, setLocalThreadId] = useState<number | null>(null)
  const selectedThreadId = controlledThreadId === undefined ? localThreadId : controlledThreadId
  const setSelectedThreadId = useCallback(
    (id: number | null) => {
      setLocalThreadId(id)
      onSelectedThreadChange?.(id)
    },
    [onSelectedThreadChange],
  )
  function setFilters(nextFilters: typeof filters) {
    setLocalFilters(nextFilters)
    onFiltersChange?.(nextFilters)
  }
  const [conversationDraftActive, setConversationDraftActive] = useState(false)
  const focusLauncherOnClose = useRef(false)
  const toggleSidebar = useCallback(() => {
    if (conversationDraftActive) return

    if (sidebarOpen) {
      focusLauncherOnClose.current = true
      setSelectedThreadId(null)
    }
    setSidebarOpen(!sidebarOpen)
  }, [conversationDraftActive, sidebarOpen, setSelectedThreadId])
  useEffect(() => {
    if (sidebarOpen || !focusLauncherOnClose.current) return

    focusLauncherOnClose.current = false
    iframeRef.current
      ?.closest(".review-layout")
      ?.querySelector<HTMLButtonElement>(".review-shell__comments-toggle")
      ?.focus({ preventScroll: true })
  }, [iframeRef, sidebarOpen])
  const comments = useReviewComments(reviewCommentsPath, transport)
  const threads = useMemo(
    () => groupReviewCommentsIntoThreads(comments.comments),
    [comments.comments],
  )
  const participants = useMemo(() => {
    const participantsByLogin = new Map(
      threads.flatMap((thread) =>
        thread.participants.map((participant) => [participant.login.toLowerCase(), participant]),
      ),
    )
    return Array.from(participantsByLogin.values()).sort((first, second) =>
      (first.name || first.login).localeCompare(second.name || second.login),
    )
  }, [threads])
  const handleSelectionStart = useCallback(() => {
    setSelectedThreadId(null)
    setConversationDraftActive(false)
  }, [setSelectedThreadId])
  const anchorReferences = useMemo(
    () =>
      threads.map((thread) => ({
        commentId: thread.root.id,
        originBuild: thread.root.buildNumber === selectedBuild?.number,
        anchor: thread.root.anchor,
      })),
    [selectedBuild?.number, threads],
  )
  const bridge = usePreviewBridge({
    iframeRef,
    previewUrl: selectedBuild?.previewUrl,
    previewTheme,
    anchors: anchorReferences,
    onSelectionStart: handleSelectionStart,
    onToggleSidebar: toggleSidebar,
    selectionBlocked: conversationDraftActive || reviewReadOnly,
    sidebarToggleBlocked: conversationDraftActive,
    optionsShortcut,
  })
  const visibleThreads = useMemo(
    () =>
      threads.filter((thread) =>
        reviewThreadMatchesFilters(thread, {
          filters,
          viewerLogin,
          selectedBuildNumber: selectedBuild?.number,
          route: bridge.route,
          // A root-based preview has no mount; keep exact paths so other Builds' pages differ.
          mount: bridge.previewMount ?? "/",
        }),
      ),
    [bridge.previewMount, bridge.route, filters, selectedBuild?.number, threads, viewerLogin],
  )
  const selectedThread = useMemo(
    () => threads.find((thread) => thread.root.id === selectedThreadId) ?? null,
    [selectedThreadId, threads],
  )
  const selectedResolution = selectedThread
    ? bridge.resolutions.get(selectedThread.root.id)
    : undefined
  const focusedThread = useRef<string | null>(null)
  const navigatedThread = useRef<string | null>(null)
  const focusAnchor = bridge.focusAnchor
  const navigateTo = bridge.navigateTo
  const selectedKey = selectedThread
    ? `${selectedBuild?.previewUrl}:${selectedThread.root.id}`
    : null
  // Only a thread's own Build can open its saved page; other Builds keep their Build link.
  const selectedThreadOnBuild = selectedThread?.root.buildNumber === selectedBuild?.number
  // The first resolution after opening a thread decides once: a thread saved on another page of
  // this Build navigates there, and the focus effect below centers its pin. Later browsing in the
  // frame, or a route it cannot reach, keeps the "another page" status until it is selected again.
  useEffect(() => {
    if (navigatedThread.current !== selectedKey) navigatedThread.current = null
    if (
      !selectedThread ||
      !selectedKey ||
      !bridge.ready ||
      !selectedResolution ||
      navigatedThread.current === selectedKey
    )
      return
    navigatedThread.current = selectedKey
    if (selectedResolution.status === "route-mismatch" && selectedThreadOnBuild)
      navigateTo(selectedThread.root.anchor.route)
  }, [
    bridge.ready,
    navigateTo,
    selectedKey,
    selectedResolution,
    selectedThread,
    selectedThreadOnBuild,
  ])
  useEffect(() => {
    if (!selectedThread || !bridge.ready) {
      focusedThread.current = null
      return
    }
    if (selectedResolution?.status !== "resolved" && selectedResolution?.status !== "moved") return

    const key = `${selectedBuild?.previewUrl}:${selectedThread.root.id}`
    if (focusedThread.current === key) return
    focusedThread.current = key
    focusAnchor(selectedThread.root.id)
  }, [bridge.ready, focusAnchor, selectedBuild?.previewUrl, selectedResolution, selectedThread])
  const selectedThreadPoint =
    selectedThread &&
    selectedResolution &&
    (selectedResolution.status === "resolved" || selectedResolution.status === "moved")
      ? selectedThread.root.anchor.kind === "area"
        ? getAreaAnchorGeometry(selectedThread.root.anchor, selectedResolution.rect).point
        : selectedResolution.point
      : null
  const selectedAnchorPoint = bridge.selectedAnchor
    ? bridge.selectedAnchor.kind === "element"
      ? {
          x:
            bridge.selectedAnchor.rect.x -
            bridge.selectedAnchor.viewport.scrollX +
            bridge.selectedAnchor.rect.width * bridge.selectedAnchor.elementOffset.x,
          y:
            bridge.selectedAnchor.rect.y -
            bridge.selectedAnchor.viewport.scrollY +
            bridge.selectedAnchor.rect.height * bridge.selectedAnchor.elementOffset.y,
        }
      : getAreaAnchorGeometry(bridge.selectedAnchor, {
          x: bridge.selectedAnchor.rect.x - bridge.selectedAnchor.viewport.scrollX,
          y: bridge.selectedAnchor.rect.y - bridge.selectedAnchor.viewport.scrollY,
          width: bridge.selectedAnchor.rect.width,
          height: bridge.selectedAnchor.rect.height,
        }).point
    : null

  function startSelection() {
    bridge.startSelection()
  }

  function selectThread(thread: ReviewThread) {
    if (conversationDraftActive && selectedThreadId !== thread.root.id) return

    if (selectedThreadId === thread.root.id && !conversationDraftActive && bridge.ready) {
      if (selectedResolution?.status === "resolved" || selectedResolution?.status === "moved") {
        focusAnchor(thread.root.id)
        return
      }
      // Selecting the open thread again returns to its page after the viewer navigated away.
      if (selectedResolution?.status === "route-mismatch" && selectedThreadOnBuild) {
        navigateTo(thread.root.anchor.route)
        return
      }
    }
    setSelectedThreadId(thread.root.id)
  }

  async function createComment(body: string) {
    if (reviewReadOnly || !selectedBuild || !bridge.selectedAnchor) return false

    const saved = await comments.createComment(selectedBuild.number, body, bridge.selectedAnchor)
    if (!saved || saved.kind !== "root") return false

    bridge.clearSelection()
    setSelectedThreadId(saved.id)
    return true
  }

  function closeThread() {
    setSelectedThreadId(null)
    setConversationDraftActive(false)
  }

  return {
    bridge,
    closeThread,
    comments,
    conversationDraftActive,
    createComment,
    filters,
    participants,
    selectedAnchorPoint,
    selectedThread,
    selectedThreadId: selectedThread?.root.id ?? null,
    selectedThreadPoint,
    selectThread,
    setConversationDraftActive,
    setFilters,
    setShowPins,
    setSidebarOpen,
    toggleSidebar,
    showPins,
    sidebarOpen,
    startSelection,
    threads,
    visibleThreads,
  }
}
