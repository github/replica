import { GitBranchIcon, SyncIcon } from "@primer/octicons-react"
import {
  Button,
  ButtonGroup,
  FormControl,
  Heading,
  Label,
  Textarea,
  TextInput,
} from "@primer/react"
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"
import { createPortal } from "react-dom"

import { HubAlert } from "@components/hub-alert"
import { MentionProvider } from "@components/mention-provider"
import { HubSidebar } from "@components/hub-sidebar"
import { ShortcutTooltip } from "@components/shortcut-tooltip"
import { ReviewCommentMarkers } from "@features/review-comment-markers"
import { ReviewCommentsSidebar } from "@features/review-comments-sidebar"
import { ReviewCommentControl } from "@features/prototype-workspace-header/review-comment-control"
import { DEFAULT_REVIEW_COMMENT_FILTERS } from "@hooks/use-prototype-review/constants"
import { canvasCommentDraftCopy, reviewCommentsCopy } from "@utils/review-comment/en"
import { dialogRoleSelector } from "@utils/dialog-role-selector"
import { getSelectedAnchorPoint } from "@utils/get-selected-anchor-point"
import { groupReviewCommentsIntoThreads } from "@utils/group-review-comments-into-threads"
import { useRestorableReviewThreads } from "@hooks/use-restorable-review-threads"
import { REVIEW_ANCHOR_SCHEMA } from "@utils/review-anchor/schemas"
import type { AnchorResolution, ReviewAnchor, ReviewRoute } from "@utils/review-anchor/types"
import {
  REVIEW_COMMENT_MUTATION_SCHEMA,
  REVIEW_COMMENTS_SCHEMA,
} from "@utils/review-comment/schemas"
import type {
  ReviewComment,
  ReviewReactionContent,
  ReviewThread,
} from "@utils/review-comment/types"
import type { ReviewCommentMutation } from "@hooks/use-review-comments/types"
import type { ReviewConversationDraft } from "@hooks/use-review-thread-conversation/types"
import type { ReviewConversationAction } from "@features/review-thread-conversation/types"
import { useReviewError } from "@hooks/use-review-error"
import { useNativeRequired } from "@hooks/use-native-required"
import { isAnnotationShortcut } from "@utils/is-annotation-shortcut"
import { reviewThreadMatchesFilters } from "@utils/review-thread-matches-filters"
import { reviewRoutesMatch } from "@utils/review-routes-match"
import { githubLoginPattern } from "@utils/github/constants"
import { MENTION_CANDIDATES_SCHEMA } from "@utils/mention-candidate/schemas"
import { request } from "@utils/prototype-canvas-request"
import { copy } from "@utils/prototype-canvas/en"
import { BranchPublication } from "@components/prototype-branch-publication"
import { CommentingRecovery } from "@components/prototype-commenting-recovery"
import { useCommentingRecovery } from "@hooks/use-canvas-commenting-recovery"
import { useCanvasReviewUpdates } from "@hooks/use-canvas-review-updates"
import type { Publication } from "@utils/resolve-prototype-publication"
import { publicationCopy } from "@utils/resolve-prototype-publication/en"
import type { usePublishPreference } from "@hooks/use-canvas-publish-preference"
import type { CanvasConfig, HubStatus } from "@utils/prototype-canvas/types"

import { CanvasReviewOverlays } from "../prototype-review-overlays"
import { PublishSettings } from "../prototype-publish-settings"
import "./styles.css"

