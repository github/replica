import { XIcon } from "@primer/octicons-react"
import { Button, CounterLabel, Heading, IconButton, Spinner, VisuallyHidden } from "@primer/react"
import { useId } from "react"

import { HubAlert } from "@components/hub-alert"
import { HubSidebar } from "@components/hub-sidebar"
import { ReviewCommentFilterControls } from "@features/review-comment-filter-controls"
import { ReviewCommentRow } from "@features/review-comment-row"
import { ReviewDeletedThreadRow } from "@features/review-deleted-thread-row"

import type { ReviewCommentsSidebarProps } from "./types"
import "./styles.css"

export function ReviewCommentsSidebar({
  frame,
  threads,
  currentBuildNumber,
  buildLinkOrigin,
  totalCount,
  hasThreads,
  filters,
  participants,
  resolutions,
  selectedThreadId,
  selectionBlocked,
  closeBlocked,
  closeShortcut = "Shift+C",
  showPins,
  supportsReadState,
  loading,
  loadFailed,
  notice,
  copy,
  onClose,
  onFiltersChange,
  onShowPinsChange,
  onRetry,
  onSelect,
  deletedThreads = [],
  restoreDisabled = false,
  onRestoreThread,
}: ReviewCommentsSidebarProps) {
  const closeDescriptionId = useId()
  const emptyLabel = hasThreads ? copy.noMatchesLabel : copy.emptyLabel
  const content = (
    <>
      {notice}

      <ReviewCommentFilterControls
        compact={!frame}
        filters={filters}
        participants={participants}
        showPins={showPins}
        supportsReadState={supportsReadState}
        copy={copy}
        onFiltersChange={onFiltersChange}
        onShowPinsChange={onShowPinsChange}
      />

      <div className="review-comments-sidebar__body" aria-live="polite">
        {!loadFailed && onRestoreThread && deletedThreads.length ? (
          <div className="review-comments-sidebar__threads">
            {deletedThreads.map(({ root, replies }) => (
              <ReviewDeletedThreadRow
                key={root.id}
                root={root}
                replies={replies}
                copy={copy}
                disabled={restoreDisabled}
                onRestore={onRestoreThread}
              />
            ))}
          </div>
        ) : null}

        {loadFailed ? (
          <div className="review-comments-sidebar__error">
            <HubAlert
              variant="critical"
              layout="compact"
              title={copy.loadErrorLabel}
              action={
                <Button size="small" onClick={onRetry}>
                  {copy.retryLabel}
                </Button>
              }
            />
          </div>
        ) : threads.length === 0 && !loading ? (
          <div className="review-comments-sidebar__state">{emptyLabel}</div>
        ) : (
          <div className="review-comments-sidebar__threads">
            {threads.map((thread) => (
              <ReviewCommentRow
                key={thread.root.id}
                thread={thread}
                currentBuildNumber={currentBuildNumber}
                buildHref={
                  buildLinkOrigin && thread.root.buildPath
                    ? new URL(thread.root.buildPath, buildLinkOrigin).href
                    : undefined
                }
                resolution={resolutions.get(thread.root.id)}
                selected={selectedThreadId === thread.root.id}
                selectionBlocked={selectionBlocked}
                copy={copy}
                onSelect={onSelect}
              />
            ))}
          </div>
        )}

        {loading ? (
          <div className="review-comments-sidebar__loading">
            <Spinner size="small" srText={null} />

            <span>{copy.loadingLabel}</span>
          </div>
        ) : null}
      </div>
    </>
  )
  if (frame)
    return (
      <HubSidebar
        {...frame}
        title={copy.heading}
        closeLabel={copy.closeLabel}
        closeDisabled={closeBlocked}
        closeShortcut={closeShortcut ?? undefined}
        onClose={onClose}
        headerAccessory={<CounterLabel>{totalCount}</CounterLabel>}
      >
        {content}
      </HubSidebar>
    )
  return (
    <aside className="review-comments-sidebar" aria-label={copy.heading}>
      <header className="review-comments-sidebar__header">
        <span className="review-comments-sidebar__heading">
          <Heading as="h2" variant="small">
            {copy.heading}
          </Heading>
          <CounterLabel>{totalCount}</CounterLabel>
        </span>
        <IconButton
          icon={XIcon}
          aria-label={copy.closeLabel}
          aria-keyshortcuts={closeShortcut ?? undefined}
          description={closeBlocked ? undefined : copy.closeLabel}
          title={closeBlocked ? copy.closeLabel : undefined}
          aria-describedby={closeBlocked ? closeDescriptionId : undefined}
          unsafeDisableTooltip={closeBlocked}
          size="small"
          variant="invisible"
          className="review-comments-sidebar__close"
          disabled={closeBlocked}
          onClick={onClose}
        />
        {closeBlocked ? (
          <VisuallyHidden id={closeDescriptionId}>{copy.closeLabel}</VisuallyHidden>
        ) : null}
      </header>
      {content}
    </aside>
  )
}
