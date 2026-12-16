import { CrosshairsIcon } from "@primer/octicons-react"
import { Button, FormControl, Textarea } from "@primer/react-brand"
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

import { HubCounter } from "@components/hub-counter"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { PrototypeCanvasFixPill } from "@components/prototype-canvas-fix-pill"
import { ShortcutTooltip } from "@components/shortcut-tooltip"
import { ImprovementThreads } from "@features/prototype-canvas-improvement-threads"
import { useReviewError } from "@hooks/use-review-error"
import { isAnnotationShortcut } from "@utils/is-annotation-shortcut"
import { getSelectionAnchorPoint } from "@utils/get-selection-anchor-point"
import type { ReviewAnchor } from "@utils/review-anchor/types"
import { countPendingImprovements } from "@utils/count-pending-improvements"
import { copy } from "./en"
import { NoteComposer } from "./note-composer"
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
    hubOrigin?: string | null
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
type Confirmed = { value: string | undefined }
// One picking attempt owns one source capture; its note is saved only with that capture.
type CaptureAttempt = {
  identity: Promise<string | undefined>
  confirmed?: Confirmed
  result: Promise<CaptureResult>
  settled?: CaptureResult
}
type Selection = {
  attempt: CaptureAttempt | null
  pick: Promise<string | undefined>
  activation?: Confirmed
  picked?: Confirmed
  capture?: CaptureResult
  anchor: ReviewAnchor
}

// The checkout's branch at activation, at the pick, in a captured source and now must all agree.
function selectionMatches(selection: Selection, identity: string | undefined) {
  const source = selection.capture?.source
  return (
    identity !== undefined &&
    selection.activation?.value === identity &&
    selection.picked?.value === identity &&
    (!source || source.identity === identity)
  )
}

// A settled check that names another branch; pending checks don't conflict yet.
function selectionConflicts(selection: Selection, identity: string | undefined) {
  return [
    selection.activation?.value,
    selection.picked?.value,
    selection.capture?.source?.identity,
  ].some((value) => value !== undefined && value !== identity)
}

function selectionUnconfirmed(selection: Selection) {
  return [selection.activation, selection.picked].some(
    (check) => check !== undefined && check.value === undefined,
  )
}

