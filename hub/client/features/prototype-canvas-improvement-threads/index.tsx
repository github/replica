import {
  CheckCircleIcon,
  CopilotIcon,
  CrosshairsIcon,
  KebabHorizontalIcon,
  ReplyIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "@primer/octicons-react"
import { ActionMenu, Button, Checkbox, Heading } from "@primer/react-brand"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { renderToStaticMarkup } from "react-dom/server"

import { HubAlert } from "@components/hub-alert"
import { HubSidebar } from "@components/hub-sidebar"
import { HubCounter } from "@components/hub-counter"
import { HubIconButton } from "@components/hub-icon-button"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { ReviewMessageHeading } from "@components/review-message-heading"
import { ReviewConversationFrame } from "@components/review-conversation-frame"
import { HubUserAvatar } from "@components/hub-user-avatar"
import { ReviewParticipantStack } from "@features/review-participant-stack"
import { useReviewCardPosition } from "@hooks/use-review-card-position"
import { countPendingImprovements } from "@utils/count-pending-improvements"
import { ReviewThreadReplyForm } from "@features/review-thread-reply-form"
import avatarPlaceholder from "@assets/avatar-placeholder.svg?raw"

import { copy } from "./en"
import type { ImprovementThread, ImprovementThreadsProps } from "./types"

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
  onRetrySelected,
  interruptedCount = 0,
  onResume,
  onFixSelected,
  onFix,
  onSelect,
  onLeave,
  onInteractionChange,
  onRetry,
  identity,
  busy: saving = false,
  error = "",
  routeError = "",
  returnFocusRef,
  closeRef,
  controls = true,
}: ImprovementThreadsProps) {
  const [selected, setSelected] = useState<number | null>(null)
  const [resuming, setResuming] = useState(false)
  const [openedThread, setOpenedThread] = useState<ImprovementThread | null>(null)
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [resolvingAll, setResolvingAll] = useState(false)
  const [filter, setFilter] = useState("active")
  const [noteSelection, setNoteSelection] = useState<{
    identity: string
    open: boolean
    filter: string
    notes: ImprovementThread[]
  }>({ identity, open, filter, notes: [] })
  const [selectedAction, setSelectedAction] = useState<
    "fix" | "resolve" | "delete" | "retry" | null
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
  const [deleting, setDeleting] = useState<ImprovementThread | null>(null)
  const [deletingAll, setDeletingAll] = useState<ImprovementThread[] | null>(null)
  const [deletingSelected, setDeletingSelected] = useState<{
    items: ImprovementThread[]
    token: object
    identityChanged?: boolean
  } | null>(null)
  const deletingSelection = useRef(false)
  const deleteAllButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    onInteractionChange?.(
      selected !== null || deleting !== null || deletingAll !== null || deletingSelected !== null,
    )
  }, [selected, deleting, deletingAll, deletingSelected, onInteractionChange])
  const [openedIdentity, setOpenedIdentity] = useState(identity)
  if (deletingSelected && identity !== openedIdentity && !deletingSelected.identityChanged)
    setDeletingSelected({ ...deletingSelected, identityChanged: true })
  const [message, setMessage] = useState("")
  const [surface, setSurface] = useState<HTMLDivElement | null>(null)
  const [slot] = useState(() => document.querySelector("#canvas-improvement-controls"))
  const trigger = useRef<HTMLButtonElement>(null)
  const fallbackFocus = returnFocusRef ?? trigger
  const opener = useRef<HTMLElement | null>(null)
  const retryFocus = useRef<HTMLElement | null>(null)
  const menuThread = useRef<{ identity: string; id: number; revision: number } | null>(null)
  const menuSelection = useRef<{
    items: ImprovementThread[]
    token: object
  } | null>(null)
  const cardButtons = useRef(new Map<number, HTMLButtonElement>())
  const returnTo = useRef<number | null>(null)
  const closingSidebar = useRef(false)
  const currentThread = threads.find((item) => item.id === selected)
  const changedIdentity =
    ((selected !== null ||
      deleting !== null ||
      deletingAll !== null ||
      deletingSelected !== null) &&
      identity !== openedIdentity) ||
    Boolean(deletingSelected?.identityChanged)
  const thread = identity !== openedIdentity ? openedThread : (currentThread ?? openedThread)
  const removed = selected !== null && !currentThread
  const deletionRemoved = deleting !== null && !threads.some((item) => item.id === deleting.id)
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
  const sameSelection =
    noteSelection.identity === identity &&
    noteSelection.open === open &&
    noteSelection.filter === filter
  const checkedNotes = new Map(
    sameSelection ? noteSelection.notes.map((note) => [note.id, note]) : [],
  )
  function canSelect(item: ImprovementThread) {
    return (
      Boolean(onDeleteSelected || onRetrySelected) ||
      (filter === "active" && (item.status === "open" || item.status === "ready"))
    )
  }
  const selectedItems = visible.flatMap((note) => {
    const checked = checkedNotes.get(note.id)
    return checked?.status === note.status &&
      checked.retryStatus === note.retryStatus &&
      canSelect(note)
      ? [checked]
      : []
  })
  if (!sameSelection || selectedItems.length !== noteSelection.notes.length)
    setNoteSelection({ identity, open, filter, notes: selectedItems })
  const selectedNotes = selectedItems.map((item) => item.id)
  const selectedOpen = selectedItems.filter((item) => item.status === "open")
  const selectedReady = selectedItems.filter((item) => item.status === "ready")
  const selectedRetryStatus =
    selectedItems.length && selectedItems.every((item) => item.retryStatus === "blocked")
      ? "blocked"
      : selectedItems.length && selectedItems.every((item) => item.retryStatus === "sent")
        ? "sent"
        : null
  const deletionChanged = deletingSelected?.items.some(
    (item) =>
      !threads.some((current) => current.id === item.id && current.revision === item.revision),
  )
  const readyCount = threads.filter((item) => item.status === "ready").length

  useLayoutEffect(() => {
    const button = retryFocus.current
    retryFocus.current = null
    if (button && !button.isConnected && document.activeElement === document.body)
      fallbackFocus.current?.focus()
  })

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

  const leave = useCallback(() => {
    returnTo.current = selected
    setSelected(null)
    setOpenedThread(null)
    setDraft("")
    setDiscarding(false)
    onLeave?.()
    if (closingSidebar.current) {
      onClose()
      fallbackFocus.current?.focus()
      closingSidebar.current = false
    }
  }, [selected, onClose, onLeave, fallbackFocus])

  const requestClose = useCallback(() => {
    if (draft.trim()) setDiscarding(true)
    else if (selected !== null) leave()
    else {
      onClose()
      fallbackFocus.current?.focus()
    }
  }, [draft, selected, leave, onClose, fallbackFocus])

  useEffect(() => {
    if (selected === null) return
    function dismiss() {
      if (document.querySelector('[role="menu"]') || deleting || deletingAll || deletingSelected)
        return
      if (discarding) {
        closingSidebar.current = false
        setDiscarding(false)
      } else requestClose()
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
    document.addEventListener("keydown", escape)
    window.addEventListener("replica:review-dismiss", dismiss)
    return () => {
      document.removeEventListener("keydown", escape)
      window.removeEventListener("replica:review-dismiss", dismiss)
    }
  }, [selected, discarding, deleting, deletingAll, deletingSelected, requestClose])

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
      busy ||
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
          notes: selection.notes.filter((note) => !fixing.includes(note)),
        }))
    } finally {
      setSelectedAction(null)
    }
  }

  async function resolveSelected() {
    if (!selectedReady.length || busy || draft.trim() || discarding || changedIdentity) return
    const resolvingNotes = selectedReady
    const targetToken = resolutionToken.current
    setSelectedAction("resolve")
    try {
      for (const item of resolvingNotes) {
        if (resolutionToken.current !== targetToken || !(await onResolve(item))) break
        setNoteSelection((selection) => ({
          ...selection,
          notes: selection.notes.filter((note) => note !== item),
        }))
      }
    } finally {
      setSelectedAction(null)
    }
  }

  async function deleteAll() {
    if (!deletingAll || busy || changedIdentity) return
    const targetToken = resolutionToken.current
    setSelectedAction("delete")
    try {
      // Each deletion keeps the revision captured when the dialog opened.
      for (const item of deletingAll) {
        if (!threads.some((current) => current.id === item.id)) continue
        if (resolutionToken.current !== targetToken || !(await onDelete(item))) return
        if (selected === item.id) leave()
      }
      opener.current = fallbackFocus.current
      setDeletingAll(null)
    } finally {
      setSelectedAction(null)
    }
  }

  async function fixFromMenu(item: ImprovementThread) {
    if (
      menuThread.current?.identity !== identity ||
      menuThread.current.id !== item.id ||
      menuThread.current.revision !== item.revision ||
      !onFixSelected ||
      item.status !== "open" ||
      busy ||
      draft.trim() ||
      discarding
    )
      return
    const checked = checkedNotes.get(item.id)
    setSelectedAction("fix")
    try {
      if ((await onFixSelected([item])) && checked)
        setNoteSelection((selection) => ({
          ...selection,
          notes: selection.notes.filter((note) => note !== checked),
        }))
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

  function selectedFromMenu() {
    const captured = menuSelection.current
    if (
      !captured ||
      captured.token !== resolutionToken.current ||
      captured.items.length !== selectedItems.length ||
      captured.items.some(
        (item) =>
          !selectedItems.includes(item) ||
          !visible.some((current) => current.id === item.id && current.revision === item.revision),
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
    if (!captured || !onRetrySelected || !selectedRetryStatus) return
    const returnFocus = opener.current
    setSelectedAction("retry")
    try {
      if ((await onRetrySelected(captured.items)) && captured.token === resolutionToken.current) {
        retryFocus.current = returnFocus
        setNoteSelection((selection) => ({
          ...selection,
          notes: selection.notes.filter((note) => !captured.items.includes(note)),
        }))
      }
    } finally {
      setSelectedAction(null)
    }
  }

  async function deleteSelected() {
    if (
      !deletingSelected ||
      !onDeleteSelected ||
      deletingSelection.current ||
      busy ||
      changedIdentity ||
      deletionChanged ||
      deletingSelected.token !== resolutionToken.current
    )
      return
    const captured = deletingSelected
    deletingSelection.current = true
    setSelectedAction("delete")
    try {
      if (!(await onDeleteSelected(captured.items)) || captured.token !== resolutionToken.current)
        return
      const next = visible.find((item) => !captured.items.some((deleted) => deleted.id === item.id))
      opener.current = (next ? cardButtons.current.get(next.id) : null) ?? fallbackFocus.current
      if (captured.items.some((item) => item.id === selected)) leave()
      setNoteSelection((selection) => ({
        ...selection,
        notes: selection.notes.filter((note) => !captured.items.includes(note)),
      }))
      setDeletingSelected(null)
    } finally {
      deletingSelection.current = false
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

  function closeSidebar() {
    if (discarding) return
    if (selected !== null) {
      closingSidebar.current = true
      requestClose()
    } else {
      onClose()
      fallbackFocus.current?.focus()
    }
  }
  useLayoutEffect(() => {
    if (!closeRef) return
    closeRef.current = closeSidebar
    return () => {
      closeRef.current = null
    }
  })

  return (
    <>
      {controls ? (slot ? createPortal(toolbarControl, slot) : toolbarControl) : null}
      <HubSidebar
        title={copy.title}
        open={open}
        closeLabel={copy.close}
        onClose={closeSidebar}
        closeDisabled={discarding}
        className="thread-sample"
        contentClassName="thread-sample__content"
      >
        {error ? (
          <p role="alert" className="thread-sample__error">
            {error}
          </p>
        ) : null}
        {routeError ? (
          <p role="alert" className="thread-sample__error">
            {routeError}
          </p>
        ) : null}
        {interruptedCount > 0 && onResume ? (
          <HubAlert
            variant="warning"
            layout="compact"
            title={copy.interruptedTitle}
            description={copy.interruptedBody(interruptedCount)}
            action={
              <Button
                size="small"
                variant="secondary"
                disabled={saving || resuming}
                onClick={() => {
                  setResuming(true)
                  void onResume().finally(() => setResuming(false))
                }}
              >
                {copy.resume}
              </Button>
            }
          />
        ) : null}
        <div className="thread-sample__toolbar">
          <div className="thread-sample__filters">
            <ActionMenu
              size="small"
              selectionVariant="single"
              menuAlignment="start"
              onSelect={setFilter}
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
                disabled={
                  !pending || Boolean(draft.trim()) || discarding || busy || changedIdentity
                }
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
            ) : null}
            {filter === "active" ? (
              selectedNotes.length ? null : (
                <ActionMenu
                  selectionVariant="none"
                  size="small"
                  menuAlignment="end"
                  disabled={Boolean(draft.trim()) || discarding}
                >
                  <ActionMenu.IconButton
                    icon={KebabHorizontalIcon}
                    aria-label={copy.moreActions}
                    variant="secondary"
                  />
                  <ActionMenu.Overlay aria-label={copy.moreActions}>
                    <ActionMenu.Item
                      value="resolve-ready"
                      className="thread-sample__menu-item"
                      disabled={busy || changedIdentity || !readyCount}
                      leadingVisual={<CheckCircleIcon size={16} />}
                      onClick={() => {
                        void resolveAll()
                      }}
                    >
                      {copy.resolveReady(readyCount)}
                    </ActionMenu.Item>
                  </ActionMenu.Overlay>
                </ActionMenu>
              )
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
            ) : (
              <Button
                ref={deleteAllButton}
                size="small"
                variant="secondary"
                className="thread-sample__delete"
                leadingVisual={<TrashIcon size={16} />}
                disabled={
                  !visible.length || Boolean(draft.trim()) || discarding || busy || changedIdentity
                }
                onClick={() => {
                  if (!visible.length || busy || draft.trim() || discarding) return
                  opener.current = deleteAllButton.current
                  setOpenedIdentity(identity)
                  setDeletingAll(visible)
                }}
              >
                {copy.deleteAll}
              </Button>
            )}
          </div>
        </div>
        {thread && surface
          ? createPortal(
              <ReviewConversationFrame
                ref={conversation}
                aria-label={copy.conversation}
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
                    <Heading as="h3" size="6">
                      {copy.conversation}
                    </Heading>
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
                      onClick={requestClose}
                    />
                  </header>
                  {changedIdentity ? (
                    <p role="alert" className="thread-sample__error">
                      {copy.changedIdentity}
                    </p>
                  ) : null}
                  {removed ? (
                    <p role="alert" className="thread-sample__error">
                      {copy.removed}
                    </p>
                  ) : null}
                  {error ? (
                    <p role="alert" className="thread-sample__error">
                      {error}
                    </p>
                  ) : null}
                  {routeError ? (
                    <p role="alert" className="thread-sample__error">
                      {routeError}
                    </p>
                  ) : null}
                  {!thread.point ? (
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
            return (
              <article
                className={`review-comment-row thread-sample__card${item.status === "resolved" ? " thread-sample__card--resolved" : ""}${isSelected ? " review-comment-row--selected" : ""}`}
                key={item.id}
              >
                {canSelect(item) ? (
                  <span className="thread-sample__select" data-selecting={selectedNotes.length > 0}>
                    <span className="thread-sample__checkbox">
                      <Checkbox
                        aria-label={copy.select(item.body)}
                        checked={isSelected}
                        disabled={busy || Boolean(draft.trim()) || discarding || changedIdentity}
                        onChange={(event) => {
                          const checked = event.target.checked
                          setNoteSelection((selection) => ({
                            ...selection,
                            notes: checked
                              ? [...selection.notes, item]
                              : selection.notes.filter((note) => note.id !== item.id),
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
                  aria-label={`Open improvement: ${item.body}`}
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
                  <ActionMenu
                    selectionVariant="none"
                    size="small"
                    menuAlignment="end"
                    disabled={Boolean(draft.trim()) || discarding}
                  >
                    <ActionMenu.IconButton
                      icon={KebabHorizontalIcon}
                      aria-label={`${copy.actions}: ${item.id}`}
                      variant="invisible"
                      onClick={(event) => {
                        opener.current = event.currentTarget
                        menuThread.current = { identity, id: item.id, revision: item.revision }
                      }}
                    />
                    <ActionMenu.Overlay aria-label={`${copy.actions}: ${item.id}`}>
                      {onFixSelected && item.status === "open" ? (
                        <ActionMenu.Item
                          value="fix"
                          className="thread-sample__menu-item"
                          disabled={busy}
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
                        onClick={() => {
                          if (busy || draft.trim() || discarding) return
                          setOpenedIdentity(identity)
                          setDeleting(item)
                        }}
                      >
                        {copy.delete}
                      </ActionMenu.Item>
                    </ActionMenu.Overlay>
                  </ActionMenu>
                </div>
              </article>
            )
          })}
        </div>
        {selectedNotes.length > 0 ? (
          <section className="thread-sample__selection" aria-label={copy.selection}>
            <div className="thread-sample__selection-summary">
              <span role="status">{copy.selected(selectedNotes.length)}</span>{" "}
              <span className="thread-sample__clear-group">
                (
                <button
                  type="button"
                  className="thread-sample__clear-selection"
                  disabled={busy}
                  onClick={() => setNoteSelection((selection) => ({ ...selection, notes: [] }))}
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
                  onClick={() => {
                    void resolveSelected()
                  }}
                >
                  <span className="thread-sample__fix-label">
                    {copy.markResolved}
                    <HubCounter>{selectedReady.length}</HubCounter>
                  </span>
                </Button>
              ) : null}
              {onDeleteSelected || onRetrySelected ? (
                <div className="thread-sample__selection-menu">
                  <ActionMenu
                    selectionVariant="none"
                    size="small"
                    menuAlignment="end"
                    disabled={busy || Boolean(draft.trim()) || discarding || changedIdentity}
                  >
                    <ActionMenu.IconButton
                      icon={KebabHorizontalIcon}
                      aria-label={copy.selectedActions}
                      variant="secondary"
                      onClick={(event) => {
                        opener.current = event.currentTarget
                        menuSelection.current = {
                          items: selectedItems,
                          token: resolutionToken.current,
                        }
                      }}
                    />
                    <ActionMenu.Overlay aria-label={copy.selectedActions}>
                      {onRetrySelected && selectedRetryStatus ? (
                        <ActionMenu.Item
                          value="retry"
                          className="thread-sample__menu-item"
                          onClick={() => {
                            void retrySelected()
                          }}
                        >
                          {selectedRetryStatus === "sent" ? copy.returnToActive : copy.retry}
                        </ActionMenu.Item>
                      ) : null}
                      {onDeleteSelected ? (
                        <ActionMenu.Item
                          value="delete"
                          className="thread-sample__menu-item thread-sample__delete"
                          leadingVisual={<TrashIcon size={16} />}
                          onClick={() => {
                            const captured = selectedFromMenu()
                            if (!captured) return
                            setOpenedIdentity(identity)
                            setDeletingSelected(captured)
                          }}
                        >
                          {copy.delete}
                        </ActionMenu.Item>
                      ) : null}
                    </ActionMenu.Overlay>
                  </ActionMenu>
                </div>
              ) : null}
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
          title={copy.deleteTitle}
          closeLabel={copy.comments.cancelEditLabel}
          onClose={() => setDeleting(null)}
          returnFocusRef={opener}
        >
          {changedIdentity ? (
            <p role="alert" className="thread-sample__error">
              {copy.changedIdentity}
            </p>
          ) : null}
          {deletionRemoved ? (
            <p role="alert" className="thread-sample__error">
              {copy.removed}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="thread-sample__error">
              {error}
            </p>
          ) : null}
          <blockquote className="thread-sample__quote">{deleting.body}</blockquote>
          <div className="thread-sample__delete-actions">
            <Button size="small" variant="secondary" onClick={() => setDeleting(null)}>
              {copy.comments.cancelEditLabel}
            </Button>
            <Button
              size="small"
              variant="primary"
              className="thread-sample__delete-confirm"
              disabled={busy || changedIdentity || deletionRemoved}
              onClick={async () => {
                if (busy || changedIdentity || deletionRemoved) return
                if (await onDelete(deleting)) {
                  const next = visible.find((item) => item.id !== deleting.id)
                  opener.current =
                    (next ? cardButtons.current.get(next.id) : null) ?? fallbackFocus.current
                  if (selected === deleting.id) leave()
                  setDeleting(null)
                }
              }}
            >
              {copy.delete}
            </Button>
          </div>
        </CanvasDialog>
      ) : null}
      {deletingSelected ? (
        <CanvasDialog
          title={copy.deleteSelectedTitle}
          closeLabel={copy.comments.cancelEditLabel}
          closeDisabled={selectedAction === "delete"}
          onClose={() => {
            if (!deletingSelection.current) setDeletingSelected(null)
          }}
          returnFocusRef={opener}
        >
          {changedIdentity || deletionChanged ? (
            <p role="alert" className="thread-sample__error">
              {changedIdentity ? copy.changedIdentity : copy.removed}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="thread-sample__error">
              {error}
            </p>
          ) : null}
          <p>{copy.deleteSelectedBody(deletingSelected.items.length)}</p>
          <div className="thread-sample__delete-actions">
            <Button
              size="small"
              variant="secondary"
              disabled={selectedAction === "delete"}
              onClick={() => {
                if (!deletingSelection.current) setDeletingSelected(null)
              }}
            >
              {copy.comments.cancelEditLabel}
            </Button>
            <Button
              size="small"
              variant="primary"
              className="thread-sample__delete-confirm"
              disabled={busy || changedIdentity || deletionChanged}
              aria-busy={selectedAction === "delete"}
              onClick={() => {
                void deleteSelected()
              }}
            >
              {copy.delete}
            </Button>
          </div>
        </CanvasDialog>
      ) : null}
      {deletingAll ? (
        <CanvasDialog
          title={copy.deleteAllTitle}
          closeLabel={copy.comments.cancelEditLabel}
          onClose={() => {
            // Deletions already started cannot be undone, so the run finishes or stops first.
            if (selectedAction !== "delete") setDeletingAll(null)
          }}
          returnFocusRef={opener}
        >
          {changedIdentity ? (
            <p role="alert" className="thread-sample__error">
              {copy.changedIdentity}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="thread-sample__error">
              {error}
            </p>
          ) : null}
          <p>{copy.deleteAllBody(deletingAll.length)}</p>
          <div className="thread-sample__delete-actions">
            <Button
              size="small"
              variant="secondary"
              disabled={selectedAction === "delete"}
              onClick={() => setDeletingAll(null)}
            >
              {copy.comments.cancelEditLabel}
            </Button>
            <Button
              size="small"
              variant="primary"
              className="thread-sample__delete-confirm"
              disabled={busy || changedIdentity}
              aria-busy={selectedAction === "delete"}
              onClick={() => {
                void deleteAll()
              }}
            >
              {copy.deleteAll}
            </Button>
          </div>
        </CanvasDialog>
      ) : null}
    </>
  )
}
