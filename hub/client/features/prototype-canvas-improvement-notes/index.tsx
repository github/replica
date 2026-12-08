import { CrosshairsIcon } from "@primer/octicons-react"
import { Button, FormControl, Textarea } from "@primer/react-brand"
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react"
import { createPortal } from "react-dom"

import { HubCounter } from "@components/hub-counter"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { PrototypeCanvasFixPill } from "@components/prototype-canvas-fix-pill"
import { ShortcutTooltip } from "@components/shortcut-tooltip"
import { ImprovementThreads } from "@features/prototype-canvas-improvement-threads"
import { useReviewError } from "@hooks/use-review-error"
import { isAnnotationShortcut } from "@utils/is-annotation-shortcut"
import type { ReviewAnchor } from "@utils/review-anchor/types"
import { countPendingImprovements } from "@utils/count-pending-improvements"
import { copy } from "./en"
import { improvementThreadView } from "./thread-view"
import { usePreviewSelection } from "./use-preview-selection"
import { useSavedNotes } from "./use-saved-notes"

import "./styles.css"

type Props = {
  canvas: {
    token?: string
    frameRef: RefObject<HTMLIFrameElement | null>
    toolbarTarget: HTMLDivElement | null
    prototypeUrl: string
    previewUrl?: string
    slowIdleNotesPolling?: boolean
    hubOpen: boolean
    active?: boolean
    selectionDisabled?: boolean
    onInteractionChange?: (blocked: boolean) => void
    onOpenNotes: () => void
    onNavigate: (url: string) => void
  }
}
type Source = { identity: string; sourceId: string }
type CaptureResult = { source: Source | null; error: string }
// One picking attempt owns one source capture; its note is saved only with that capture.
type CaptureAttempt = {
  identity: string
  result: Promise<CaptureResult>
  settled?: CaptureResult
}
type Selection = {
  attempt: CaptureAttempt | null
  pickIdentity?: string
  capture?: CaptureResult
  anchor: ReviewAnchor
}

// The branch at activation, at the pick, in a captured source and now must all agree.
function selectionMatches(selection: Selection, identity: string | undefined) {
  const source = selection.capture?.source
  return (
    identity !== undefined &&
    selection.attempt?.identity === identity &&
    selection.pickIdentity === identity &&
    (!source || source.identity === identity)
  )
}