type Props = {
  config: CanvasConfig
  frameRef: RefObject<HTMLIFrameElement | null>
  onRouteChange?: (route: ReviewRoute, replace?: boolean) => void
  status: HubStatus | null
  onStatusChange: () => Promise<void>
  onSelectHub: (origin: string) => Promise<unknown>
  onConnect: () => void
  onDisconnected?: () => void
  connectionButtonRef?: RefObject<HTMLButtonElement | null>
  connecting?: boolean
  publication?: Publication
  publicationBusy?: boolean
  dirty?: boolean
  onPublish?: () => void
  onRetryPublication?: () => void
  publishPreference?: ReturnType<typeof usePublishPreference>
  open: boolean
  onClose: () => void
  active?: boolean
  onActivate?: () => void
  selectionDisabled?: boolean
  onInteractionChange?: (blocked: boolean) => void
  onComposerOpenChange?: (open: boolean) => void
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
function reviewRoute(value: unknown): ReviewRoute | null {
  if (
    !isRecord(value) ||
    typeof value.pathname !== "string" ||
    typeof value.search !== "string" ||
    typeof value.hash !== "string"
  )
    return null
  return { pathname: value.pathname, search: value.search, hash: value.hash }
}

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

export function PrototypeCanvasHubPanel({
  config,
  frameRef,
  onRouteChange,
  status,
  onStatusChange,
  onSelectHub,
  onConnect,
  onDisconnected,
  connectionButtonRef,
  connecting = false,
  publication,
  publicationBusy = false,
  dirty = false,
  onPublish,
  onRetryPublication,
  publishPreference,
  open,
  onClose,
  active: reviewActive = true,
  onActivate,
  selectionDisabled = false,
  onInteractionChange,
  onComposerOpenChange,
}: Props) {
  const [commentState, setCommentState] = useState<{
    identity: string
    items: ReviewComment[]
  }>({
    identity: "",
    items: [],
  })
  const mentionRepositoryId = status?.prototype?.repositoryId
  const mentionPrototypeId = status?.prototype?.id
  const mentionConnected = status?.state === "connected"
  const mentionHubOrigin = status?.hubOrigin
  const mentionSource = useMemo(
    () => ({
      searchesByQuery: false,
      load: async (_query: string, signal: AbortSignal) => {
        if (!mentionConnected || !mentionHubOrigin) throw new Error(copy.mentionSuggestionsError)
        return MENTION_CANDIDATES_SCHEMA.parse(
          await request(
            `/api/hub/mention-candidates?repositoryId=${mentionRepositoryId}&prototypeId=${mentionPrototypeId}`,
            config.token,
            { signal },
          ),
        ).candidates
      },
      copy: {
        suggestions: copy.mentionSuggestions,
        error: copy.mentionSuggestionsError,
        loading: copy.mentionSuggestionsLoading,
        empty: copy.mentionSuggestionsEmpty,
        retry: reviewCommentsCopy.retryLabel,
        limit: copy.mentionLimit,
      },
    }),
    [config.token, mentionConnected, mentionHubOrigin, mentionRepositoryId, mentionPrototypeId],
  )
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [filters, setFilters] = useState(DEFAULT_REVIEW_COMMENT_FILTERS)
  const [showPins, setShowPins] = useState(true)
  const [previewRoute, setPreviewRoute] = useState<ReviewRoute | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [commentLoadError, setCommentLoadError] = useState("")
  const [createError, setCreateError] = useState("")
  const [commentError, setCommentError] = useState("")
  useReviewError(commentError)
  const [failureDetails, setFailureDetails] = useState<ReadonlyMap<string, string>>(new Map())
  const [disconnectWarning, setDisconnectWarning] = useState("")
  const [loading, setLoading] = useState(false)
  const [commentsLoadFailed, setCommentsLoadFailed] = useState(false)
  const [hubEditorOpen, setHubEditorOpen] = useState(false)
  const editHubButtonRef = useRef<HTMLButtonElement>(null)
  const previousHubEditorOpen = useRef(hubEditorOpen)
  const requiredInputRef = useNativeRequired<HTMLInputElement>(true)
  const [hubOrigin, setHubOrigin] = useState(
    status?.hubOrigin || (status?.discovery?.mismatch && status.discovery.origin) || "",
  )
  const [savingHub, setSavingHub] = useState(false)
  const [resettingHub, setResettingHub] = useState(false)
  const [disconnectingHub, setDisconnectingHub] = useState(false)
  const [savingMetadata, setSavingMetadata] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [startPage, setStartPage] = useState("")
  const [editing, setEditing] = useState(false)
  const [draftIdentity, setDraftIdentity] = useState<string | null>(null)
  const [draftScope, setDraftScope] = useState<string | null>(null)
  const [draftActive, setDraftActive] = useState(false)
  const [markers, setMarkers] = useState<
    Map<
      number,
      {
        x: number
        y: number
        rect: {
          x: number
          y: number
          width: number
          height: number
        }
      }
    >
  >(new Map())
  const [bridgeReady, setBridgeReady] = useState(false)
  const [bridgeProblem, setBridgeProblem] = useState("")
  const [selectionMode, setSelectionMode] = useState<"comment" | null>(null)
  const [preparingSelection, setPreparingSelection] = useState(false)
  const [selectedAnchor, setSelectedAnchor] = useState<ReviewAnchor | null>(null)
  const [selectionFailure, setSelectionFailure] = useState<
    "element-unavailable" | "area-too-small" | "area-unavailable" | null
  >(null)
  useReviewError(status?.reviewError || status?.localCommentsError)
  const [mutation, setMutation] = useState<ReviewCommentMutation | null>(null)
  const mutationRef = useRef(false)
  const commentMutationRevisionRef = useRef(0)
  const commentMutationPendingRef = useRef(false)
  const commentLoadRevisionRef = useRef(0)
  const commentRefreshFailuresRef = useRef(0)
  const commentsLoadedRef = useRef(false)
  const remoteCommentsCurrentRef = useRef(false)
  const conversationDrafts = useRef(new Map<number, ReviewConversationDraft>())
  const conversationDraftScopeRef = useRef("")
  const commentReadPendingRef = useRef<number | null>(null)
  const commentRefreshQueuedRef = useRef(false)
  const deniedCommentScopeRef = useRef<string | null>(null)
  const [deniedCommentScope, setDeniedCommentScope] = useState<string | null>(null)
  const commentIdentityRef = useRef("")
  const bridgeNonceRef = useRef("")
  const selectionRevisionRef = useRef<HubStatus["reviewRevision"]>(undefined)
  // The composer describes the revision this comment will be saved to, not the latest status.
  const [selectionRevision, setSelectionRevision] = useState<HubStatus["reviewRevision"]>()
  const captureSelectionRevision = useCallback((revision: HubStatus["reviewRevision"]) => {
    selectionRevisionRef.current = revision
    setSelectionRevision(revision)
  }, [])
  const pendingSelectionAnchorRef = useRef<ReviewAnchor | null>(null)
  const selectionRequestRef = useRef(0)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const commentsButtonRef = useRef<HTMLButtonElement>(null)
  const restoreReviewFocusRef = useRef(false)
  const identityRef = useRef("")
  const scopeEpochRef = useRef(0)
  const connectedIdentityRef = useRef("")
  const previousOpenRef = useRef(open)
  const refreshTimer = useRef<number | undefined>(undefined)
  const identity = `${status?.hubOrigin ?? ""}/${status?.repository ?? ""}/${status?.branch ?? ""}/${status?.state === "connected" ? (status.prototype?.id ?? "") : ""}/${status?.reviewConnectionId ?? status?.reviewRevision?.connectionId ?? ""}`
  const hubScope = `${status?.hubOrigin ?? ""}/${status?.repository ?? ""}/${status?.branch ?? ""}`
  const previousIdentity = useRef(identity)
  const [lastConnectedPrototype, setLastConnectedPrototype] = useState(
    status?.state === "connected" ? status.prototype : null,
  )
  const reviewRevision = status?.reviewRevision
  const draftRevisionId = reviewRevision?.id
  const commentIdentity = `${identity}/revision/${draftRevisionId ?? ""}`
  const selectedHubOrigin = status
    ? status.hubOrigin || (status.discovery?.mismatch && status.discovery.origin) || ""
    : null
  const previousHubOrigin = useRef(selectedHubOrigin)
  const hubState = status?.state
  const hubStatusFailed = hubState === "unavailable" || hubState === "denied"
  const connectedPrototype = status?.state === "connected" ? status.prototype : null
  useEffect(() => {
    if (status?.state === "connected") setLastConnectedPrototype(status.prototype)
  }, [status])
  const prototype = connectedPrototype ?? (hubStatusFailed ? lastConnectedPrototype : null)
  useEffect(() => {
    if (previousHubEditorOpen.current && !hubEditorOpen) {
      if (hubState === "disconnected") connectionButtonRef?.current?.focus()
      else editHubButtonRef.current?.focus()
    }
    previousHubEditorOpen.current = hubEditorOpen
  }, [connectionButtonRef, hubEditorOpen, hubState])
  useEffect(() => {
    if (selectedHubOrigin === null || previousHubOrigin.current === selectedHubOrigin) return
    const initial = window.setTimeout(() => {
      setHubOrigin(selectedHubOrigin)
      previousHubOrigin.current = selectedHubOrigin
    }, 0)
    return () => window.clearTimeout(initial)
  }, [selectedHubOrigin])
  const commentingRecovery = useCommentingRecovery({
    identity,
    enabled: status?.repositoryAuthorized === true,
    ready: bridgeReady,
    bridgeProblem,
    token: config.token,
  })
  const comments = useMemo(
    () => (commentState.identity === commentIdentity ? commentState.items : []),
    [commentState, commentIdentity],
  )
  const threads = useMemo(() => groupReviewCommentsIntoThreads(comments), [comments])
  const deletedThreads = useRestorableReviewThreads(comments)
  const participants = useMemo(() => {
    const byLogin = new Map(
      threads.flatMap((thread) =>
        thread.participants.map((participant) => [participant.login.toLowerCase(), participant]),
      ),
    )
    return Array.from(byLogin.values()).sort((first, second) =>
      (first.name || first.login).localeCompare(second.name || second.login),
    )
  }, [threads])
  const markerResolutions = useMemo(() => {
    const resolutions = new Map<number, AnchorResolution>()
    for (const thread of threads) {
      const commentId = thread.root.id
      const point = markers.get(commentId)
      if (point) {
        resolutions.set(commentId, {
          commentId,
          status: "resolved" as const,
          point,
          rect: point.rect,
        })
      } else if (bridgeReady) {
        const route = thread.root.anchor.route
        resolutions.set(commentId, {
          commentId,
          status:
            previewRoute &&
            (route.pathname !== previewRoute.pathname ||
              route.search !== previewRoute.search ||
              route.hash !== previewRoute.hash)
              ? ("route-mismatch" as const)
              : ("missing" as const),
        })
      }
    }
    return resolutions
  }, [bridgeReady, markers, previewRoute, threads])
  const active = threads.find((thread) => thread.root.id === selected)
  const needsConnection =
    status?.state === "disconnected" ||
    status?.state === "pairing" ||
    status?.state === "unconfigured"
  const buildAuthorLogin = prototype?.build?.author.login
  const buildAuthorProfileUrl =
    buildAuthorLogin && githubLoginPattern.test(buildAuthorLogin.replace(/\[bot\]$/, ""))
      ? `https://github.com/${encodeURIComponent(buildAuthorLogin)}`
      : null
  const buildAuthorLabel =
    prototype?.build?.author.name?.trim() ||
    (buildAuthorProfileUrl ? buildAuthorLogin : null) ||
    copy.unknownCommitAuthor
  const canManage = prototype?.canEdit && prototype.registered
  const prototypeId = prototype?.id
  const currentBuild = prototype?.build ?? null
  const viewerLogin = prototype?.viewerLogin || status?.viewerLogin
  // Drafts belong to the reviewer, not the connection, so they survive reconnecting.
  const draftOwner = prototype?.viewerId ?? status?.viewerId ?? viewerLogin
  const conversationDraftScope = viewerLogin
    ? `${status?.hubOrigin}/${status?.repository}/${status?.branch}/${prototypeId ?? ""}/${draftOwner}`
    : null
  useLayoutEffect(() => {
    if (!conversationDraftScope) return
    if (conversationDraftScopeRef.current !== conversationDraftScope)
      conversationDrafts.current.clear()
    conversationDraftScopeRef.current = conversationDraftScope
  }, [conversationDraftScope])
  const visibleThreads = useMemo(
    () =>
      viewerLogin
        ? threads.filter((thread) =>
            reviewThreadMatchesFilters(thread, {
              filters,
              viewerLogin,
              selectedBuildNumber: draftRevisionId ? null : currentBuild?.number,
              selectedDraftRevisionId: draftRevisionId,
              route: previewRoute,
            }),
          )
        : threads,
    [currentBuild?.number, draftRevisionId, filters, previewRoute, viewerLogin, threads],
  )
  const visibleThreadCount = visibleThreads.length
  const hasUnreadVisibleThreads = visibleThreads.some((thread) => thread.unread)
  const canCreateComment = Boolean(
    reviewRevision && !status?.reviewError && deniedCommentScope !== identity,
  )
  const canLoadComments =
    Boolean(status?.repositoryAuthorized && status.branch && status.viewerLogin) ||
    Boolean(connectedPrototype)
  const selectionUnavailable =
    selectedAnchor !== null || draftActive || mutation !== null || selectionDisabled
  const selectionBlocked = selectionUnavailable || preparingSelection
  const composerOpen = selectedAnchor !== null
  useLayoutEffect(() => {
    onComposerOpenChange?.(composerOpen)
  }, [composerOpen, onComposerOpenChange])

  useLayoutEffect(() => {
    onInteractionChange?.(
      selectedAnchor !== null ||
        draftActive ||
        mutation !== null ||
        preparingSelection ||
        selectionMode !== null ||
        active !== undefined,
    )
  }, [
    selectedAnchor,
    draftActive,
    mutation,
    preparingSelection,
    selectionMode,
    active,
    onInteractionChange,
  ])
  const hubVisible = open && !commentsOpen
  const reviewControlsTarget =
    typeof document === "undefined" ? null : document.getElementById("canvas-review-controls")
  const selectedAnchorPoint = getSelectedAnchorPoint(selectedAnchor)
  const commentTargetMoved =
    selectedAnchor && previewRoute && !reviewRoutesMatch(selectedAnchor.route, previewRoute)
  useLayoutEffect(() => {
    identityRef.current = identity
    scopeEpochRef.current += 1
    if (status?.state === "connected") connectedIdentityRef.current = identity
    // A denied status keeps the last connected scope stopped until the connection or target changes.
    if (status?.state === "denied" && connectedIdentityRef.current) {
      deniedCommentScopeRef.current = connectedIdentityRef.current
      setDeniedCommentScope(connectedIdentityRef.current)
    } else if (
      (status?.state === "connected" || status?.state === "undiscovered") &&
      deniedCommentScopeRef.current !== identity
    ) {
      deniedCommentScopeRef.current = null
      setDeniedCommentScope(null)
    }
    selectionRequestRef.current += 1
    restoreReviewFocusRef.current = false
    return () => {
      scopeEpochRef.current += 1
      window.clearTimeout(refreshTimer.current)
    }
  }, [identity, status?.state])
  useLayoutEffect(() => {
    commentIdentityRef.current = commentIdentity
    commentLoadRevisionRef.current += 1
    commentReadPendingRef.current = null
    commentRefreshQueuedRef.current = false
    commentRefreshFailuresRef.current = 0
    commentsLoadedRef.current = false
    remoteCommentsCurrentRef.current = false
  }, [commentIdentity])
  useLayoutEffect(() => {
    if (open) closeButtonRef.current?.focus({ preventScroll: true })
  }, [open])
  useLayoutEffect(() => {
    if (!selectedAnchor && !mutation && !draftActive && restoreReviewFocusRef.current) {
      restoreReviewFocusRef.current = false
      commentsButtonRef.current?.focus({ preventScroll: true })
    }
  }, [selectedAnchor, mutation, draftActive])
  useEffect(() => {
    const wasOpen = previousOpenRef.current
    previousOpenRef.current = open
    if (!open || wasOpen || !commentsOpen) return
    if (draftActive) {
      onClose()
      return
    }
    const timeout = window.setTimeout(() => {
      setCommentsOpen(false)
      setSelected(null)
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [commentsOpen, draftActive, onClose, open])
  useLayoutEffect(() => {
    if (!open) return
    function handleEscape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest(`${dialogRoleSelector}, dialog, [role="menu"]`))
      )
        return
      event.preventDefault()
      onClose()
    }
    document.addEventListener("keydown", handleEscape, true)
    return () => document.removeEventListener("keydown", handleEscape, true)
  }, [open, onClose])
  const editingCurrent =
    editing && (draftIdentity === identity || (hubStatusFailed && draftScope === hubScope))
  const anchorKey = JSON.stringify(
    reviewActive ? threads.map(({ root }) => ({ id: root.id, anchor: root.anchor })) : [],
  )
  const denyComments = useCallback(
    (message: string = copy.commentAccessDenied) => {
      deniedCommentScopeRef.current = identity
      setDeniedCommentScope(identity)
      commentLoadRevisionRef.current += 1
      commentRefreshQueuedRef.current = false
      setCommentState({ identity: commentIdentityRef.current, items: [] })
      setCommentsLoadFailed(true)
      setLoading(false)
      setCommentLoadError(message)
    },
    [identity],
  )
  const loadComments = useCallback(
    async (background = false, localRefresh = false) => {
      if (
        !canLoadComments ||
        deniedCommentScopeRef.current === identity ||
        commentIdentityRef.current !== commentIdentity
      )
        return
      if (
        commentMutationPendingRef.current ||
        mutationRef.current ||
        commentReadPendingRef.current !== null
      ) {
        commentRefreshQueuedRef.current = true
        return
      }
      // Local-only refreshes rely on the last full read, so retry Hub until one succeeds.
      const localOnly = localRefresh && remoteCommentsCurrentRef.current
      const requestedIdentity = commentIdentity
      const loadRevision = ++commentLoadRevisionRef.current
      commentReadPendingRef.current = loadRevision
      const commentMutationRevision = commentMutationRevisionRef.current
      if (!background) {
        setLoading(true)
        setCommentsLoadFailed(false)
      }
      try {
        const query = new URLSearchParams()
        if (draftRevisionId) query.set("local_revision_id", String(draftRevisionId))
        if (localOnly) query.set("local_only", "true")
        const collection = REVIEW_COMMENTS_SCHEMA.parse(
          await request(`/api/hub/comments${query.size ? `?${query}` : ""}`, config.token),
        )
        if (
          commentIdentityRef.current !== requestedIdentity ||
          commentLoadRevisionRef.current !== loadRevision ||
          commentMutationRevisionRef.current !== commentMutationRevision
        )
          return
        setCommentState((previous) => ({
          identity: requestedIdentity,
          items: localOnly
            ? [
                ...(previous.identity === requestedIdentity
                  ? previous.items.filter(
                      (comment) => comment.kind !== "root" || comment.draftRevisionId == null,
                    )
                  : []),
                ...collection.comments,
              ]
            : collection.comments,
        }))
        commentsLoadedRef.current = true
        if (!localOnly) remoteCommentsCurrentRef.current = true
        commentRefreshFailuresRef.current = 0
        setCommentsLoadFailed(false)
        setCommentLoadError("")
      } catch (cause) {
        if (
          commentIdentityRef.current === requestedIdentity &&
          commentLoadRevisionRef.current === loadRevision &&
          commentMutationRevisionRef.current === commentMutationRevision
        ) {
          if (!localOnly) remoteCommentsCurrentRef.current = false
          const accessDenied =
            cause instanceof Error &&
            "statusCode" in cause &&
            (cause.statusCode === 401 || cause.statusCode === 403)
          if (accessDenied) {
            denyComments(cause instanceof Error ? cause.message : copy.commentAccessDenied)
            return
          }
          commentRefreshFailuresRef.current += 1
          if (!background || !commentsLoadedRef.current || commentRefreshFailuresRef.current >= 2) {
            setCommentsLoadFailed(true)
            setCommentLoadError(cause instanceof Error ? cause.message : String(cause))
          }
        }
      } finally {
        if (
          commentIdentityRef.current === requestedIdentity &&
          commentReadPendingRef.current === loadRevision
        ) {
          commentReadPendingRef.current = null
          if (commentRefreshQueuedRef.current && deniedCommentScopeRef.current !== identity) {
            commentRefreshQueuedRef.current = false
            refreshTimer.current = window.setTimeout(() => void loadCommentsRef.current(true), 0)
          }
        }
        if (
          commentIdentityRef.current === requestedIdentity &&
          commentLoadRevisionRef.current === loadRevision &&
          commentMutationRevisionRef.current === commentMutationRevision
        ) {
          setLoading(false)
        }
      }
    },
    [config.token, draftRevisionId, canLoadComments, commentIdentity, identity, denyComments],
  )
  const loadCommentsRef = useRef(loadComments)
  useLayoutEffect(() => {
    loadCommentsRef.current = loadComments
  }, [loadComments])
  useEffect(() => {
    if (previousIdentity.current === identity) return
    previousIdentity.current = identity
    const hasHubScope = Boolean(status?.hubOrigin && status.repository && status.branch)
    const preserveMetadataDraft =
      editing && (draftScope === hubScope || (!hasHubScope && draftScope !== null))
    const initial = window.setTimeout(() => {
      setCommentState({ identity: commentIdentityRef.current, items: [] })
      setCommentsOpen(false)
      setFilters(DEFAULT_REVIEW_COMMENT_FILTERS)
      setShowPins(true)
      setPreviewRoute(null)
      setSelected(null)
      setDraftActive(false)
      if (preserveMetadataDraft) {
        if (hasHubScope) setDraftIdentity(identity)
      } else {
        setEditing(false)
        setDraftIdentity(null)
        setDraftScope(null)
        setName("")
        setDescription("")
      }
      setMutation(null)
      mutationRef.current = false
      commentMutationPendingRef.current = false
      commentMutationRevisionRef.current += 1
      setMarkers(new Map())
      setBridgeReady(false)
      setSelectionMode(null)
      setPreparingSelection(false)
      setSelectedAnchor(null)
      setSelectionFailure(null)
      setCreateError("")
      setCommentError("")
      setFailureDetails(new Map())
      setCommentsLoadFailed(false)
    }, 0)
    return () => window.clearTimeout(initial)
  }, [draftScope, editing, hubScope, identity, status])
  useEffect(() => {
    if (!canLoadComments) return
    const initial = window.setTimeout(() => void loadComments(), 0)
    return () => window.clearTimeout(initial)
  }, [canLoadComments, loadComments])
  const liveConnectionId = status?.reviewConnectionId ?? status?.reviewRevision?.connectionId
  useCanvasReviewUpdates({
    enabled: canLoadComments && deniedCommentScope !== identity,
    scope:
      status?.state === "connected" && prototypeId && liveConnectionId
        ? new URLSearchParams({
            prototypeId: String(prototypeId),
            connectionId: liveConnectionId,
            branch: status.branch ?? "",
            hubOrigin: status.hubOrigin ?? "",
            repository: status.repository ?? "",
          }).toString()
        : null,
    token: config.token,
    refresh: (localOnly) => void loadComments(true, localOnly),
    deny: () => denyComments(),
  })
  const sendBridge = useCallback(
    (type: string, payload: Record<string, unknown> = {}) => {
      const frame = frameRef.current
      if (!frame?.contentWindow || !bridgeNonceRef.current) return false
      frame.contentWindow.postMessage(
        { type, nonce: bridgeNonceRef.current, ...payload },
        new URL(config.previewUrl ?? config.prototypeUrl).origin,
      )
      return true
    },
    [config.prototypeUrl, config.previewUrl, frameRef],
  )
  const startSelection = useCallback(async () => {
    if (!bridgeReady || !canCreateComment || selectionUnavailable) return
    onActivate?.()
    const requestedIdentity = identity
    const selectionRequest = ++selectionRequestRef.current
    captureSelectionRevision(undefined)
    pendingSelectionAnchorRef.current = null
    setPreparingSelection(true)
    setCreateError("")
    setSelected(null)
    setSelectionFailure(null)
    setSelectionMode("comment")
    onClose()
    try {
      const next = await request<HubStatus>("/api/hub/status", config.token)
      if (
        identityRef.current !== requestedIdentity ||
        selectionRequestRef.current !== selectionRequest
      )
        return
      if (
        (!next.repositoryAuthorized && next.state !== "connected") ||
        next.prototype?.id !== prototypeId ||
        next.hubOrigin !== status?.hubOrigin ||
        next.repository !== status?.repository ||
        next.branch !== status?.branch ||
        !next.reviewRevision
      )
        throw new Error(next.reviewError || copy.commentPreparationFailed)
      captureSelectionRevision(next.reviewRevision)
      if (pendingSelectionAnchorRef.current) {
        setSelectedAnchor(pendingSelectionAnchorRef.current)
        pendingSelectionAnchorRef.current = null
        setSelectionMode(null)
      }
    } catch (cause) {
      if (
        identityRef.current === requestedIdentity &&
        selectionRequestRef.current === selectionRequest
      ) {
        pendingSelectionAnchorRef.current = null
        sendBridge("replica:canvas:cancel-selection")
        sendBridge("replica:canvas:clear-selection")
        setSelectionMode(null)
        setCreateError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (selectionRequestRef.current === selectionRequest) setPreparingSelection(false)
    }
  }, [
    captureSelectionRevision,
    onActivate,
    bridgeReady,
    canCreateComment,
    config.token,
    identity,
    onClose,
    prototypeId,
    selectionUnavailable,
    sendBridge,
    status,
  ])
  const cancelSelection = useCallback(() => {
    if (!selectionMode) return
    selectionRequestRef.current += 1
    captureSelectionRevision(undefined)
    pendingSelectionAnchorRef.current = null
    setPreparingSelection(false)
    sendBridge("replica:canvas:cancel-selection")
    sendBridge("replica:canvas:clear-selection")
    setSelectionMode(null)
  }, [captureSelectionRevision, selectionMode, sendBridge])
  function openThread(thread: ReviewThread) {
    cancelSelection()
    setSelected(thread.root.id)
  }
  const toggleCommentSelection = useEffectEvent(() => {
    if (
      !bridgeReady ||
      !canCreateComment ||
      selectionUnavailable ||
      open ||
      document.querySelector(`${dialogRoleSelector}, dialog[open], [role="menu"]`)
    )
      return false
    if (selectionMode) cancelSelection()
    else void startSelection()
    return true
  })
  const toggleCommentVisibility = useCallback(() => {
    if (
      !canLoadComments ||
      !bridgeReady ||
      selectionBlocked ||
      selectionMode !== null ||
      document.querySelector(`${dialogRoleSelector}, dialog[open]`)
    )
      return
    if (reviewActive) setShowPins((visible) => !visible)
    else {
      setShowPins(true)
      onActivate?.()
    }
  }, [bridgeReady, canLoadComments, onActivate, reviewActive, selectionBlocked, selectionMode])
  const handleCommentsShortcut = useEffectEvent(() => {
    if (
      !canLoadComments ||
      !reviewControlsTarget ||
      selectionUnavailable ||
      document.querySelector(`${dialogRoleSelector}, dialog[open]`)
    )
      return false
    toggleComments()
    return true
  })
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (
        (isAnnotationShortcut(event, "c") && toggleCommentSelection()) ||
        (isAnnotationShortcut(event, "c", true) &&
          !document.querySelector('[role="menu"]') &&
          handleCommentsShortcut())
      )
        event.preventDefault()
    }
    window.addEventListener("keydown", keydown)
    return () => window.removeEventListener("keydown", keydown)
  }, [])
  useEffect(() => {
    if (!bridgeReady) return
    const frame = frameRef.current
    const nonce = bridgeNonceRef.current
    const origin = new URL(config.previewUrl ?? config.prototypeUrl).origin
    const commentShortcut = canCreateComment && !selectionUnavailable && !open
    const pinsShortcut = canLoadComments && !selectionUnavailable
    frame?.contentWindow?.postMessage(
      { type: "replica:canvas:request-ready", nonce, commentShortcut, pinsShortcut },
      origin,
    )
    return () => {
      frame?.contentWindow?.postMessage(
        {
          type: "replica:canvas:request-ready",
          nonce,
          commentShortcut: false,
          pinsShortcut: false,
        },
        origin,
      )
    }
  }, [
    bridgeReady,
    canCreateComment,
    canLoadComments,
    config.previewUrl,
    config.prototypeUrl,
    frameRef,
    open,
    selectionUnavailable,
  ])
  const clearSelection = useCallback(() => {
    selectionRequestRef.current += 1
    captureSelectionRevision(undefined)
    pendingSelectionAnchorRef.current = null
    setPreparingSelection(false)
    sendBridge("replica:canvas:clear-selection")
    setSelectedAnchor(null)
    setSelectionFailure(null)
    setCreateError("")
  }, [captureSelectionRevision, sendBridge])
  const receiveSelection = useEffectEvent((data: Record<string, unknown>) => {
    if (!reviewActive || !selectionMode) return
    if (data.type === "replica:canvas:selected") {
      const parsed = REVIEW_ANCHOR_SCHEMA.safeParse(data.anchor)
      if (!parsed.success) {
        cancelSelection()
        setSelectionFailure(
          isRecord(data.anchor) && data.anchor.kind === "area"
            ? "area-unavailable"
            : "element-unavailable",
        )
        return
      }
      if (preparingSelection) pendingSelectionAnchorRef.current = parsed.data
      else {
        setSelectedAnchor(parsed.data)
        setSelectionMode(null)
      }
      setSelectionFailure(null)
    } else if (
      data.type === "replica:canvas:selection-failed" &&
      (data.reason === "element-unavailable" ||
        data.reason === "area-too-small" ||
        data.reason === "area-unavailable")
    ) {
      cancelSelection()
      setSelectionFailure(data.reason)
    } else if (data.type === "replica:canvas:selection-cancelled" && data.reason !== "command") {
      cancelSelection()
    }
  })
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) {
      setMarkers(new Map())
      setBridgeReady(false)
      return
    }
    const origin = new URL(config.previewUrl ?? config.prototypeUrl).origin
    const anchors = JSON.parse(anchorKey) as {
      id: number
      anchor: unknown
    }[]
    const anchorIds = new Set(anchors.map(({ id }) => id))
    let lastResponse = Date.now()
    let incompatible = false
    function requestBridgeState() {
      bridgeNonceRef.current = crypto.randomUUID()
      lastResponse = Date.now()
      incompatible = false
      setBridgeReady(false)
      setBridgeProblem("")
      setMarkers(new Map())
      frame?.contentWindow?.postMessage(
        { type: "replica:canvas:request-ready", nonce: bridgeNonceRef.current },
        origin,
      )
      resolveAnchors()
    }
    function resolveAnchors() {
      if (anchors.length)
        frame?.contentWindow?.postMessage(
          {
            type: "replica:canvas:resolve",
            nonce: bridgeNonceRef.current,
            anchors,
          },
          origin,
        )
    }
    function receive(event: MessageEvent) {
      const data: unknown = event.data
      if (
        event.source !== frame?.contentWindow ||
        event.origin !== origin ||
        !isRecord(data) ||
        data.nonce !== bridgeNonceRef.current
      )
        return
      if (data.type === "replica:canvas:bridge-error") {
        setBridgeReady(false)
        setBridgeProblem(copy.commentingMissing)
        return
      }
      if (data.type === "replica:canvas:ready") {
        if (data.protocolVersion !== 1) {
          incompatible = true
          setBridgeReady(false)
          setBridgeProblem(copy.commentingIncompatible)
          return
        }
        if (!reviewRoute(data.route)) return
        lastResponse = Date.now()
        incompatible = false
        setBridgeReady(true)
        setBridgeProblem("")
        setPreviewRoute(reviewRoute(data.route))
        onRouteChange?.(reviewRoute(data.route)!, data.replaceRoute === true)
        return
      }
      if (incompatible) return
      if (data.type === "replica:canvas:comment-cycle-requested") {
        if (document.activeElement === frame && navigator.userActivation?.isActive === true)
          toggleCommentSelection()
        return
      }
      if (data.type === "replica:canvas:comment-visibility-toggle-requested") {
        if (
          document.activeElement === frame &&
          navigator.userActivation?.isActive === true &&
          !document.querySelector('[role="menu"]')
        )
          handleCommentsShortcut()
        return
      }
      if (data.type === "replica:canvas:conversation-dismiss-requested") {
        window.dispatchEvent(new Event("replica:review-dismiss"))
        return
      }
      if (data.type === "replica:canvas:resolved") {
        if (data.protocolVersion !== 1 || !reviewRoute(data.route)) return
        if (!Array.isArray(data.results)) return
        lastResponse = Date.now()
        setBridgeReady(true)
        setBridgeProblem("")
        setPreviewRoute(reviewRoute(data.route))
        onRouteChange?.(reviewRoute(data.route)!, data.replaceRoute === true)
        const next = new Map<
          number,
          {
            x: number
            y: number
            rect: {
              x: number
              y: number
              width: number
              height: number
            }
          }
        >()
        for (const entry of data.results as unknown[]) {
          if (
            !isRecord(entry) ||
            typeof entry.id !== "number" ||
            typeof entry.x !== "number" ||
            typeof entry.y !== "number" ||
            !anchorIds.has(entry.id) ||
            !Number.isFinite(entry.x) ||
            !Number.isFinite(entry.y) ||
            entry.x < 0 ||
            entry.y < 0 ||
            entry.x > frame.clientWidth ||
            entry.y > frame.clientHeight
          )
            continue
          const rect =
            isRecord(entry.rect) &&
            typeof entry.rect.x === "number" &&
            typeof entry.rect.y === "number" &&
            typeof entry.rect.width === "number" &&
            typeof entry.rect.height === "number" &&
            Number.isFinite(entry.rect.x) &&
            Number.isFinite(entry.rect.y) &&
            Number.isFinite(entry.rect.width) &&
            Number.isFinite(entry.rect.height) &&
            entry.rect.width >= 0 &&
            entry.rect.height >= 0
              ? {
                  x: entry.rect.x,
                  y: entry.rect.y,
                  width: entry.rect.width,
                  height: entry.rect.height,
                }
              : { x: entry.x, y: entry.y, width: 0, height: 0 }
          next.set(entry.id, { x: entry.x, y: entry.y, rect })
        }
        setMarkers(next)
        return
      }
      receiveSelection(data)
    }
    function onFrameLoad() {
      selectionRequestRef.current += 1
      pendingSelectionAnchorRef.current = null
      setPreparingSelection(false)
      setSelectionMode(null)
      setSelectionFailure(null)
      requestBridgeState()
    }
    frame.addEventListener("load", onFrameLoad)
    window.addEventListener("message", receive)
    requestBridgeState()
    const interval = window.setInterval(() => {
      if (Date.now() - lastResponse >= 20000) {
        setBridgeReady(false)
        setMarkers(new Map())
        setBridgeProblem(incompatible ? copy.commentingIncompatible : copy.commentingMissing)
      }
      frame.contentWindow?.postMessage(
        { type: "replica:canvas:request-ready", nonce: bridgeNonceRef.current },
        origin,
      )
      resolveAnchors()
    }, 2000)
    return () => {
      frame.removeEventListener("load", onFrameLoad)
      window.removeEventListener("message", receive)
      window.clearInterval(interval)
    }
  }, [
    identity,
    anchorKey,
    config.prototypeUrl,
    config.previewUrl,
    frameRef,
    onRouteChange,
    sendBridge,
  ])
  useEffect(() => {
    if (selectionMode && reviewActive && !pendingSelectionAnchorRef.current)
      sendBridge("replica:canvas:select", { mode: "comment" })
  }, [selectionMode, reviewActive, sendBridge])
  async function change(
    path: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: object,
    action?: ReviewCommentMutation,
    failure?: {
      action: ReviewConversationAction
      commentId: number
    },
  ) {
    if (deniedCommentScopeRef.current === identity) return false
    const requestedIdentity = identity
    const requestedEpoch = scopeEpochRef.current
    const failureKey = failure ? `${failure.action}:${failure.commentId}` : null
    const requestedCommentIdentity = commentIdentity
    const updatesImmediately =
      action?.kind === "add-reaction" ||
      action?.kind === "remove-reaction" ||
      action?.kind === "mark-unread"
    let saved = false
    if (action) {
      if (mutationRef.current) return false
      mutationRef.current = true
      setMutation(action)
    }
    if (updatesImmediately) {
      commentMutationPendingRef.current = true
      commentMutationRevisionRef.current += 1
    }
    setCommentError("")
    if (failureKey)
      setFailureDetails((current) => {
        if (!current.has(failureKey)) return current
        const next = new Map(current)
        next.delete(failureKey)
        return next
      })
    try {
      const result = await request(`/api/hub/comments/${path}`, config.token, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      if (
        scopeEpochRef.current !== requestedEpoch ||
        deniedCommentScopeRef.current === requestedIdentity
      )
        return false
      if (updatesImmediately) {
        const changed = REVIEW_COMMENT_MUTATION_SCHEMA.parse(result)
        setCommentState((previous) => {
          if (previous.identity !== requestedCommentIdentity) return previous
          const merged = new Map(previous.items.map((comment) => [comment.id, comment]))
          for (const comment of changed.comments) merged.set(comment.id, comment)
          return { identity: requestedCommentIdentity, items: [...merged.values()] }
        })
      }
      saved = true
      return true
    } catch (cause) {
      if (
        scopeEpochRef.current === requestedEpoch &&
        cause instanceof Error &&
        "statusCode" in cause &&
        (cause.statusCode === 401 || cause.statusCode === 403)
      )
        denyComments()
      // The conversation reports each failed action itself, with the rate limit detail.
      if (
        failureKey &&
        scopeEpochRef.current === requestedEpoch &&
        cause instanceof Error &&
        "statusCode" in cause &&
        cause.statusCode === 429
      )
        setFailureDetails((current) => new Map(current).set(failureKey, cause.message))
      return false
    } finally {
      if (action && scopeEpochRef.current === requestedEpoch) {
        if (updatesImmediately) {
          commentMutationPendingRef.current = false
          commentMutationRevisionRef.current += 1
        }
        mutationRef.current = false
        setMutation(null)
      }
      if (
        scopeEpochRef.current === requestedEpoch &&
        (saved || updatesImmediately || commentRefreshQueuedRef.current)
      ) {
        commentRefreshQueuedRef.current = false
        // Let the conversation clear its saved draft before updating the thread.
        refreshTimer.current = window.setTimeout(() => void loadCommentsRef.current(true), 0)
      }
    }
  }
  function restoreComment(id: number) {
    return change(
      `${id}/restore`,
      "POST",
      undefined,
      { kind: "restore", commentId: id },
      { action: "restore", commentId: id },
    )
  }
  async function createComment(body: string) {
    if (deniedCommentScopeRef.current === identity) {
      setCreateError(copy.commentAccessDenied)
      return false
    }
    const selectedRevision = selectionRevisionRef.current
    if (!selectedRevision || !selectedAnchor || commentTargetMoved || mutationRef.current)
      return false
    const requestedIdentity = identity
    const requestedEpoch = scopeEpochRef.current
    const requestedCommentIdentity = commentIdentity
    mutationRef.current = true
    setMutation({ kind: "create" })
    setCreateError("")
    setCommentError("")
    try {
      const result = REVIEW_COMMENT_MUTATION_SCHEMA.parse(
        await request("/api/hub/comments", config.token, {
          method: "POST",
          body: JSON.stringify({
            review_revision: selectedRevision,
            review_comment: {
              body,
              anchor: selectedAnchor,
            },
          }),
        }),
      )
      if (
        scopeEpochRef.current !== requestedEpoch ||
        deniedCommentScopeRef.current === requestedIdentity
      )
        return false
      const root = result.comments.find((comment) => comment.kind === "root")
      if (!root) return false
      const visibleHere = root.buildNumber !== null || root.draftRevisionId === draftRevisionId
      if (visibleHere) {
        setCommentState((previous) => {
          if (previous.identity !== requestedCommentIdentity) return previous
          const merged = new Map(previous.items.map((comment) => [comment.id, comment]))
          for (const comment of result.comments) merged.set(comment.id, comment)
          return { identity: requestedCommentIdentity, items: [...merged.values()] }
        })
      }
      const openThread = visibleHere && commentIdentityRef.current === requestedCommentIdentity
      restoreReviewFocusRef.current = !openThread
      clearSelection()
      if (openThread) setSelected(root.id)
      void onStatusChange()
        .then(() => {
          if (scopeEpochRef.current === requestedEpoch) return loadCommentsRef.current()
        })
        .catch((cause: unknown) => {
          if (scopeEpochRef.current === requestedEpoch) {
            const message = cause instanceof Error ? cause.message : String(cause)
            setCommentError(copy.commentRefreshFailed(message))
          }
        })
      return true
    } catch (cause) {
      if (scopeEpochRef.current === requestedEpoch) {
        if (
          cause instanceof Error &&
          "statusCode" in cause &&
          (cause.statusCode === 401 || cause.statusCode === 403)
        )
          denyComments()
        // The composer reports the failure with this message.
        setCreateError(cause instanceof Error ? cause.message : String(cause))
      }
      return false
    } finally {
      if (scopeEpochRef.current === requestedEpoch) {
        mutationRef.current = false
        setMutation(null)
        if (commentRefreshQueuedRef.current) {
          commentRefreshQueuedRef.current = false
          refreshTimer.current = window.setTimeout(() => void loadCommentsRef.current(true), 0)
        }
      }
    }
  }
  function toggleComments() {
    if (selectionUnavailable) return
    if (commentsOpen && reviewActive) {
      setSelected(null)
      setCommentsOpen(false)
      return
    }
    onActivate?.()
    setCommentsOpen(true)
    if (open) onClose()
  }
  function disconnectHub() {
    if (savingMetadata || savingHub || resettingHub || disconnectingHub) return
    setDisconnectingHub(true)
    setDisconnectWarning("")
    void request("/api/hub/disconnect", config.token, {
      method: "POST",
      body: "{}",
    })
      .then(async () => {
        await onStatusChange()
        setHubEditorOpen(false)
        onDisconnected?.()
      })
      .catch((cause: unknown) => {
        setDisconnectWarning(copy.disconnectFailed(status?.hubOrigin || "", errorMessage(cause)))
        setHubEditorOpen(true)
      })
      .finally(() => setDisconnectingHub(false))
  }
  const branchUrl =
    // Local Hub development repositories have no GitHub page.
    status?.repository && status.branch && status.discovery?.state !== "local"
      ? `https://github.com/${status.repository
          .split("/")
          .map((segment) => encodeURIComponent(segment))
          .join("/")}/tree/${encodeURIComponent(status.branch)}`
      : null
  const branchControl =
    status?.branch && branchUrl ? (
      <a
        className="canvas-hub-publication__branch"
        href={branchUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${status.branch} on GitHub`}
      >
        <GitBranchIcon size={16} aria-hidden="true" />
        <span>{status.branch}</span>
      </a>
    ) : status?.branch ? (
      <span className="canvas-hub-publication__branch">
        <GitBranchIcon size={16} aria-hidden="true" />
        <span>{status.branch}</span>
      </span>
    ) : null
  const hubOriginControls = (
    <>
      <Heading as="h3" id="canvas-hub-origin-title" variant="small">
        Hub
      </Heading>
      {status &&
      status.state !== "unconfigured" &&
      status.state !== "disconnected" &&
      !hubEditorOpen ? (
        <div className="canvas-hub-origin">
          {status.hubOrigin ? (
            <a
              href={
                prototype
                  ? new URL(
                      `/repositories/${prototype.repositoryId}/prototypes/${prototype.id}`,
                      status.hubOrigin,
                    ).href
                  : status.hubOrigin
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              {status.hubOrigin}
            </a>
          ) : (
            <span>URL unavailable</span>
          )}
        </div>
      ) : null}
      {status &&
      ["connected", "undiscovered", "disconnected", "denied", "unavailable"].includes(
        status.state,
      ) &&
      !hubEditorOpen ? (
        <Button
          ref={editHubButtonRef}
          type="button"
          size="small"
          onClick={() => {
            setHubOrigin(selectedHubOrigin || "")
            setHubEditorOpen(true)
          }}
          variant="invisible"
        >
          {copy.editHub}
        </Button>
      ) : null}
      {hubEditorOpen || status?.state === "unconfigured" ? (
        <form
          className="canvas-hub-origin-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (
              savingHub ||
              resettingHub ||
              savingMetadata ||
              disconnectingHub ||
              (selectedHubOrigin !== null && hubOrigin.trim() === selectedHubOrigin)
            )
              return
            setSavingHub(true)
            setHubEditorOpen(true)
            setError("")
            void onSelectHub(hubOrigin)
              .then(() => {
                setHubEditorOpen(false)
              })
              .catch((cause: unknown) => setError(errorMessage(cause)))
              .finally(() => setSavingHub(false))
          }}
        >
          <div className="canvas-hub-origin-field">
            <FormControl
              required
              disabled={savingHub || resettingHub || savingMetadata || disconnectingHub}
            >
              <FormControl.Label requiredIndicator={false}>{copy.hubUrl}</FormControl.Label>
              <TextInput
                ref={requiredInputRef}
                autoFocus={hubEditorOpen}
                block
                type="url"
                value={hubOrigin}
                placeholder="https://hub.example.com"
                onChange={(event) => setHubOrigin(event.target.value)}
              />
            </FormControl>
            <Button
              type="button"
              size="small"
              className="canvas-icon-button"
              leadingVisual={<SyncIcon size={16} />}
              aria-label={copy.resetHubUrl}
              title={copy.resetHubUrl}
              disabled={savingHub || resettingHub || savingMetadata || disconnectingHub}
              aria-busy={resettingHub}
              onClick={() => {
                setResettingHub(true)
                setError("")
                void request<HubStatus>("/api/hub/discovery", config.token, {
                  method: "POST",
                  body: "{}",
                })
                  .then(async (next) => {
                    if (next.discovery?.state !== "valid" || !next.discovery.origin)
                      throw new Error(next.discovery?.message || copy.resetHubUnavailable)
                    setHubOrigin(next.discovery.origin)
                    await onStatusChange()
                  })
                  .catch((cause: unknown) => setError(errorMessage(cause)))
                  .finally(() => setResettingHub(false))
              }}
              variant="invisible"
            >
              <span className="visually-hidden">{copy.resetHubUrl}</span>
            </Button>
          </div>
          <div className="canvas-hub-form-actions">
            <Button
              type="submit"
              size="small"
              disabled={
                savingHub ||
                resettingHub ||
                savingMetadata ||
                disconnectingHub ||
                (selectedHubOrigin !== null && hubOrigin.trim() === selectedHubOrigin)
              }
            >
              {copy.saveHubEdit}
            </Button>
            {hubEditorOpen && status?.hubOrigin ? (
              <Button
                type="button"
                size="small"
                disabled={savingHub || resettingHub || savingMetadata || disconnectingHub}
                onClick={disconnectHub}
                variant="invisible"
              >
                Disconnect
              </Button>
            ) : null}
            {hubEditorOpen &&
            status?.state !== "unconfigured" &&
            status?.state !== "disconnected" ? (
              <Button
                type="button"
                size="small"
                disabled={savingHub || resettingHub || savingMetadata || disconnectingHub}
                onClick={() => {
                  setHubOrigin(selectedHubOrigin || "")
                  setHubEditorOpen(false)
                }}
                variant="invisible"
              >
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </>
  )
  return (
    <MentionProvider source={mentionSource}>
      {commentingRecovery.visible ? <CommentingRecovery {...commentingRecovery} /> : null}
      {canLoadComments && reviewControlsTarget
        ? createPortal(
            <ButtonGroup
              className="canvas-review-controls"
              role="group"
              aria-label={reviewCommentsCopy.heading}
            >
              <ReviewCommentControl
                bridgeReady={bridgeReady}
                canCreateComment={canCreateComment}
                copy={reviewCommentsCopy}
                selectionBlocked={selectionBlocked}
                selecting={selectionMode !== null}
                visibilityAction={{
                  label: reviewActive && showPins ? copy.hideComments : copy.showComments,
                  onToggle: toggleCommentVisibility,
                }}
                onCancelSelection={cancelSelection}
                onStartSelection={() => void startSelection()}
              />
              <ShortcutTooltip
                text={
                  selectionUnavailable
                    ? reviewCommentsCopy.selectionBlockedLabel
                    : reviewCommentsCopy.heading
                }
                shortcut="Shift C"
                type="description"
              >
                <Button
                  ref={commentsButtonRef}
                  className="canvas-comments-toggle review-shell__comments-toggle"
                  size="small"
                  aria-label={`${reviewCommentsCopy.heading}, ${visibleThreadCount}${hasUnreadVisibleThreads ? `, ${reviewCommentsCopy.unreadLabel}` : ""}`}
                  aria-expanded={commentsOpen && reviewActive}
                  aria-keyshortcuts="Shift+C"
                  count={visibleThreadCount}
                  notificationIndicator={hasUnreadVisibleThreads ? "button" : undefined}
                  disabled={selectionUnavailable}
                  onClick={toggleComments}
                  variant="default"
                />
              </ShortcutTooltip>
            </ButtonGroup>,
            reviewControlsTarget,
          )
        : null}
      {reviewActive && showPins && visibleThreads.length && bridgeReady ? (
        <div className="canvas-marker-layer">
          <ReviewCommentMarkers
            threads={visibleThreads}
            resolutions={markerResolutions}
            selectedThreadId={selected}
            selectionBlocked={draftActive}
            focusSelectedMarker={false}
            showAreaHighlightsOnlyWhenSelected
            copy={reviewCommentsCopy}
            onSelect={openThread}
          />
        </div>
      ) : null}
      <HubSidebar
        className="canvas-hub-panel"
        contentClassName="canvas-hub-content"
        title="Replica Hub"
        label="Hub"
        open={hubVisible}
        closeLabel="Close Hub"
        closeRef={closeButtonRef}
        onClose={onClose}
      >
        {error ? (
          <HubAlert
            className="canvas-hub-alert"
            variant="critical"
            layout="compact"
            title={error}
          />
        ) : null}
        {commentLoadError ? (
          <HubAlert
            className="canvas-hub-alert"
            variant="critical"
            layout="compact"
            title={commentLoadError}
          />
        ) : null}
        {disconnectWarning ? (
          <HubAlert
            className="canvas-hub-alert"
            variant="warning"
            layout="compact"
            title={disconnectWarning}
          />
        ) : null}
        {!status ? <p>Checking Hub connection…</p> : null}
        {!needsConnection && !hubStatusFailed && status?.message ? (
          <p role="status">{status.message}</p>
        ) : null}
        {hubStatusFailed ? (
          <div className="canvas-hub-status">
            <HubAlert
              variant="warning"
              layout="compact"
              title={status?.message || publicationCopy.hubUnavailable}
            />
            <Button
              variant="primary"
              size="small"
              disabled={publicationBusy}
              aria-busy={publicationBusy}
              leadingVisual={publicationBusy ? <SyncIcon size={16} /> : undefined}
              onClick={onRetryPublication || (() => void onStatusChange())}
            >
              {publicationCopy.retry}
            </Button>
          </div>
        ) : null}
        {!needsConnection && !hubStatusFailed && publication && onPublish && onRetryPublication ? (
          <BranchPublication
            publication={publication}
            busy={publicationBusy}
            dirty={dirty}
            onPublish={onPublish}
            onRetry={onRetryPublication}
          />
        ) : null}
        {needsConnection ? (
          <section className="canvas-hub-connection">
            <p>{copy.connectionBeforePublishing}</p>
            <Button
              ref={connectionButtonRef}
              variant="primary"
              onClick={onConnect}
              disabled={connecting}
            >
              {connecting ? copy.connectionOpeningBrowser : copy.connectToHub}
            </Button>
          </section>
        ) : null}
        {!needsConnection &&
        ((!hubEditorOpen &&
          (status?.discovery?.mismatch ||
            ["invalid", "unreachable"].includes(status?.discovery?.state || ""))) ||
          status?.state === "unconfigured") ? (
          <div className="canvas-hub-settings">
            {!hubEditorOpen && status?.discovery?.mismatch ? (
              <p role="alert">
                The repository configuration differs from your selected Hub. Your connection has not
                changed. Disconnect Hub before selecting another URL.
              </p>
            ) : null}
            {!hubEditorOpen &&
            ["invalid", "unreachable"].includes(status?.discovery?.state || "") ? (
              <p role="alert">{status?.discovery?.message}</p>
            ) : null}
            {status?.state === "unconfigured" ? <p>Enter your Hub URL to connect.</p> : null}
          </div>
        ) : null}
        {status?.state === "undiscovered" && !publication ? (
          <p>
            Connected to {status.repository}. Hub has not discovered{" "}
            {status.branch || "a prototype branch"}. Your repository connection is ready. Push a
            named branch to make its Builds and reviews available.
          </p>
        ) : null}
        {prototype ? (
          <>
            <section
              className={
                publication && publication.kind !== "ready" && onPublish && onRetryPublication
                  ? "canvas-hub-publication canvas-hub-publication--after-status"
                  : "canvas-hub-publication"
              }
              aria-label="Prototype"
            >
              {canManage && editingCurrent ? (
                <form
                  className="canvas-hub-publication__form"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (savingMetadata || savingHub || resettingHub || disconnectingHub) return
                    setSavingMetadata(true)
                    void request("/api/hub/metadata", config.token, {
                      method: "PATCH",
                      body: JSON.stringify({ name, description, startPage }),
                    })
                      .then(async () => {
                        setEditing(false)
                        await onStatusChange()
                      })
                      .catch((cause: unknown) => {
                        setError(errorMessage(cause))
                      })
                      .finally(() => setSavingMetadata(false))
                  }}
                >
                  <div className="canvas-hub-publication__title">
                    <FormControl
                      required
                      className="canvas-hub-publication__name-field"
                      disabled={
                        hubStatusFailed ||
                        savingMetadata ||
                        savingHub ||
                        resettingHub ||
                        disconnectingHub
                      }
                    >
                      <FormControl.Label visuallyHidden requiredIndicator={false}>
                        Name
                      </FormControl.Label>
                      <TextInput
                        ref={requiredInputRef}
                        block
                        maxLength={255}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </FormControl>
                    <Label className="canvas-hub-publication__status">
                      {prototype.published
                        ? "Published"
                        : prototype.registered
                          ? "Registered"
                          : "Not registered"}
                    </Label>
                  </div>
                  {branchControl}
                  <FormControl
                    className="canvas-hub-publication__description-field"
                    disabled={
                      hubStatusFailed ||
                      savingMetadata ||
                      savingHub ||
                      resettingHub ||
                      disconnectingHub
                    }
                  >
                    <FormControl.Label visuallyHidden>Description</FormControl.Label>
                    <Textarea
                      block
                      value={description}
                      placeholder="Add a description"
                      onChange={(event) => setDescription(event.target.value)}
                    />
                  </FormControl>
                  <FormControl
                    className="canvas-hub-publication__start-page-field"
                    disabled={
                      hubStatusFailed ||
                      savingMetadata ||
                      savingHub ||
                      resettingHub ||
                      disconnectingHub
                    }
                  >
                    <FormControl.Label>{copy.startPage}</FormControl.Label>
                    <TextInput
                      block
                      value={startPage}
                      placeholder="/"
                      onChange={(event) => setStartPage(event.target.value)}
                    />
                    <FormControl.Caption>{copy.startPageHint}</FormControl.Caption>
                  </FormControl>
                  <div className="canvas-hub-form-actions">
                    {!hubStatusFailed ? (
                      <Button
                        type="submit"
                        size="small"
                        disabled={savingMetadata || savingHub || resettingHub || disconnectingHub}
                      >
                        Save metadata
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="small"
                      disabled={savingMetadata || savingHub || resettingHub || disconnectingHub}
                      onClick={() => setEditing(false)}
                      variant="invisible"
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="canvas-hub-publication__title">
                    <Heading as="h3" variant="small">
                      {prototype.name || status?.branch}
                    </Heading>
                    <Label className="canvas-hub-publication__status">
                      {prototype.published
                        ? "Published"
                        : prototype.registered
                          ? "Registered"
                          : "Not registered"}
                    </Label>
                  </div>
                  {branchControl}
                  {prototype.description ? (
                    <p className="canvas-hub-publication__description">{prototype.description}</p>
                  ) : null}
                  <p className="canvas-hub-publication__description canvas-hub-publication__start-page">
                    {copy.startPage}: <code>{prototype.startPage || "/"}</code>
                  </p>
                  {canManage ? (
                    <Button
                      size="small"
                      onClick={() => {
                        setName(prototype.name || "")
                        setDescription(prototype.description || "")
                        setStartPage(prototype.startPage || "")
                        setDraftIdentity(identity)
                        setDraftScope(hubScope)
                        setEditing(true)
                      }}
                      variant="invisible"
                    >
                      {copy.editDetails}
                    </Button>
                  ) : null}
                </>
              )}
            </section>
            <section className="canvas-hub-section" aria-labelledby="canvas-hub-build-title">
              <Heading as="h3" id="canvas-hub-build-title" variant="small">
                {copy.latestBuild}
              </Heading>
              {prototype.build ? (
                <div className="canvas-hub-build">
                  <div className="canvas-hub-build__identity">
                    <a href={prototype.build.url} target="_blank" rel="noopener noreferrer">
                      {copy.buildTitle(prototype.build.number)}
                    </a>
                    <code
                      title={prototype.build.commitSha}
                      aria-label={`${copy.buildCommit} ${prototype.build.commitSha}`}
                    >
                      {prototype.build.commitSha.slice(0, 7)}
                    </code>
                  </div>
                  <p>
                    {buildAuthorProfileUrl ? (
                      <a
                        className="canvas-hub-build__author"
                        href={buildAuthorProfileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {buildAuthorLabel}
                      </a>
                    ) : (
                      <span>{buildAuthorLabel}</span>
                    )}
                  </p>
                  {status?.commitSha && status.commitSha !== prototype.build.commitSha ? (
                    <p className="canvas-hub-build__notice">
                      Local checkout differs from this Build
                    </p>
                  ) : null}
                </div>
              ) : (
                <p>
                  No successful imported Build yet. Current Build: {prototype.buildState || "none"}.
                </p>
              )}
              {prototype.build && status?.hubOrigin ? (
                <a
                  className="canvas-hub-build__history"
                  href={
                    new URL(
                      `/repositories/${prototype.repositoryId}/prototypes/${prototype.id}/builds`,
                      status.hubOrigin,
                    ).href
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {copy.showBuildHistory}
                </a>
              ) : null}
            </section>
          </>
        ) : null}
        {!needsConnection ? (
          <section className="canvas-hub-section" aria-labelledby="canvas-hub-origin-title">
            {hubOriginControls}
            {status?.hubOrigin &&
            ["connected", "undiscovered", "pairing", "denied", "unavailable"].includes(
              status.state,
            ) &&
            !hubEditorOpen ? (
              <div className="canvas-hub-disconnect">
                <Button size="small" onClick={disconnectHub} variant="invisible">
                  Disconnect Hub
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}
        {prototype?.registered && prototype.build && publishPreference ? (
          <PublishSettings preference={publishPreference} disabled={publicationBusy} />
        ) : null}
      </HubSidebar>
      {canLoadComments ? (
        <ReviewCommentsSidebar
          frame={{
            open: commentsOpen && reviewActive,
            className: "canvas-comments-sidebar-shell",
            contentClassName: "canvas-comments-sidebar-content",
          }}
          threads={visibleThreads}
          currentBuildNumber={currentBuild?.number || 0}
          buildLinkOrigin={status?.hubOrigin}
          totalCount={visibleThreads.length}
          hasThreads={threads.length > 0}
          filters={filters}
          participants={participants}
          resolutions={markerResolutions}
          selectedThreadId={selected}
          selectionBlocked={selectionBlocked}
          closeBlocked={draftActive}
          closeShortcut={null}
          showPins={showPins}
          loading={loading}
          loadFailed={commentsLoadFailed}
          notice={
            status?.state === "undiscovered" ? (
              <HubAlert
                variant="info"
                layout="compact"
                className="canvas-comments-local-notice"
                title={copy.localCommentsBranchTitle}
                description={copy.localCommentsBranchDescription}
                action={
                  onPublish && publication?.action === "publish" ? (
                    <Button size="small" disabled={publicationBusy} onClick={onPublish}>
                      {publication.label}
                    </Button>
                  ) : null
                }
              />
            ) : null
          }
          copy={reviewCommentsCopy}
          onClose={toggleComments}
          onFiltersChange={setFilters}
          onShowPinsChange={setShowPins}
          onRetry={() => void loadComments()}
          onSelect={openThread}
          deletedThreads={deletedThreads}
          restoreDisabled={mutation !== null}
          onRestoreThread={(root) => restoreComment(root.id)}
        />
      ) : null}
      <CanvasReviewOverlays
        selectionNotice={
          selectionFailure
            ? selectionFailure === "area-too-small"
              ? reviewCommentsCopy.areaTooSmallLabel
              : selectionFailure === "area-unavailable"
                ? reviewCommentsCopy.areaUnavailableLabel
                : reviewCommentsCopy.selectionFailedLabel
            : null
        }
        rateLimitNotice={!hubVisible ? (!selectedAnchor && createError) || null : null}
        composer={
          selectedAnchorPoint
            ? {
                anchorPoint: selectedAnchorPoint,
                bodyMaximumBytes: 10000,
                copy: reviewCommentsCopy,
                creating: mutation?.kind === "create",
                submitError: createError,
                unavailableReason: commentTargetMoved
                  ? canvasCommentDraftCopy.targetMoved
                  : undefined,
                returnFocusRef: frameRef,
                notice: selectionRevision?.id
                  ? copy.localCommentNotice(selectionRevision.prototypeId !== null)
                  : undefined,
                onSubmit: createComment,
                onDiscard: clearSelection,
              }
            : null
        }
        conversation={
          active
            ? {
                thread: active,
                drafts: conversationDrafts.current,
                anchorPoint: markers.get(active.root.id) ?? null,
                bodyMaximumBytes: 10000,
                mutation,
                copy: reviewCommentsCopy,
                onClose: () => setSelected(null),
                onDraftStateChange: setDraftActive,
                onReply: (body) =>
                  change(
                    `${active.root.id}/replies`,
                    "POST",
                    { review_comment: { body } },
                    {
                      kind: "reply",
                      commentId: active.root.id,
                    },
                    { action: "reply", commentId: active.root.id },
                  ),
                onEdit: (id, body) =>
                  change(
                    `${id}`,
                    "PATCH",
                    { review_comment: { body } },
                    { kind: "edit", commentId: id },
                    { action: "edit", commentId: id },
                  ),
                onDelete: async (id) => {
                  const deleted = await change(
                    `${id}`,
                    "DELETE",
                    undefined,
                    { kind: "delete", commentId: id },
                    { action: "delete", commentId: id },
                  )
                  // Deleting the first comment hides the thread, so its conversation closes.
                  if (deleted && id === active.root.id && active.root.buildNumber !== null)
                    setSelected(null)
                  return deleted
                },
                onRestore: (id) => restoreComment(id),
                onResolve: () =>
                  change(
                    `${active.root.id}/resolution`,
                    "POST",
                    undefined,
                    { kind: "resolve", commentId: active.root.id },
                    { action: "resolution", commentId: active.root.id },
                  ),
                onReopen: () =>
                  change(
                    `${active.root.id}/resolution`,
                    "DELETE",
                    undefined,
                    { kind: "reopen", commentId: active.root.id },
                    { action: "resolution", commentId: active.root.id },
                  ),
                onAddReaction: (id, content: ReviewReactionContent) =>
                  change(
                    `${id}/reactions`,
                    "POST",
                    {
                      review_comment_reaction: {
                        content,
                        activity_version: active.root.activityVersion,
                      },
                    },
                    { kind: "add-reaction", commentId: id, content },
                    { action: "reaction", commentId: id },
                  ),
                onRemoveReaction: (id, content: ReviewReactionContent) =>
                  change(
                    `${id}/reactions/${encodeURIComponent(content)}`,
                    "DELETE",
                    {
                      review_comment_reaction: { activity_version: active.root.activityVersion },
                    },
                    { kind: "remove-reaction", commentId: id, content },
                    { action: "reaction", commentId: id },
                  ),
                onMarkRead: (version) =>
                  change(
                    `${active.root.id}/read`,
                    "POST",
                    { review_thread_read: { activity_version: version } },
                    undefined,
                    { action: "read", commentId: active.root.id },
                  ),
                onMarkUnread: () =>
                  change(
                    `${active.root.id}/read`,
                    "DELETE",
                    undefined,
                    { kind: "mark-unread", commentId: active.root.id },
                    { action: "mark-unread", commentId: active.root.id },
                  ),
                failureDetail: (action, commentId) => failureDetails.get(`${action}:${commentId}`),
              }
            : null
        }
      />
    </MentionProvider>
  )
}
