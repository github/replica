import {
  CheckCircleIcon,
  CopilotIcon,
  CrosshairsIcon,
  KebabHorizontalIcon,
  ReplyIcon,
  SparkleIcon,
  SyncIcon,
  TrashIcon,
  XIcon,
} from "@primer/octicons-react"
import { ActionMenu, Button, Checkbox, Heading } from "@primer/react-brand/esm"
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import { renderToStaticMarkup } from "react-dom/server"

import { HubSidebar } from "@components/hub-sidebar"
import { HubCounter } from "@components/hub-counter"
import { HubIconButton } from "@components/hub-icon-button"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { ReviewMessageHeading } from "@components/review-message-heading"
import { ReviewConversationFrame } from "@components/review-conversation-frame"
import { HubUserAvatar } from "@components/hub-user-avatar"
import { ReviewParticipantStack } from "@features/review-participant-stack"
import { useReviewCardPosition } from "@hooks/use-review-card-position"
import { useReviewError } from "@hooks/use-review-error"
import { countPendingImprovements } from "@utils/count-pending-improvements"
import { ReviewThreadReplyForm } from "@features/review-thread-reply-form"
import { copy } from "./en"
import type { ImprovementThread, ImprovementThreadsProps } from "./types"
import avatarPlaceholder from "../../../../public/avatar-placeholder.svg?raw"

import "@features/review-comment-row/styles.css"
import "@features/review-thread-message/styles.css"
import "@features/review-thread-conversation/styles.css"
import "@features/prototype-canvas-hub-panel/styles.css"
import "@features/review-comment-markers/styles.css"
import "./styles.css"

const fallbackAvatar = `data:image/svg+xml,${encodeURIComponent(avatarPlaceholder)}`
const copilotAvatar = `data:image/svg+xml,${encodeURIComponent(
  renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
      <CopilotIcon size={16} fill="white" />
    </svg>,
  ),
)}`