export function ImprovementNotesPrototype({ canvas }: Props) {
  const [route, setRoute] = useState("")
  const [annotating, setAnnotating] = useState(false)
  const [captureError, setCaptureError] = useState("")
  const [selection, setSelection] = useState<Selection | null>(null)
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [message, setMessage] = useState("")
  const [routeProblem, setRouteProblem] = useState<{ id: number; identity?: string } | null>(null)
  const [threadInteraction, setThreadInteraction] = useState(false)
  const active = canvas.active !== false
  const notesVisible = active && (panelOpen || annotating) && !canvas.hubOpen && !selection
  const notesOpen = panelOpen && active && !canvas.hubOpen
  const saved = useSavedNotes(canvas.token, {
    slowIdlePolling: canvas.slowIdleNotesPolling,
    notesVisible,
  })
  const notes = saved.state?.notes ?? []
  const captureGeneration = useRef(0)
  const captureAttempt = useRef<CaptureAttempt | null>(null)
  const currentIdentity = useRef(saved.state?.identity)
  const annotateRef = useRef<HTMLButtonElement>(null)
  const draftRef = useRef<HTMLTextAreaElement>(null)
  const notesToggleRef = useRef<HTMLButtonElement>(null)
  const closeNotesRef = useRef<(() => void) | null>(null)
  const selectionChanged = selection !== null && !selectionMatches(selection, saved.state?.identity)
  const composerOpen = selection !== null && !discarding && saved.state !== null
  const notesCount = notes.filter((note) => note.status !== "resolved").length
  const routeError =
    routeProblem &&
    routeProblem.identity === saved.state?.identity &&
    notes.some((note) => note.id === routeProblem.id)
      ? copy.routeUnavailable
      : ""
  const canSave = Boolean(draft.trim()) && !submitting && !selectionChanged
  const onInteractionChange = canvas.onInteractionChange
  const syncErrorKind = saved.state?.syncErrorKind
  const syncError =
    syncErrorKind === "branch-undiscovered" || syncErrorKind === "local-only"
      ? null
      : saved.state?.syncError
  // A changed branch replaces the local-only capture notice; that note can't be saved here.
  const activeCaptureError = selection
    ? selectionChanged
      ? ""
      : (selection.capture?.error ?? "")
    : captureError
  const composerError = [saved.error, activeCaptureError].filter(Boolean).join(" ")
  const reviewError = [saved.error || syncError, activeCaptureError].filter(Boolean).join(" ")
  const interruptedCount = saved.state?.interruptedNoteIds?.length ?? 0
  // The sidebar's Resume notice replaces the interrupted batch's sync message there.
  const sidebarError = interruptedCount
    ? [saved.error, activeCaptureError].filter(Boolean).join(" ")
    : reviewError
  const showDetachedError = useReviewError(active && !composerOpen && !panelOpen && reviewError)

  useLayoutEffect(() => {
    currentIdentity.current = saved.state?.identity
  }, [saved.state?.identity])

  useLayoutEffect(() => {
    onInteractionChange?.(annotating || selection !== null || threadInteraction)
  }, [onInteractionChange, annotating, selection, threadInteraction])

  const receiveSelection = useCallback(
    (anchor: ReviewAnchor) => {
      const attempt = captureAttempt.current
      setSelection({
        attempt,
        pickIdentity: saved.state?.identity,
        capture: attempt?.settled,
        anchor,
      })
      setDraft("")
    },
    [saved.state?.identity],
  )
  const cancelPreviewSelection = useCallback((restoreFocus = true) => {
    captureGeneration.current++
    captureAttempt.current = null
    setCaptureError("")
    if (restoreFocus && annotateRef.current?.getAttribute("aria-pressed") === "true")
      annotateRef.current.focus()
    setAnnotating(false)
  }, [])
  const preview = usePreviewSelection({
    frameRef: canvas.frameRef,
    prototypeUrl: canvas.prototypeUrl,
    previewUrl: canvas.previewUrl,
    notes,
    active,
    selectionShortcut:
      Boolean(saved.state) &&
      !canvas.selectionDisabled &&
      !canvas.hubOpen &&
      selection === null &&
      !discarding &&
      !threadInteraction,
    annotating,
    composing: selection !== null,
    onSelect: receiveSelection,
    onRoute: setRoute,
    onCancel: cancelPreviewSelection,
    onProblem: setMessage,
    onToggle: toggleSelection,
  })
  const threads = notes.map((note) => improvementThreadView(note, preview.resolutions.get(note.id)))
  const pending = countPendingImprovements(threads)

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (isAnnotationShortcut(event) && toggleSelection()) event.preventDefault()
  })
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      handleShortcut(event)
    }
    window.addEventListener("keydown", keydown)
    return () => window.removeEventListener("keydown", keydown)
  }, [])

  useLayoutEffect(() => {
    if (composerOpen) draftRef.current?.focus()
  }, [composerOpen])

  function openNotes() {
    if (canvas.selectionDisabled) return
    setPanelOpen(true)
    canvas.onOpenNotes()
  }

  function toggleSelection() {
    if (
      !preview.ready ||
      !saved.state ||
      canvas.selectionDisabled ||
      selection ||
      discarding ||
      canvas.hubOpen ||
      document.querySelector('[role="dialog"], dialog[open], [role="menu"]')
    )
      return false
    if (annotating) cancelPreviewSelection(false)
    else beginSelection()
    return true
  }

  function beginSelection() {
    const identity = saved.state?.identity
    if (canvas.selectionDisabled || identity === undefined) return
    canvas.onOpenNotes()
    const generation = ++captureGeneration.current
    // Picking starts now; the source snapshot for this attempt finishes in the background.
    const attempt: CaptureAttempt = { identity, result: saved.capture() }
    captureAttempt.current = attempt
    setCaptureError("")
    setAnnotating(true)
    setPanelOpen(false)
    setMessage(copy.selectHint)
    void attempt.result.then((settled) => {
      attempt.settled = settled
      setSelection((previous) =>
        previous?.attempt === attempt ? { ...previous, capture: settled } : previous,
      )
      if (generation === captureGeneration.current) setCaptureError(settled.error)
    })
  }

  function closeComposer() {
    if (submitting) return
    if (draft !== "") {
      setDiscarding(true)
      return
    }
    setSelection(null)
    cancelPreviewSelection()
  }

  async function save(fixNow = false) {
    if (!selection || !draft.trim() || submitting || selectionChanged) return
    const picked = selection
    const body = draft.trim()
    setSubmitting(true)
    let stored: boolean
    try {
      const capture = picked.capture ?? (await picked.attempt?.result)
      const checked = { ...picked, capture }
      // The composer shows the branch change once this attempt's capture renders.
      if (!capture || !selectionMatches(checked, currentIdentity.current)) return
      // Show a capture failure before saving locally; the next Save is the informed choice.
      if (!picked.capture && !capture.source && capture.error) return
      let identity = currentIdentity.current
      if (!capture.source) {
        // No source pins this note to a branch, so confirm the checkout before a local-only write.
        identity = await saved.confirmIdentity()
        if (!selectionMatches(checked, identity)) return
      }
      const input = {
        identity,
        sourceId: capture.source?.sourceId,
        body,
        anchor: picked.anchor,
      }
      stored = fixNow
        ? (await saved.createAndFix(input)).changed
        : await saved.change("create", input)
    } finally {
      setSubmitting(false)
    }
    if (!stored) return
    setDraft("")
    setSelection(null)
    if (fixNow) {
      setPanelOpen(false)
      cancelPreviewSelection()
    } else beginSelection()
    setMessage(copy.saved)
  }

  return (
    <section
      aria-label={copy.title}
      className="improvement-demo"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && !selection)
          cancelPreviewSelection()
      }}
    >
      {canvas.toolbarTarget &&
        createPortal(
          <div role="group" aria-label={copy.title} className="improvement-demo__split">
            <ShortcutTooltip ref={annotateRef} text={copy.annotate} shortcut="S" type="description">
              <Button
                ref={annotateRef}
                size="small"
                variant="secondary"
                className="canvas-toolbar-compact-button"
                aria-label={copy.annotate}
                aria-keyshortcuts="S"
                leadingVisual={<CrosshairsIcon />}
                aria-pressed={annotating}
                disabled={canvas.selectionDisabled || !preview.ready || !saved.state}
                onClick={() => {
                  if (annotating) cancelPreviewSelection()
                  else beginSelection()
                }}
              >
                <span className="canvas-toolbar-button-label">{copy.annotate}</span>
              </Button>
            </ShortcutTooltip>
            <Button
              ref={notesToggleRef}
              size="small"
              variant="secondary"
              aria-label={copy.openNotes(notesCount)}
              aria-expanded={notesOpen}
              disabled={canvas.selectionDisabled}
              onClick={() => (notesOpen ? closeNotesRef.current?.() : openNotes())}
            >
              <HubCounter>{notesCount}</HubCounter>
            </Button>
          </div>,
          canvas.toolbarTarget,
        )}
      <ImprovementThreads
        identity={saved.state?.identity ?? ""}
        controls={false}
        returnFocusRef={notesToggleRef}
        closeRef={closeNotesRef}
        open={notesOpen && !selection}
        active={notesVisible}
        onInteractionChange={setThreadInteraction}
        onOpen={openNotes}
        onClose={() => {
          setPanelOpen(false)
          notesToggleRef.current?.focus()
        }}
        threads={threads}
        busy={saved.busy || !saved.state}
        routeError={routeError}
        onLeave={() => setRouteProblem(null)}
        interruptedCount={interruptedCount}
        onResume={saved.resume}
        error={
          sidebarError ||
          saved.state?.profileError ||
          (!saved.state ? copy.storageLoading : !preview.ready ? copy.bridgeUnavailable : "")
        }
        onSelect={(id) => {
          const note = notes.find((item) => item.id === id)
          if (!note) return
          setRouteProblem(null)
          if (note.route === route) return
          const problem = { id, identity: saved.state?.identity }
          const base = new URL(canvas.prototypeUrl)
          if (!URL.canParse(note.route, base)) {
            setRouteProblem(problem)
            return
          }
          const destination = new URL(note.route, base)
          if (destination.origin !== base.origin || destination.username || destination.password) {
            setRouteProblem(problem)
            return
          }
          canvas.onNavigate(destination.href)
        }}
        onFollowUp={(thread, body) =>
          saved.change("follow-up", {
            id: thread.id,
            expectedNoteRevision: thread.revision,
            body,
          })
        }
        onResolve={(thread) =>
          saved.change("status", {
            id: thread.id,
            expectedNoteRevision: thread.revision,
            status: "resolved",
          })
        }
        onFixSelected={(threads) =>
          saved.change("fix", {
            noteIds: threads.map(({ id, revision }) => ({ id, revision })),
          })
        }
        onDelete={(thread) =>
          saved.change("delete", {
            id: thread.id,
            expectedNoteRevision: thread.revision,
          })
        }
        onDeleteSelected={(threads) =>
          saved.change("delete-selected", {
            noteIds: threads.map(({ id, revision }) => ({ id, revision })),
          })
        }
        onRetrySelected={(threads) =>
          saved.change("retry-selected", {
            noteIds: threads.map(({ id, revision }) => ({ id, revision })),
          })
        }
        onFix={() => saved.change("fix")}
        onRetry={(thread) =>
          saved.change("status", {
            id: thread.id,
            expectedNoteRevision: thread.revision,
            status: "open",
          })
        }
      />
      {active && annotating && !canvas.hubOpen ? (
        <PrototypeCanvasFixPill
          count={pending}
          disabled={!saved.state || threadInteraction || Boolean(selection)}
          busy={saved.busy}
          returnFocusRef={annotateRef}
          onFix={() => {
            void saved.change("fix")
          }}
        />
      ) : null}
      <p className="visually-hidden" role="status">
        {message}
      </p>
      {showDetachedError ? (
        <p role="alert" className="improvement-demo__notice">
          {reviewError}
        </p>
      ) : null}
      {composerOpen ? (
        <CanvasDialog
          title={copy.add}
          closeLabel={copy.closeComposer}
          returnFocusRef={annotateRef}
          closeDisabled={submitting}
          onClose={closeComposer}
          className="improvement-demo__composer"
        >
          {composerError ? (
            <p role="alert" className="improvement-demo__notice">
              {composerError}
            </p>
          ) : null}
          {selectionChanged ? (
            <p role="alert" className="improvement-demo__notice">
              {copy.branchChanged}
            </p>
          ) : null}
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <FormControl fullWidth>
              <FormControl.Label>{copy.label}</FormControl.Label>
              <Textarea
                ref={draftRef}
                value={draft}
                maxLength={10000}
                rows={4}
                readOnly={submitting}
                placeholder={copy.placeholder}
                onChange={(event) => setDraft(event.target.value)}
                required
              />
            </FormControl>
            <div className="improvement-demo__dialog-actions">
              <Button
                type="button"
                size="small"
                variant="secondary"
                disabled={!canSave}
                onClick={() => void save(true)}
              >
                {copy.fixNow}
              </Button>
              <Button type="submit" size="small" variant="primary" disabled={!canSave}>
                {copy.save}
              </Button>
            </div>
          </form>
        </CanvasDialog>
      ) : null}
      {discarding && saved.state ? (
        <CanvasDialog
          title={copy.discardTitle}
          closeLabel={copy.closeDiscard}
          returnFocusRef={annotateRef}
          onClose={() => setDiscarding(false)}
        >
          <p>{copy.discardBody}</p>
          <div className="improvement-demo__dialog-actions">
            <Button size="small" variant="secondary" onClick={() => setDiscarding(false)}>
              {copy.keep}
            </Button>
            <Button
              size="small"
              variant="primary"
              onClick={() => {
                setDiscarding(false)
                setSelection(null)
                setDraft("")
                cancelPreviewSelection()
              }}
            >
              {copy.discard}
            </Button>
          </div>
        </CanvasDialog>
      ) : null}
    </section>
  )
}