export function ImprovementNotesPrototype({ canvas }: Props) {
  const [route, setRoute] = useState("")
  const [annotating, setAnnotating] = useState(false)
  const [captureError, setCaptureError] = useState("")
  const [selection, setSelection] = useState<Selection | null>(null)
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState<false | "waiting" | "writing">(false)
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
    scope: canvas.hubOrigin,
  })
  const notes = saved.state?.notes ?? []
  const captureGeneration = useRef(0)
  const captureAttempt = useRef<CaptureAttempt | null>(null)
  const saveRun = useRef(0)
  const currentIdentity = useRef(saved.state?.identity)
  const annotateRef = useRef<HTMLButtonElement>(null)
  const draftRef = useRef<HTMLTextAreaElement>(null)
  const notesToggleRef = useRef<HTMLButtonElement>(null)
  const closeNotesRef = useRef<(() => void) | null>(null)
  const selectionChanged =
    selection !== null && selectionConflicts(selection, saved.state?.identity)
  const selectionNotice = !selection
    ? ""
    : selectionChanged
      ? copy.branchChanged
      : selectionUnconfirmed(selection)
        ? copy.branchUnconfirmed
        : ""
  const composerOpen = selection !== null && !discarding && saved.state !== null
  const selectedAnchor = selection?.anchor
  const composerPoint = useMemo(
    () => (selectedAnchor ? getSelectionAnchorPoint(selectedAnchor) : null),
    [selectedAnchor],
  )
  const notesCount = notes.filter((note) => note.status !== "resolved").length
  const routeError =
    routeProblem &&
    routeProblem.identity === saved.state?.identity &&
    notes.some((note) => note.id === routeProblem.id)
      ? copy.routeUnavailable
      : ""
  const canSave = Boolean(draft.trim()) && !submitting && !selectionNotice
  const onInteractionChange = canvas.onInteractionChange
  const syncErrorKind = saved.state?.syncErrorKind
  const syncError =
    syncErrorKind === "branch-undiscovered" || syncErrorKind === "local-only"
      ? null
      : saved.state?.syncError
  // A branch notice replaces the local-only capture notice; that note can't be saved here.
  const activeCaptureError = selection
    ? selectionNotice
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

  function receiveSelection(anchor: ReviewAnchor) {
    const attempt = captureAttempt.current
    // The checkout can change between polls, so read its branch at the pick itself.
    const pick = saved.readIdentity()
    setSelection({
      attempt,
      pick,
      activation: attempt?.confirmed,
      capture: attempt?.settled,
      anchor,
    })
    setDraft("")
    void pick.then((value) =>
      setSelection((previous) =>
        previous?.pick === pick ? { ...previous, picked: { value } } : previous,
      ),
    )
  }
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
    if (canvas.selectionDisabled || !saved.state) return
    canvas.onOpenNotes()
    const generation = ++captureGeneration.current
    // Picking starts now; the checkout's branch and source snapshot for this attempt are read in
    // the background instead of trusting the last poll.
    const attempt: CaptureAttempt = { identity: saved.readIdentity(), result: saved.capture() }
    captureAttempt.current = attempt
    setCaptureError("")
    setAnnotating(true)
    setPanelOpen(false)
    setMessage(copy.selectHint)
    void attempt.identity.then((value) => {
      attempt.confirmed = { value }
      setSelection((previous) =>
        previous?.attempt === attempt ? { ...previous, activation: { value } } : previous,
      )
    })
    void attempt.result.then((settled) => {
      attempt.settled = settled
      setSelection((previous) =>
        previous?.attempt === attempt ? { ...previous, capture: settled } : previous,
      )
      if (generation === captureGeneration.current) setCaptureError(settled.error)
    })
  }

  function closeComposer() {
    if (submitting === "writing") return
    // Nothing has been written while Save waits for its checks, so closing abandons that wait.
    if (submitting) {
      saveRun.current++
      setSubmitting(false)
    }
    if (draft !== "") {
      setDiscarding(true)
      return
    }
    setSelection(null)
    cancelPreviewSelection()
  }

  async function save(fixNow = false) {
    if (!selection || !draft.trim() || submitting || selectionNotice) return
    const picked = selection
    const body = draft.trim()
    const run = ++saveRun.current
    setSubmitting("waiting")
    let stored: boolean
    try {
      const [capture, activation, pick] = await Promise.all([
        picked.capture ?? picked.attempt?.result,
        picked.activation?.value ?? picked.attempt?.identity,
        picked.picked?.value ?? picked.pick,
      ])
      if (run !== saveRun.current) return
      const checked = {
        ...picked,
        capture,
        activation: { value: activation },
        picked: { value: pick },
      }
      // The composer shows a branch notice once this attempt's checks render.
      if (!capture || !selectionMatches(checked, currentIdentity.current)) return
      // Show a capture failure before saving locally; the next Save is the informed choice.
      if (!picked.capture && !capture.source && capture.error) return
      let identity = currentIdentity.current
      if (!capture.source) {
        // No source pins this note to a branch, so confirm the checkout before a local-only write.
        identity = await saved.confirmIdentity()
        if (run !== saveRun.current || !selectionMatches(checked, identity)) return
      }
      const input = {
        identity,
        sourceId: capture.source?.sourceId,
        body,
        anchor: picked.anchor,
      }
      setSubmitting("writing")
      stored = fixNow
        ? (await saved.createAndFix(input)).changed
        : await saved.change("create", input)
    } finally {
      if (run === saveRun.current) setSubmitting(false)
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
                  // An open composer keeps its pick until it closes.
                  if (selection) return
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
      {composerOpen && composerPoint ? (
        <NoteComposer
          anchorPoint={composerPoint}
          title={copy.add}
          closeLabel={copy.closeComposer}
          moveLabel={copy.moveComposer}
          returnFocusRef={annotateRef}
          closeDisabled={submitting === "writing"}
          onClose={closeComposer}
        >
          {composerError ? (
            <p role="alert" className="improvement-demo__notice">
              {composerError}
            </p>
          ) : null}
          {selectionNotice ? (
            <p role="alert" className="improvement-demo__notice">
              {selectionNotice}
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
                readOnly={Boolean(submitting)}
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
        </NoteComposer>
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
