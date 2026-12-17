import { useCallback, useState, type ComponentProps } from "react"
import { createPortal } from "react-dom"
import { Button } from "@primer/react-brand"
import { CrosshairsIcon } from "@primer/octicons-react"

import { HubCounter } from "@components/hub-counter"
import { Toolbar } from "@components/prototype-canvas-toolbar"
import { ReviewCommentControl } from "@features/prototype-workspace-header/review-comment-control"
import { reviewCommentsCopy } from "@utils/review-comment/en"
import { copy } from "@features/prototype-canvas-improvement-notes/en"

import "@features/prototype-workspace-header-layout/styles.css"
import "@features/prototype-canvas-improvement-notes/styles.css"

export function ToolbarWithDisabledCounters(props: ComponentProps<typeof Toolbar>) {
  const [targets, setTargets] = useState<{ review: Element; notes: Element } | null>(null)
  const findTargets = useCallback((node: HTMLDivElement | null) => {
    const review = node?.querySelector("#canvas-review-controls")
    const notes = node?.querySelector("#canvas-improvement-controls")
    setTargets(review && notes ? { review, notes } : null)
  }, [])
  return (
    <div ref={findTargets}>
      <Toolbar {...props} />
      {targets
        ? createPortal(
            <div
              className="canvas-review-controls review-shell__comment-actions"
              role="group"
              aria-label={reviewCommentsCopy.heading}
            >
              <ReviewCommentControl
                bridgeReady
                copy={reviewCommentsCopy}
                selectionBlocked
                selecting={false}
                onCancelSelection={() => undefined}
                onStartSelection={() => undefined}
              />
              <Button
                className="canvas-comments-toggle review-shell__comments-toggle"
                variant="secondary"
                size="small"
                aria-label="Comments, 1"
                disabled
              >
                <HubCounter>1</HubCounter>
              </Button>
            </div>,
            targets.review,
          )
        : null}
      {targets
        ? createPortal(
            <div className="improvement-demo__split" role="group" aria-label={copy.title}>
              <Button
                className="canvas-toolbar-compact-button"
                aria-label={copy.annotate}
                variant="secondary"
                size="small"
                leadingVisual={<CrosshairsIcon />}
                disabled
              >
                <span className="canvas-toolbar-button-label">{copy.annotate}</span>
              </Button>
              <Button variant="secondary" size="small" aria-label={copy.openNotes(2)} disabled>
                <HubCounter>2</HubCounter>
              </Button>
            </div>,
            targets.notes,
          )
        : null}
    </div>
  )
}