export function ImprovementThreads({
  threads,
  open,
  active = open,
  onOpen,
  onClose,
  onFollowUp,
  onResolve,
  onDelete,
  onDeleteSelected,
  onFixSelected,
  onFix,
  onSelect,
  onInteractionChange,
  onRetry,
  onRetrySelected,
  identity,
  busy: saving = false,
  error = "",
  returnFocusRef,
  closeRequestRef,
  controls = true,
}: ImprovementThreadsProps) {
  const [selected, setSelected] = useState<number | null>(null)
  const [openedThread, setOpenedThread] = useState<ImprovementThread | null>(null)
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [resolvingAll, setResolvingAll] = useState(false)
  const [filter, setFilter] = useState("active")
  const [noteSelection, setNoteSelection] = useState<{
    identity: string
    open: boolean
    filter: string
    ids: number[]
  }>({ identity, open, filter, ids: [] })
  if (
    noteSelection.identity !== identity ||
    noteSelection.open !== open ||
    noteSelection.filter !== filter
  ) {
    setNoteSelection({ identity, open, filter, ids: [] })
  }
  const selectedNotes = noteSelection.ids
  const [selectedAction, setSelectedAction] = useState<
    "fix" | "resolve" | "retry" | "delete" | null
  >(null)
  const resolving = useRef(false)
  const resolutionToken = useRef({})
  const busy = saving || resolvingAll || selectedAction !== null
  useLayoutEffect(() => {
    resolutionToken.current = {}
    return () => {
      resolutionToken.current = {}
    }
  }, [identity])
  const [discarding, setDiscarding] = useState(false)
  const [deleting, setDeleting] = useState<{
    items: ImprovementThread[]
    token: object
    bulk: boolean
    identityChanged?: boolean
  } | null>(null)
  useLayoutEffect(() => {
    onInteractionChange?.(selected !== null || deleting !== null)
  }, [selected, deleting, onInteractionChange])
  const [openedIdentity, setOpenedIdentity] = useState(identity)
  if (deleting && identity !== openedIdentity && !deleting.identityChanged)
    setDeleting({ ...deleting, identityChanged: true })
  const [message, setMessage] = useState("")
  const [surface, setSurface] = useState<HTMLDivElement | null>(null)
  const [slot] = useState(() => document.querySelector("#canvas-improvement-controls"))
  const trigger = useRef<HTMLButtonElement>(null)
  const fallbackFocus = returnFocusRef ?? trigger
  const opener = useRef<HTMLElement | null>(null)
  const menuThread = useRef<{
    identity: string
    id: number
    revision: number
    token: object
  } | null>(null)
  const menuSelection = useRef<{
    identity: string
    token: object
    items: ImprovementThread[]
  } | null>(null)
  const deletionRun = useRef(0)
  const cardButtons = useRef(new Map<number, HTMLButtonElement>())
  const returnTo = useRef<number | null>(null)
  const closingSidebar = useRef(false)
  const currentThread = threads.find((item) => item.id === selected)
  const changedIdentity =
    ((selected !== null || deleting !== null) && identity !== openedIdentity) ||
    Boolean(deleting?.identityChanged)
  const thread = identity !== openedIdentity ? openedThread : (currentThread ?? openedThread)
  const removed = selected !== null && !currentThread
  const deletionRemoved =
    deleting !== null &&
    deleting.items.some((deleted) => !threads.some((item) => item.id === deleted.id))
  const showError = useReviewError(error)
  const showIdentityError = useReviewError(changedIdentity && copy.changedIdentity)
  const showRemovedError = useReviewError((removed || deletionRemoved) && copy.removed)
  const showTargetStatus = useReviewError(thread && !thread.point && copy.targetUnavailable)
  const { cardRef: conversation, position } = useReviewCardPosition({
    anchorPoint: { x: 12, y: 12 },
    anchorSelector: selected === null ? undefined : `[data-improvement-thread-id="${selected}"]`,
    layoutKey: `${selected}:${discarding}:${thread?.messages.length}:${thread?.status}`,
  })
  const pending = countPendingImprovements(threads)
  const tooLong = new TextEncoder().encode(draft).length > 10_000
  const filters = [
    { value: "active", label: copy.allActive },
    { value: "ready", label: copy.ready },
    { value: "resolved", label: copy.resolved },
  ]
  const filterLabel = filters.find((item) => item.value === filter)!.label
  const visible = threads.filter((item) =>
    filter === "resolved"
      ? item.status === "resolved"
      : filter === "ready"
        ? item.status === "ready"
        : item.status !== "resolved",
  )
  const selectedOpen = visible.filter(
    (item) => item.status === "open" && selectedNotes.includes(item.id),
  )
  const selectedReady = visible.filter(
    (item) => item.status === "ready" && selectedNotes.includes(item.id),
  )
  const selectedItems = visible.filter((item) => selectedNotes.includes(item.id))
  const deletionChanged =
    deleting !== null &&
    deleting.bulk &&
    (deleting.items.some(
      (deleted) =>
        !threads.some((item) => item.id === deleted.id && item.revision === deleted.revision),
    ) ||
      deleting.items.length !== selectedNotes.length ||
      deleting.items.some((item) => !selectedNotes.includes(item.id)))
  const selectedRetryStatus =
    selectedItems.length > 0 &&
    selectedItems.length === selectedNotes.length &&
    selectedItems.every((item) => item.retryStatus === selectedItems[0]!.retryStatus)
      ? selectedItems[0]!.retryStatus
      : undefined

  useLayoutEffect(() => {
    if (selected !== null) {
      if (discarding)
        conversation.current
          ?.querySelector<HTMLButtonElement>(".review-confirmation-panel button")
          ?.focus()
      else if (changedIdentity || removed)
        conversation.current?.querySelector<HTMLButtonElement>(".thread-sample__close")?.focus()
      else conversation.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus()
    } else if (returnTo.current !== null) {
      const target = opener.current?.isConnected
        ? opener.current
        : (cardButtons.current.get(returnTo.current) ?? fallbackFocus.current)
      target?.focus()
      returnTo.current = null
    }
  }, [selected, discarding, conversation, fallbackFocus, changedIdentity, removed])

  const leave = useCallback(
    (restoreFocus = true) => {
      const closeSidebar = closingSidebar.current
      returnTo.current = restoreFocus && !closeSidebar ? selected : null
      setSelected(null)
      setOpenedThread(null)
      setDraft("")
      setDiscarding(false)
      if (closeSidebar) {
        onClose()
        fallbackFocus.current?.focus()
        closingSidebar.current = false
      }
    },
    [selected, onClose, fallbackFocus],
  )

  const requestClose = useCallback(
    (restoreFocus = true) => {
      if (draft.trim()) setDiscarding(true)
      else if (selected !== null) leave(restoreFocus)
      else {
        onClose()
        fallbackFocus.current?.focus()
      }
    },
    [draft, selected, leave, onClose, fallbackFocus],
  )

  const requestSidebarClose = useCallback(() => {
    if (selected !== null) {
      closingSidebar.current = true
      requestClose()
    } else {
      onClose()
      fallbackFocus.current?.focus()
    }
  }, [selected, requestClose, onClose, fallbackFocus])

  useImperativeHandle(closeRequestRef, () => requestSidebarClose, [requestSidebarClose])

  useEffect(() => {
    if (selected === null) return
    function dismiss(restoreFocus = true) {
      if (document.querySelector('[role="menu"]') || deleting) return
      if (discarding) {
        if (!restoreFocus) return
        closingSidebar.current = false
        setDiscarding(false)
      } else requestClose(restoreFocus)
    }
    function bridgeDismiss(event: Event) {
      if (!(event instanceof CustomEvent)) {
        dismiss()
        return
      }
      const detail: unknown = event.detail
      dismiss(
        !detail ||
          typeof detail !== "object" ||
          !("restoreFocus" in detail) ||
          detail.restoreFocus !== false,
      )
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element && event.target.closest('[role="menu"], dialog'))
      )
        return
      event.preventDefault()
      dismiss()
    }
    function pointerDown(event: PointerEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.isPrimary === false ||
        deleting ||
        discarding ||
        !(event.target instanceof Element) ||
        conversation.current?.contains(event.target) ||
        event.target.closest(
          '.thread-sample__card-button, .thread-sample__marker, .thread-sample__menu, .thread-sample__selection, .thread-sample__filters, .hub-sidebar__close, [role="menu"], dialog',
        )
      )
        return
      requestClose(false)
    }
    document.addEventListener("keydown", escape)
    document.addEventListener("pointerdown", pointerDown, true)
    window.addEventListener("replica:review-dismiss", bridgeDismiss)
    return () => {
      document.removeEventListener("keydown", escape)
      document.removeEventListener("pointerdown", pointerDown, true)
      window.removeEventListener("replica:review-dismiss", bridgeDismiss)
    }
  }, [selected, discarding, deleting, requestClose, conversation])

  function show(id: number, element: HTMLElement) {
    if (draft.trim() || discarding) return
    opener.current = element
    setOpenedIdentity(identity)
    setOpenedThread(threads.find((item) => item.id === id) ?? null)
    setSelected(id)
    onSelect?.(id)
  }

  async function submit() {
    if (!thread || !draft.trim() || tooLong || changedIdentity || removed || busy || submitting)
      return
    const submitted = draft.trim()
    setSubmitting(true)
    try {
      if (!(await onFollowUp(thread, submitted))) return
      setDraft((current) => (current.trim() === submitted ? "" : current))
      setMessage(copy.added)
    } finally {
      setSubmitting(false)
    }
  }

  async function resolveFromMenu(item: ImprovementThread) {
    if (
      menuThread.current?.identity !== identity ||
      menuThread.current.id !== item.id ||
      menuThread.current.revision !== item.revision ||
      item.status !== "ready" ||
      busy ||
      draft.trim() ||
      discarding
    )
      return
    const returnFocus = opener.current
    if ((await onResolve(item)) && !returnFocus?.isConnected) fallbackFocus.current?.focus()
  }

  async function resolveAll() {
    if (busy || resolving.current || draft.trim() || discarding || changedIdentity) return
    const ready = threads.filter((item) => item.status === "ready")
    if (!ready.length) return
    const targetToken = resolutionToken.current
    resolving.current = true
    setResolvingAll(true)
    try {
      for (const item of ready) {
        if (resolutionToken.current !== targetToken || !(await onResolve(item))) break
      }
    } finally {
      resolving.current = false
      setResolvingAll(false)
    }
  }

  async function fixSelected() {
    if (
      !onFixSelected ||
      !selectedOpen.length ||
      resolvingAll ||
      selectedAction !== null ||
      draft.trim() ||
      discarding ||
      changedIdentity
    )
      return
    const fixing = selectedOpen
    setSelectedAction("fix")
    try {
      if (await onFixSelected(fixing))
        setNoteSelection((selection) => ({
          ...selection,
          ids: selection.ids.filter((id) => !fixing.some((item) => item.id === id)),
        }))
    } finally {
      setSelectedAction(null)
    }
  }

  async function resolveSelected() {
    if (!selectedReady.length || busy || draft.trim() || discarding || changedIdentity) return
    const resolving = selectedReady
    const targetToken = resolutionToken.current
    setSelectedAction("resolve")
    try {
      for (const item of resolving) {
        if (resolutionToken.current !== targetToken || !(await onResolve(item))) break
        setNoteSelection((selection) => ({
          ...selection,
          ids: selection.ids.filter((id) => id !== item.id),
        }))
      }
    } finally {
      setSelectedAction(null)
    }
  }

  async function retryFromMenu(item: ImprovementThread) {
    if (
      menuThread.current?.identity !== identity ||
      menuThread.current.id !== item.id ||
      menuThread.current.revision !== item.revision ||
      !onRetry ||
      !item.retryStatus ||
      busy ||
      draft.trim() ||
      discarding
    )
      return
    await onRetry(item)
  }

  async function fixFromMenu(item: ImprovementThread) {
    if (
      !onFixSelected ||
      item.status !== "open" ||
      menuThread.current?.identity !== identity ||
      menuThread.current.id !== item.id ||
      menuThread.current.revision !== item.revision ||
      menuThread.current.token !== resolutionToken.current ||
      busy ||
      draft.trim() ||
      discarding ||
      changedIdentity
    )
      return
    const token = resolutionToken.current
    setSelectedAction("fix")
    try {
      if ((await onFixSelected([item])) && token === resolutionToken.current)
        setNoteSelection((selection) => ({
          ...selection,
          ids: selection.ids.filter((id) => id !== item.id),
        }))
    } finally {
      setSelectedAction(null)
    }
  }

  function requestDelete(item: ImprovementThread, element?: HTMLElement) {
    if (busy || draft.trim() || discarding) return
    if (element) opener.current = element
    setOpenedIdentity(identity)
    setDeleting({ items: [item], token: resolutionToken.current, bulk: false })
  }

  function selectedFromMenu() {
    const captured = menuSelection.current
    if (
      !captured ||
      captured.identity !== identity ||
      captured.token !== resolutionToken.current ||
      captured.items.length !== selectedNotes.length ||
      captured.items.length !== selectedItems.length ||
      captured.items.some(
        (item) =>
          !selectedItems.some(
            (current) => current.id === item.id && current.revision === item.revision,
          ),
      ) ||
      busy ||
      draft.trim() ||
      discarding ||
      changedIdentity
    )
      return null
    return captured
  }

  async function retrySelected() {
    const captured = selectedFromMenu()
    if (!captured || !onRetry || !selectedRetryStatus) return
    setSelectedAction("retry")
    try {
      if (onRetrySelected) {
        if ((await onRetrySelected(captured.items)) && captured.token === resolutionToken.current)
          setNoteSelection((selection) => ({
            ...selection,
            ids: selection.ids.filter((id) => !captured.items.some((item) => item.id === id)),
          }))
        return
      }
      for (const item of captured.items) {
        if (captured.token !== resolutionToken.current || !(await onRetry(item))) break
        if (captured.token !== resolutionToken.current) break
        setNoteSelection((selection) => ({
          ...selection,
          ids: selection.ids.filter((id) => id !== item.id),
        }))
      }
    } finally {
      setSelectedAction(null)
      if (!opener.current?.isConnected) fallbackFocus.current?.focus()
    }
  }

  function closeDelete() {
    deletionRun.current++
    setDeleting(null)
  }

  async function deleteNotes() {
    if (!deleting || busy || changedIdentity || deletionRemoved || deletionChanged) return
    const captured = deleting
    const run = deletionRun.current
    setSelectedAction("delete")
    try {
      if (captured.bulk && onDeleteSelected) {
        if (!(await onDeleteSelected(captured.items)) || captured.token !== resolutionToken.current)
          return
        const next = visible.find(
          (item) => !captured.items.some((deleted) => deleted.id === item.id),
        )
        opener.current = (next ? cardButtons.current.get(next.id) : null) ?? fallbackFocus.current
        if (captured.items.some((item) => item.id === selected)) leave()
        setNoteSelection((selection) => ({
          ...selection,
          ids: selection.ids.filter((id) => !captured.items.some((item) => item.id === id)),
        }))
        if (run === deletionRun.current) setDeleting(null)
        return
      }
      for (const item of captured.items) {
        if (
          run !== deletionRun.current ||
          captured.token !== resolutionToken.current ||
          !(await onDelete(item))
        )
          break
        if (captured.token !== resolutionToken.current) break
        const next = visible.find((remaining) => !captured.items.includes(remaining))
        opener.current = (next ? cardButtons.current.get(next.id) : null) ?? fallbackFocus.current
        if (selected === item.id) leave()
        setNoteSelection((selection) => ({
          ...selection,
          ids: selection.ids.filter((id) => id !== item.id),
        }))
        setDeleting((current) => {
          if (current?.token !== captured.token) return current
          const items = current.items.filter((remaining) => remaining.id !== item.id)
          return items.length ? { ...current, items } : null
        })
      }
    } finally {
      setSelectedAction(null)
    }
  }

  const toolbarControl = (
    <Button
      ref={trigger}
      size="small"
      variant="secondary"
      className="canvas-toolbar-compact-button"
      leadingVisual={<CrosshairsIcon size={16} />}
      aria-label={copy.open}
      title={copy.open}
      aria-expanded={open}
      onClick={onOpen}
    >
      <span className="canvas-toolbar-button-label">{copy.title}</span>
    </Button>
  )

  return (
    <>
      {controls ? (slot ? createPortal(toolbarControl, slot) : toolbarControl) : null}
      <HubSidebar
        title={copy.title}
        open={open}
        closeLabel={copy.close}
        onClose={requestSidebarClose}
        closeDisabled={discarding}
        className="thread-sample"
        contentClassName="thread-sample__content"
      >
        {showError ? (
          <p role="alert" className="thread-sample__error">
            {error}
          </p>
        ) : null}
        <div className="thread-sample__toolbar">
          <div className="thread-sample__filters">
            <ActionMenu
              size="small"
              selectionVariant="single"
              menuAlignment="start"
              onSelect={(value) => {
                setFilter(value)
              }}
            >
              <ActionMenu.Button
                size="small"
                variant="secondary"
                aria-label={`${copy.filter}: ${filterLabel}`}
              >
                {filterLabel}
              </ActionMenu.Button>
              <ActionMenu.Overlay aria-label={copy.filter}>
                {filters.map((item) => (
                  <ActionMenu.Item
                    key={item.value}
                    value={item.value}
                    selected={filter === item.value}
                    role="menuitemradio"
                    onKeyDownCapture={(event) => {
                      if (event.key !== " " && event.key !== "Enter") return
                      event.preventDefault()
                      event.stopPropagation()
                      event.currentTarget.click()
                    }}
                  >
                    {item.label}
                  </ActionMenu.Item>
                ))}
              </ActionMenu.Overlay>
            </ActionMenu>
            {filter === "active" ? (
              <Button
                size="small"
                variant="primary"
                className="thread-sample__fix-all"
                leadingVisual={<SparkleIcon size={16} />}
                disabled={!pending || Boolean(draft.trim()) || discarding}
                aria-busy={busy}
                aria-label={copy.simulate(pending)}
                onClick={() => {
                  void onFix()
                }}
              >
                <span className="thread-sample__fix-label">
                  {copy.fix}
                  <HubCounter aria-hidden="true">{pending}</HubCounter>
                </span>
              </Button>
            ) : filter === "ready" ? (
              <Button
                size="small"
                variant="secondary"
                disabled={
                  !visible.length || Boolean(draft.trim()) || discarding || busy || changedIdentity
                }
                aria-busy={resolvingAll}
                onClick={() => {
                  void resolveAll()
                }}
              >
                {copy.resolveAll}
              </Button>
            ) : null}
          </div>
        </div>
        {thread && surface
          ? createPortal(
              <ReviewConversationFrame
                ref={conversation}
                aria-labelledby={`note-conversation-${thread.id}-title`}
                anchored
                position={position}
                className="thread-sample__conversation"
                onKeyDown={(event) => {
                  if (
                    event.key === "Escape" &&
                    !event.defaultPrevented &&
                    !event.nativeEvent.isComposing &&
                    !(event.target instanceof Element && event.target.closest('[role="menu"]'))
                  ) {
                    event.preventDefault()
                    if (discarding) {
                      closingSidebar.current = false
                      setDiscarding(false)
                    } else requestClose()
                  }
                }}
              >
                <div className="review-thread-conversation__layout">
                  <header className="review-thread-conversation__header">
                    <Heading id={`note-conversation-${thread.id}-title`} as="h3" size="6">
                      {thread.target}
                    </Heading>
                    <div className="thread-sample__header-actions">
                      {thread.status === "ready" ? (
                        <Button
                          size="small"
                          variant="secondary"
                          className="thread-sample__resolve"
                          disabled={Boolean(draft.trim()) || busy || changedIdentity || removed}
                          leadingVisual={<CheckCircleIcon size={16} />}
                          onClick={() => {
                            void onResolve(thread)
                          }}
                        >
                          {copy.resolve}
                        </Button>
                      ) : null}
                      <HubIconButton
                        icon={XIcon}
                        size="small"
                        variant="invisible"
                        aria-label={copy.back}
                        className="thread-sample__close"
                        onClick={() => requestClose()}
                      />
                    </div>
                  </header>
                  {showIdentityError ? (
                    <p role="alert" className="thread-sample__error">
                      {copy.changedIdentity}
                    </p>
                  ) : null}
                  {removed && showRemovedError ? (
                    <p role="alert" className="thread-sample__error">
                      {copy.removed}
                    </p>
                  ) : null}
                  {showError ? (
                    <p role="alert" className="thread-sample__error">
                      {error}
                    </p>
                  ) : null}
                  {showTargetStatus ? (
                    <p role="status" className="thread-sample__target-status">
                      {copy.targetUnavailable}
                    </p>
                  ) : null}
                  <div className="review-thread-conversation__messages">
                    <article className="review-thread-message">
                      <ReviewMessageHeading
                        visual={
                          <HubUserAvatar src={thread.avatarUrl ?? fallbackAvatar} size={28} />
                        }
                        author={thread.author}
                      />
                      <p className="review-thread-message__body">{thread.body}</p>
                    </article>
                    {thread.messages.map((entry) => (
                      <article className="review-thread-message" key={entry.id}>
                        <ReviewMessageHeading
                          visual={
                            entry.role === "copilot" ? (
                              <HubUserAvatar
                                src={copilotAvatar}
                                size={28}
                                className="thread-sample__copilot-avatar"
                              />
                            ) : (
                              <HubUserAvatar
                                src={
                                  entry.author
                                    ? (entry.avatarUrl ?? fallbackAvatar)
                                    : (thread.avatarUrl ?? fallbackAvatar)
                                }
                                size={28}
                              />
                            )
                          }
                          author={
                            entry.role === "copilot"
                              ? copy.copilot
                              : (entry.author ?? thread.author)
                          }
                          metadata={
                            entry.role === "author" && entry.status && entry.status !== "ready" ? (
                              <span>{copy.workStatus(entry.status)}</span>
                            ) : undefined
                          }
                        />
                        <p className="review-thread-message__body">{entry.body}</p>
                      </article>
                    ))}
                  </div>
                  <div className="review-thread-conversation__footer">
                    <ReviewThreadReplyForm
                      blockedLabel={null}
                      confirmingDiscard={discarding}
                      replyDraft={draft}
                      replyBodyTooLong={tooLong}
                      replyFailed={false}
                      replyDisabled={changedIdentity || removed}
                      replying={submitting}
                      submitDisabled={busy}
                      copy={copy.comments}
                      onKeepDraft={() => {
                        closingSidebar.current = false
                        setDiscarding(false)
                      }}
                      onDiscardDraft={leave}
                      onSubmit={() => {
                        void submit()
                      }}
                      onDraftChange={setDraft}
                    />
                  </div>
                </div>
              </ReviewConversationFrame>,
              surface,
            )
          : null}
        <div className="thread-sample__list">
          {visible.length === 0 ? <p className="thread-sample__empty">{copy.empty}</p> : null}
          {visible.map((item) => {
            const count = item.messages.filter((entry) => entry.role === "author").length
            const isSelected = selectedNotes.includes(item.id)
            const hasOtherActions = Boolean(
              (onRetry && item.retryStatus) || item.status === "ready" || item.status === "open",
            )
            return (
              <article
                className={`review-comment-row thread-sample__card${item.status === "resolved" ? " thread-sample__card--resolved" : ""}${isSelected ? " review-comment-row--selected" : ""}`}
                key={item.id}
              >
                {filter === "active" ? (
                  <span className="thread-sample__select" data-selecting={selectedNotes.length > 0}>
                    <span className="thread-sample__checkbox">
                      <Checkbox
                        aria-label={copy.select(item.body)}
                        checked={isSelected}
                        disabled={
                          resolvingAll ||
                          selectedAction !== null ||
                          Boolean(draft.trim()) ||
                          discarding ||
                          changedIdentity
                        }
                        onChange={(event) => {
                          const checked = event.target.checked
                          setNoteSelection((selection) => ({
                            ...selection,
                            ids: checked
                              ? [...selection.ids, item.id]
                              : selection.ids.filter((id) => id !== item.id),
                          }))
                        }}
                      />
                    </span>
                  </span>
                ) : null}
                <button
                  ref={(element) => {
                    if (element) cardButtons.current.set(item.id, element)
                    else cardButtons.current.delete(item.id)
                  }}
                  className="review-comment-row__button thread-sample__card-button"
                  aria-label={`Open note: ${item.body}`}
                  aria-expanded={selected === item.id}
                  disabled={Boolean(draft.trim()) || discarding}
                  onClick={(event) => show(item.id, event.currentTarget)}
                >
                  <span className="review-comment-row__layout">
                    <HubUserAvatar src={item.avatarUrl ?? fallbackAvatar} size={20} />
                    <span className="review-comment-row__content">
                      <span className="review-comment-row__copy">
                        <span className="thread-sample__heading">
                          <strong className="review-comment-row__author">{item.author}</strong>
                          {item.status !== "open" ? (
                            <span
                              className={`thread-sample__status${item.status === "ready" ? " thread-sample__status--ready" : ""}`}
                            >
                              {copy.workStatus(item.status)}
                            </span>
                          ) : null}
                        </span>
                        <span className="review-comment-row__body">{item.body}</span>
                      </span>
                    </span>
                  </span>
                </button>
                <div className="thread-sample__metadata">
                  <span>{item.target}</span>
                  <span aria-hidden="true">·</span>
                  <code>{item.path}</code>
                </div>
                {count > 0 ? (
                  <span className="thread-sample__follow-ups">
                    <ReplyIcon size={12} aria-hidden="true" />
                    {copy.followUps(count)}
                  </span>
                ) : null}
                <div className="thread-sample__menu">
                  {hasOtherActions ? (
                    <ActionMenu
                      selectionVariant="none"
                      size="small"
                      menuAlignment="end"
                      disabled={
                        Boolean(draft.trim()) || discarding || (item.status === "open" && busy)
                      }
                    >
                      <ActionMenu.IconButton
                        icon={KebabHorizontalIcon}
                        aria-label={`${copy.actions}: ${item.id}`}
                        variant="invisible"
                        onClick={(event) => {
                          opener.current = event.currentTarget
                          menuThread.current = {
                            identity,
                            id: item.id,
                            revision: item.revision,
                            token: resolutionToken.current,
                          }
                        }}
                      />
                      <ActionMenu.Overlay aria-label={`${copy.actions}: ${item.id}`}>
                        {item.status === "open" && onFixSelected ? (
                          <ActionMenu.Item
                            value="fix"
                            disabled={busy}
                            className="thread-sample__menu-item"
                            leadingVisual={<SparkleIcon size={16} />}
                            onClick={() => {
                              void fixFromMenu(item)
                            }}
                          >
                            {copy.fixNow}
                          </ActionMenu.Item>
                        ) : null}
                        {onRetry && item.retryStatus ? (
                          <ActionMenu.Item
                            value="retry"
                            disabled={busy}
                            className="thread-sample__menu-item"
                            leadingVisual={<SyncIcon size={16} />}
                            onClick={() => {
                              void retryFromMenu(item)
                            }}
                          >
                            {item.retryStatus === "sent" ? copy.returnToActive : copy.retry}
                          </ActionMenu.Item>
                        ) : null}
                        {item.status === "ready" ? (
                          <ActionMenu.Item
                            value="resolve"
                            className="thread-sample__menu-item"
                            disabled={busy}
                            leadingVisual={<CheckCircleIcon size={16} />}
                            onClick={() => {
                              void resolveFromMenu(item)
                            }}
                          >
                            {copy.markResolved}
                          </ActionMenu.Item>
                        ) : null}
                        <ActionMenu.Item
                          value="delete"
                          className="thread-sample__menu-item thread-sample__delete"
                          disabled={busy}
                          leadingVisual={<TrashIcon size={16} />}
                          onClick={() => requestDelete(item)}
                        >
                          {copy.delete}
                        </ActionMenu.Item>
                      </ActionMenu.Overlay>
                    </ActionMenu>
                  ) : (
                    <HubIconButton
                      icon={TrashIcon}
                      size="small"
                      variant="invisible"
                      className="thread-sample__single-delete"
                      aria-label={`${copy.delete}: ${item.id}`}
                      description={copy.delete}
                      disabled={Boolean(draft.trim()) || discarding || busy}
                      onClick={(event) => requestDelete(item, event.currentTarget)}
                    />
                  )}
                </div>
              </article>
            )
          })}
        </div>
        {selectedNotes.length > 0 && filter === "active" ? (
          <section className="thread-sample__selection" aria-label={copy.selection}>
            <div className="thread-sample__selection-summary">
              <span role="status">{copy.selected(selectedNotes.length)}</span>{" "}
              <span className="thread-sample__clear-group">
                (
                <button
                  type="button"
                  className="thread-sample__clear-selection"
                  disabled={busy || deleting !== null}
                  onClick={() => setNoteSelection((selection) => ({ ...selection, ids: [] }))}
                >
                  {copy.clearSelection}
                </button>
                )
              </span>
            </div>
            <div className="thread-sample__selection-actions">
              {onFixSelected && selectedOpen.length > 0 ? (
                <Button
                  size="small"
                  variant="primary"
                  disabled={busy || Boolean(draft.trim()) || discarding || changedIdentity}
                  aria-busy={selectedAction === "fix"}
                  onClick={() => {
                    void fixSelected()
                  }}
                >
                  <span className="thread-sample__fix-label">
                    {copy.fixSelected}
                    <HubCounter>{selectedOpen.length}</HubCounter>
                  </span>
                </Button>
              ) : null}
              {selectedReady.length > 0 ? (
                <Button
                  size="small"
                  variant="secondary"
                  disabled={busy || Boolean(draft.trim()) || discarding || changedIdentity}
                  aria-busy={selectedAction === "resolve"}
                  aria-label={`${copy.markResolved} ${selectedReady.length}`}
                  onClick={() => {
                    void resolveSelected()
                  }}
                >
                  <span className="thread-sample__fix-label">
                    {copy.resolveSelected}
                    <HubCounter>{selectedReady.length}</HubCounter>
                  </span>
                </Button>
              ) : null}
              <div className="thread-sample__selection-menu">
                <ActionMenu
                  selectionVariant="none"
                  size="small"
                  menuAlignment="end"
                  disabled={
                    busy ||
                    Boolean(draft.trim()) ||
                    discarding ||
                    changedIdentity ||
                    !selectedItems.length
                  }
                  menuSide="outside-top"
                >
                  <ActionMenu.IconButton
                    icon={KebabHorizontalIcon}
                    aria-label={copy.selectedActions}
                    variant="secondary"
                    onClick={(event) => {
                      opener.current = event.currentTarget
                      menuSelection.current = {
                        identity,
                        token: resolutionToken.current,
                        items: selectedItems,
                      }
                    }}
                  />
                  <ActionMenu.Overlay aria-label={copy.selectedActions}>
                    {onRetry && selectedRetryStatus ? (
                      <ActionMenu.Item
                        value="retry"
                        className="thread-sample__menu-item"
                        leadingVisual={<SyncIcon size={16} />}
                        onClick={() => {
                          void retrySelected()
                        }}
                      >
                        {selectedRetryStatus === "sent" ? copy.returnToActive : copy.retry}
                      </ActionMenu.Item>
                    ) : null}
                    <ActionMenu.Item
                      value="delete"
                      className="thread-sample__menu-item thread-sample__delete"
                      leadingVisual={<TrashIcon size={16} />}
                      onClick={() => {
                        const captured = selectedFromMenu()
                        if (!captured) return
                        setOpenedIdentity(identity)
                        setDeleting({ items: captured.items, token: captured.token, bulk: true })
                      }}
                    >
                      {copy.delete}
                    </ActionMenu.Item>
                  </ActionMenu.Overlay>
                </ActionMenu>
              </div>
            </div>
          </section>
        ) : null}
      </HubSidebar>
      <div
        ref={setSurface}
        className="canvas-conversation-shell thread-sample__surface"
        hidden={!active}
      />
      <div className="canvas-conversation-shell thread-sample__markers" hidden={!active}>
        {threads
          .filter((item) => item.id === selected || visible.includes(item))
          .filter((item) => item.point)
          .map((item) => (
            <button
              type="button"
              key={item.id}
              className={`review-comment-marker thread-sample__marker${selected === item.id ? " review-comment-marker--selected" : ""}`}
              data-improvement-thread-id={item.id}
              aria-label={copy.point(item.id)}
              aria-expanded={selected === item.id}
              disabled={Boolean(draft.trim()) || discarding}
              style={{
                left: item.point!.x,
                top: item.point!.y,
              }}
              onClick={(event) => show(item.id, event.currentTarget)}
            >
              <ReviewParticipantStack
                participants={[
                  { login: item.author, name: null, avatarUrl: item.avatarUrl ?? fallbackAvatar },
                ]}
                size="small"
              />
            </button>
          ))}
      </div>
      <p className="visually-hidden" role="status">
        {message}
      </p>
      {deleting ? (
        <CanvasDialog
          title={deleting.bulk ? copy.deleteSelectedTitle : copy.deleteTitle}
          closeLabel={copy.comments.cancelEditLabel}
          onClose={closeDelete}
          closeDisabled={Boolean(
            deleting.bulk && onDeleteSelected && selectedAction === "delete",
          )}
          returnFocusRef={opener}
        >
          {showIdentityError ? (
            <p role="alert" className="thread-sample__error">
              {copy.changedIdentity}
            </p>
          ) : null}
          {deletionRemoved && showRemovedError ? (
            <p role="alert" className="thread-sample__error">
              {copy.removed}
            </p>
          ) : null}
          {showError ? (
            <p role="alert" className="thread-sample__error">
              {error}
            </p>
          ) : null}
          {deleting.items.map((item) => (
            <blockquote key={item.id} className="thread-sample__quote">
              {item.body}
            </blockquote>
          ))}
          <div className="thread-sample__delete-actions">
            <Button
              size="small"
              variant="secondary"
              disabled={Boolean(
                deleting.bulk && onDeleteSelected && selectedAction === "delete",
              )}
              onClick={closeDelete}
            >
              {copy.comments.cancelEditLabel}
            </Button>
            <Button
              size="small"
              variant="primary"
              className="thread-sample__delete-confirm"
              disabled={
                busy ||
                changedIdentity ||
                deletionRemoved ||
                deletionChanged ||
                Boolean(deleting.bulk && onDeleteSelected && selectedAction === "delete")
              }
              aria-busy={selectedAction === "delete"}
              onClick={() => {
                void deleteNotes()
              }}
            >
              {copy.delete}
            </Button>
          </div>
        </CanvasDialog>
      ) : null}
    </>
  )
}
