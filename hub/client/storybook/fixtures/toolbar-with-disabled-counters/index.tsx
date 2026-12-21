import { useCallback, useState, type ComponentProps } from "react"
import { createPortal } from "react-dom"
import { Button, ButtonGroup } from "@primer/react"
import { CrosshairsIcon } from "@primer/octicons-react"

import { Toolbar } from "@components/prototype-canvas-toolbar"
import { ReviewCommentControl } from "@features/prototype-workspace-header/review-comment-control"
import { reviewCommentsCopy } from "@utils/review-comment/en"
import { copy } from "@features/prototype-canvas-improvement-notes/en"

import "@features/prototype-workspace-header-layout/styles.css"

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
            <ButtonGroup
              className="canvas-review-controls"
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
                size="small"
                aria-label="Comments, 1"
                count={1}
                disabled
              />
            </ButtonGroup>,
            targets.review,
          )
        : null}
      {targets
        ? createPortal(
            <ButtonGroup role="group" aria-label={copy.title}>
              <Button
                className="canvas-toolbar-compact-button"
                aria-label={copy.annotate}
                size="small"
                leadingVisual={<CrosshairsIcon />}
                disabled
              >
                <span className="canvas-toolbar-button-label">{copy.annotate}</span>
              </Button>
              <Button size="small" aria-label={copy.openNotes(2)} count={2} disabled />
            </ButtonGroup>,
            targets.notes,
          )
        : null}
    </div>
  )
}
