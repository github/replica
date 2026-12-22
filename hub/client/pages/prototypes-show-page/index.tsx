import { HistoryIcon, LinkExternalIcon, ScreenFullIcon } from "@primer/octicons-react"
import { IconButton, Stack } from "@primer/react"
import { useEffect, useId, useRef, useState } from "react"
import type { SubmitEvent } from "react"

import { AgentScreenshotPair } from "@components/agent-screenshot-pair"
import { HubAlert } from "@components/hub-alert"
import { HubConfirmDialog } from "@components/hub-confirm-dialog"
import type { CopilotAppSubmission } from "@components/copilot-app-continuation/types"
import { CopilotAppContinuationDialog } from "@components/copilot-app-continuation-dialog"
import { Blankslate } from "@primer/react/experimental"
import { CopyableTextInput } from "@components/copyable-text-input"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { PrototypeBriefComposer } from "@components/prototype-brief-composer"
import { PrototypeDeletionDetails } from "@components/prototype-deletion-details"
import { PrototypePreview } from "@features/prototype-preview"
import { PreviewUnavailable } from "@features/preview-unavailable"
import { MinimizedReviewToolbar } from "@features/minimized-review-toolbar"
import { PrototypeWorkspace } from "@features/prototype-workspace"
import type { PrototypeWorkspaceHeaderProps } from "@features/prototype-workspace-header/types"
import { ReviewCommentComposer } from "@features/review-comment-composer"
import { ReviewCommentMarkers } from "@features/review-comment-markers"
import { ReviewCommentsSidebar } from "@features/review-comments-sidebar"
import { ReviewThreadConversation } from "@features/review-thread-conversation"
import { useCopilotHandoff } from "@hooks/use-copilot-handoff"
import { createPrototypeSubmission } from "@utils/create-prototype-submission"
import { createPreviewPrototypePrompt } from "@utils/create-preview-prototype-prompt"
import { previewLogicalPathname } from "@utils/preview-logical-pathname"
import { readPreviewReturnPath } from "@utils/read-preview-return-path"
import { reviewCommentVisibilityCopy } from "@utils/review-comment/en"

import { PrototypeDescriptionDialog } from "./prototype-description-dialog"
import type { PrototypePreviewOnlyPageProps, PrototypesShowPageProps } from "./types"

import "./styles.css"

export function PrototypesShowPage(props: PrototypesShowPageProps | PrototypePreviewOnlyPageProps) {
  const bridge = props.review ? props.review.bridge : props.previewBridge
  const {
    data,
    iframeRef,
    previewTheme,
    review,
    reviewUnavailableLabel,
    initialComposerExpanded = false,
    onCommentDraftChange,
    pendingCommentNavigation,
    onNotificationMessageOpened,
    onOpenApp,
    authorizeHandoff,
    viewerUrl,
    monitorPreview,
    minimized: controlledMinimized,
    initialMinimized = false,
    onMinimizedChange,
    onSaveDetails,
    savingDetails = false,
    detailsError = null,
    detailsSaved = false,
    onDeletePrototype,
    deletingPrototype = false,
    deletePrototypeError = null,
  } = props
  const canEditDetails = Boolean(data.detailsEditPath || onSaveDetails)
  const [localMinimized, setLocalMinimized] = useState(initialMinimized)
  const [agentReportedUseOpen, setAgentReportedUseOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const deletion = onDeletePrototype ? data.deletePrototype : undefined
  const deleteQuestionId = useId()
  const appliedLearningsCaptionId = useId()
  const [controlsToolbar, setControlsToolbar] = useState<HTMLSpanElement | null>(null)
  const [workspaceControlsToolbar, setWorkspaceControlsToolbar] = useState<HTMLSpanElement | null>(
    null,
  )
  const minimized = Boolean(data.selectedBuild) && (controlledMinimized ?? localMinimized)
  const [infoMode, setInfoMode] = useState<"view" | "edit" | null>(
    data.alert ? (canEditDetails ? "edit" : "view") : null,
  )
  const infoOpen = infoMode !== null
  const [composerExpanded, setComposerExpanded] = useState(initialComposerExpanded)
  const [branchBrief, setBranchBrief] = useState("")
  const branchInput = useRef<HTMLTextAreaElement>(null)
  const [submission, setSubmission] = useState<CopilotAppSubmission | null>(null)
  const handoff = useCopilotHandoff(authorizeHandoff)
  const canBranch = data.branchSubmissionMode === "copilot" && Boolean(data.newPrototypePath)
  const matchingAgentReport =
    data.agentReportedUse &&
    data.agentReportedUse.buildNumber === (data.selectedBuild?.number ?? data.selectedBuildNumber)
      ? data.agentReportedUse
      : undefined
  const agentReportedUseDialogOpen = agentReportedUseOpen && Boolean(matchingAgentReport)
  const modalOpen = infoOpen || Boolean(submission) || agentReportedUseDialogOpen
  const desktopScreenshot =
    previewTheme === "dark"
      ? (data.desktopDarkScreenshotUrl ?? data.desktopScreenshotUrl)
      : data.desktopScreenshotUrl
  const narrowScreenshot =
    previewTheme === "dark"
      ? (data.narrowDarkScreenshotUrl ?? data.narrowScreenshotUrl)
      : data.narrowScreenshotUrl
  const savedScreenshot = desktopScreenshot ?? narrowScreenshot
  const selectedThread = review?.selectedThread
  const reviewDraftOpen = bridge.selectedAnchor !== null || Boolean(review?.conversationDraftActive)
  const canToggleCommentVisibility = Boolean(review?.threads.length)
  const commentsVisible = review?.showPins || review?.sidebarOpen || Boolean(selectedThread)
  const reviewControls: PrototypeWorkspaceHeaderProps["reviewControls"] = review
    ? {
        bridgeReady: bridge.ready && Boolean(data.selectedBuild),
        canCreateComment: !data.reviewReadOnly,
        menuLabel: reviewCommentVisibilityCopy.menuLabel,
        selectionBlocked:
          reviewDraftOpen || (Boolean(data.reviewReadOnly) && !canToggleCommentVisibility),
        selecting: bridge.selecting,
        shortcuts: !data.reviewReadOnly,
        visibilityAction: canToggleCommentVisibility
          ? {
              label: commentsVisible
                ? reviewCommentVisibilityCopy.hideLabel
                : reviewCommentVisibilityCopy.showLabel,
              onToggle: () => {
                if (reviewDraftOpen) return

                review.setShowPins(!commentsVisible)
                if (commentsVisible) {
                  review.setSidebarOpen(false)
                  if (selectedThread) review.closeThread()
                }
              },
            }
          : undefined,
        onCancelSelection: bridge.cancelSelection,
        onStartSelection: review.startSelection,
        commentCount: review.threads.length,
        hasUnreadComments:
          Boolean(data.reviewComments.supportsReadState) &&
          review.threads.some((thread) => thread.unread),
        sidebarToggleBlocked: reviewDraftOpen,
        sidebarOpen: review.sidebarOpen,
        onToggleSidebar: review.toggleSidebar,
        copy: data.reviewComments.copy,
      }
    : undefined

  function changeMinimized(value: boolean) {
    setLocalMinimized(value)
    onMinimizedChange?.(value)
    if (!bridge.selectedAnchor && !review?.conversationDraftActive) {
      iframeRef.current?.focus({ preventScroll: true })
    }
  }
  useEffect(() => {
    if (!infoOpen && !composerExpanded && !submission && document.activeElement === document.body) {
      iframeRef.current?.focus({ preventScroll: true })
    }
  }, [infoOpen, composerExpanded, submission, iframeRef])

  let address = data.selectedBuild?.previewUrl ?? ""
  let externalAddress = address
  let isolatedPreview = false
  if (address && bridge.route) {
    const authorizationUrl = new URL(address)
    const previewOrigin = authorizationUrl.searchParams.get("preview_origin")
    if (previewOrigin) {
      isolatedPreview = true
      const viewerUrl = new URL(previewOrigin)
      viewerUrl.pathname = bridge.route.pathname
      viewerUrl.search = bridge.route.search
      viewerUrl.hash = bridge.route.hash
      address = viewerUrl.toString()
      const returnPath = readPreviewReturnPath(
        `${previewLogicalPathname(bridge.route.pathname, bridge.previewMount)}${bridge.route.search}${bridge.route.hash}`,
      )
      if (returnPath) {
        authorizationUrl.searchParams.set("route", returnPath)
        if (bridge.previewMount !== undefined)
          authorizationUrl.searchParams.set("route_kind", "logical")
        else authorizationUrl.searchParams.delete("route_kind")
      }
      externalAddress = authorizationUrl.toString()
    } else {
      authorizationUrl.pathname = bridge.route.pathname
      authorizationUrl.search = bridge.route.search
      authorizationUrl.hash = bridge.route.hash
      address = authorizationUrl.toString()
      externalAddress = address
    }
  }
  const openAddress = externalAddress
  if (!isolatedPreview) {
    address = viewerUrl ?? address
    externalAddress = viewerUrl ?? externalAddress
  }
  const privatePreviewActions =
    data.privatePreviewUrl && data.privatePreviewBuildId ? (
      <div className="review-shell__address-bar">
        {data.privateReviewLink ? (
          <CopyableTextInput
            compact
            value={data.privateReviewLink}
            label={data.privatePreviewLinkLabel}
            copyLabel={data.copyPrivatePreviewLinkLabel}
            copiedLabel={data.copiedPrivatePreviewLinkLabel}
            copyErrorLabel={data.copyPreviewUrlErrorLabel}
          />
        ) : (
          <span role="status">This exact review location cannot be copied.</span>
        )}
        {/* One same-origin POST opens the exact Build in a new tab without a confirmation page. */}
        <form method="post" action={data.privatePreviewUrl} target="_blank" rel="noopener">
          <input type="hidden" name="start" value="one-click" />
          <input type="hidden" name="buildId" value={data.privatePreviewBuildId} />
          <IconButton
            type="submit"
            icon={LinkExternalIcon}
            aria-label={data.openPrivatePreviewInNewTabLabel}
            description={data.openPrivatePreviewInNewTabLabel}
            variant="invisible"
            size="small"
          />
        </form>
        {data.inlinePreviewUrl ? (
          <IconButton
            icon={ScreenFullIcon}
            aria-label={data.minimizeHubLabel}
            description={data.minimizeHubLabel}
            onClick={() => changeMinimized(true)}
            variant="invisible"
            size="small"
          />
        ) : null}
      </div>
    ) : null

  function branchFromHere() {
    setInfoMode(null)
    setComposerExpanded(true)
    if (composerExpanded) branchInput.current?.focus()
  }

  async function submitBranch(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!branchBrief.trim() || !canBranch) return

    const prompt = createPreviewPrototypePrompt({
      brief: branchBrief,
      branchInstructions: data.branchInstructions,
      branchPageInstructions: data.branchPageInstructions,
      previewUrl: data.selectedBuild?.previewUrl,
      previewReady: monitorPreview ? bridge.ready : undefined,
      initialRoute: data.branchInitialRoute,
      route: bridge.route,
      previewMount: bridge.previewMount,
    })
    await handoff.prepare(() =>
      setSubmission(
        createPrototypeSubmission({
          repositoryName: data.repositoryName,
          branchName: data.branchName,
          prompt,
        }),
      ),
    )
  }

  function closeContinuation() {
    setSubmission(null)
    setComposerExpanded(true)
  }

  const conversation =
    selectedThread && review ? (
      <div className="review-thread-conversation-layer">
        <ReviewThreadConversation
          key={selectedThread.root.id}
          thread={selectedThread}
          anchorPoint={review.selectedThreadPoint}
          bodyMaximumBytes={data.reviewComments.bodyMaximumBytes}
          mutation={review.comments.mutation}
          copy={data.reviewComments.copy}
          readOnly={data.reviewReadOnly}
          notificationId={data.initialNotificationId}
          notificationMessageId={data.initialCommentId}
          onNotificationMessageOpened={onNotificationMessageOpened}
          onClose={review.closeThread}
          onDraftStateChange={review.setConversationDraftActive}
          onReply={async (body) =>
            Boolean(await review.comments.createReply(selectedThread.root.id, body))
          }
          onEdit={async (commentId, body) =>
            Boolean(await review.comments.editComment(commentId, body))
          }
          onDelete={review.deleteComment}
          onRestore={
            data.reviewReadOnly
              ? undefined
              : async (commentId) => Boolean(await review.comments.restoreComment(commentId))
          }
          onResolve={async () =>
            Boolean(await review.comments.resolveThread(selectedThread.root.id))
          }
          onReopen={async () => Boolean(await review.comments.reopenThread(selectedThread.root.id))}
          onAddReaction={
            data.reviewComments.supportsReactions
              ? async (commentId, content) =>
                  Boolean(await review.comments.addReaction(commentId, content))
              : undefined
          }
          onRemoveReaction={
            data.reviewComments.supportsReactions
              ? async (commentId, content) =>
                  Boolean(await review.comments.removeReaction(commentId, content))
              : undefined
          }
          onMarkRead={
            data.reviewComments.supportsReadState
              ? async (version) =>
                  Boolean(await review.comments.markThreadRead(selectedThread.root.id, version))
              : undefined
          }
          onMarkUnread={
            data.reviewComments.supportsReadState
              ? async () => Boolean(await review.comments.markThreadUnread(selectedThread.root.id))
              : undefined
          }
        />
      </div>
    ) : null

  // Pins, the conversation and the composer sit over whichever frame runs the review bridge.
  const reviewOverlays = (
    <>
      {review?.showPins ? (
        <ReviewCommentMarkers
          threads={review.visibleThreads}
          resolutions={review.bridge.resolutions}
          selectedThreadId={review.selectedThreadId}
          selectionBlocked={review.bridge.selectedAnchor !== null || review.conversationDraftActive}
          copy={data.reviewComments.copy}
          onSelect={review.selectThread}
        />
      ) : null}

      {conversation}

      {bridge.selectionFailure ? (
        <div className="review-shell__notice">
          <HubAlert
            variant="critical"
            title={
              bridge.selectionFailure === "area-too-small"
                ? data.reviewComments.copy.areaTooSmallLabel
                : bridge.selectionFailure === "area-unavailable"
                  ? data.reviewComments.copy.areaUnavailableLabel
                  : data.reviewComments.copy.selectionFailedLabel
            }
            layout="compact"
          />
        </div>
      ) : null}

      {review && bridge.selectedAnchor && review.selectedAnchorPoint ? (
        <ReviewCommentComposer
          anchorPoint={review.selectedAnchorPoint}
          bodyMaximumBytes={data.reviewComments.bodyMaximumBytes}
          copy={data.reviewComments.copy}
          creating={review.comments.mutation?.kind === "create"}
          returnFocusRef={iframeRef}
          onDraftChange={onCommentDraftChange}
          pendingNavigation={pendingCommentNavigation}
          onSubmit={review.createComment}
          onDiscard={review.bridge.clearSelection}
        />
      ) : null}
    </>
  )

  return (
    <>
      <div className="review-workspace-layer" data-minimized={minimized}>
        <PrototypeWorkspace
          data={data}
          preview
          onShowInfo={() => setInfoMode("view")}
          onShowAgentReportedUse={
            matchingAgentReport ? () => setAgentReportedUseOpen(true) : undefined
          }
          editDetails={
            canEditDetails && data.editDetailsLabel
              ? { label: data.editDetailsLabel, onClick: () => setInfoMode("edit") }
              : undefined
          }
          fork={canBranch ? { label: data.forkLabel, onClick: branchFromHere } : undefined}
          deletePrototype={
            deletion ? { label: deletion.label, onClick: () => setDeleteOpen(true) } : undefined
          }
          reviewControls={reviewControls}
          onControlsToolbarMount={data.controlsIdentity ? setWorkspaceControlsToolbar : undefined}
        >
          <div
            className={`review-page${review?.sidebarOpen ? " review-page--comments-open" : ""}${minimized ? " review-page--minimized" : ""}`}
          >
            <Stack gap="none" className="review-shell" padding="none">
              {reviewUnavailableLabel ? (
                <HubAlert
                  className="review-shell__integration-notice"
                  variant="info"
                  title={reviewUnavailableLabel}
                  layout="compact"
                />
              ) : null}

              {review?.comments.mutationError ? (
                <HubAlert
                  variant="warning"
                  title={review.comments.mutationError}
                  layout="compact"
                />
              ) : null}
              {data.notificationErrorLabel ? (
                <HubAlert variant="warning" title={data.notificationErrorLabel} layout="compact" />
              ) : null}

              {data.inlinePreviewUrl ? (
                <>
                  {minimized ? null : privatePreviewActions}
                  <div className="review-shell__inline-preview">
                    <iframe
                      key={data.inlinePreviewUrl}
                      ref={iframeRef}
                      src={data.inlinePreviewUrl}
                      title={`${data.prototypeName} private preview`}
                      sandbox="allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
                      tabIndex={modalOpen ? -1 : undefined}
                      style={{ colorScheme: previewTheme }}
                      onLoad={bridge.handleFrameLoad}
                    />
                    {reviewOverlays}
                  </div>
                </>
              ) : data.selectedBuild && !minimized ? (
                privatePreviewActions
              ) : null}
              {data.inlinePreviewUrl ? null : data.selectedBuild ? (
                <PrototypePreview
                  address={address}
                  externalAddress={externalAddress}
                  openAddress={openAddress}
                  copy={data}
                  iframeRef={iframeRef}
                  previewUrl={data.selectedBuild.previewUrl}
                  frameTitle={data.selectedBuild.frameTitle}
                  previewTheme={previewTheme}
                  modalOpen={modalOpen}
                  controlsIdentity={data.controlsIdentity}
                  controlsToolbar={workspaceControlsToolbar}
                  minimizedControlsToolbar={controlsToolbar}
                  onLoad={bridge.handleFrameLoad}
                  ready={monitorPreview ? bridge.ready : undefined}
                  fallback={
                    <PreviewUnavailable
                      heading="Interactive preview unavailable"
                      description="Your browser may block this preview when embedded."
                      openUrl={externalAddress}
                      screenshot={savedScreenshot}
                      narrowScreenshot={narrowScreenshot}
                    />
                  }
                  minimized={minimized}
                  minimize={{ label: data.minimizeHubLabel, onClick: () => changeMinimized(true) }}
                >
                  {reviewOverlays}
                </PrototypePreview>
              ) : (
                <div className="review-shell__empty">
                  {savedScreenshot ? (
                    <PreviewUnavailable
                      heading={data.emptyHeading}
                      description={data.emptyLabel}
                      screenshot={savedScreenshot}
                      narrowScreenshot={narrowScreenshot}
                    />
                  ) : (
                    <div className="review-shell__empty-state">
                      <Blankslate spacious role="status" aria-live="polite">
                        <Blankslate.Visual aria-hidden="true">
                          <HistoryIcon size={24} />
                        </Blankslate.Visual>
                        <Blankslate.Heading as="h2">{data.emptyHeading}</Blankslate.Heading>
                        <Blankslate.Description>{data.emptyLabel}</Blankslate.Description>
                      </Blankslate>
                    </div>
                  )}
                  {privatePreviewActions}
                  {conversation}
                </div>
              )}
            </Stack>
            {canBranch ? (
              <div className="review-branch-composer">
                <form onSubmit={(event) => void submitBranch(event)} aria-busy={handoff.pending}>
                  <PrototypeBriefComposer
                    inputRef={branchInput}
                    variant="branch"
                    expanded={composerExpanded}
                    onExpand={() => setComposerExpanded(true)}
                    onCollapse={() => setComposerExpanded(false)}
                    value={branchBrief}
                    onChange={(value) => {
                      setBranchBrief(value)
                    }}
                    label={data.branchPlaceholder}
                    placeholder={data.branchPlaceholder}
                    submitLabel={data.branchSubmitLabel}
                    branchFrom={data.branchFromLabel}
                  />
                </form>
                {handoff.error ? <HubAlert title={handoff.error} variant="critical" /> : null}
              </div>
            ) : null}
            {review && data.selectedBuild ? (
              <div
                className="review-page__comments"
                aria-hidden={!review.sidebarOpen}
                inert={!review.sidebarOpen}
              >
                <ReviewCommentsSidebar
                  threads={review.visibleThreads}
                  currentBuildNumber={data.selectedBuild.number}
                  totalCount={review.visibleThreads.length}
                  hasThreads={review.threads.length > 0}
                  filters={review.filters}
                  participants={review.participants}
                  resolutions={review.bridge.resolutions}
                  selectedThreadId={review.selectedThreadId}
                  selectionBlocked={
                    review.bridge.selectedAnchor !== null || review.conversationDraftActive
                  }
                  closeBlocked={review.conversationDraftActive}
                  showPins={review.showPins}
                  supportsReadState={data.reviewComments.supportsReadState}
                  loading={review.comments.loading}
                  loadFailed={review.comments.loadFailed}
                  copy={data.reviewComments.copy}
                  onClose={review.toggleSidebar}
                  onFiltersChange={review.setFilters}
                  onShowPinsChange={review.setShowPins}
                  onRetry={review.comments.refreshComments}
                  onSelect={review.selectThread}
                  deletedThreads={review.deletedThreads}
                  restoreDisabled={review.comments.mutation !== null}
                  onRestoreThread={data.reviewReadOnly ? undefined : review.restoreThread}
                />
              </div>
            ) : null}
          </div>
        </PrototypeWorkspace>
      </div>
      {minimized && data.selectedBuild ? (
        <MinimizedReviewToolbar
          controlsSlotRef={data.controlsIdentity ? setControlsToolbar : undefined}
          reviewControls={reviewControls}
          maximizeLabel={data.maximizeHubLabel}
          dragLabel={data.dragControlsLabel}
          onMaximize={() => changeMinimized(false)}
        />
      ) : null}
      {infoOpen ? (
        <PrototypeDescriptionDialog
          data={data}
          editing={infoMode === "edit" && canEditDetails}
          onEditingChange={(editing) => setInfoMode(editing ? "edit" : "view")}
          onClose={() => setInfoMode(null)}
          onBranch={branchFromHere}
          onSaveDetails={onSaveDetails}
          savingDetails={savingDetails}
          detailsError={detailsError}
          detailsSaved={detailsSaved}
        />
      ) : null}
      {agentReportedUseDialogOpen && matchingAgentReport ? (
        <CanvasDialog
          title={matchingAgentReport.copy.heading}
          closeLabel={data.closeLabel}
          descriptionId={appliedLearningsCaptionId}
          onClose={() => setAgentReportedUseOpen(false)}
        >
          <p className="review-page__applied-learnings-caption" id={appliedLearningsCaptionId}>
            {matchingAgentReport.copy.caption}
          </p>
          <ul className="review-page__applied-learnings">
            {matchingAgentReport.learnings.map((learning) => (
              <li key={learning.id}>
                <h3>{learning.label}</h3>
                {learning.beforeScreenshotUrl || learning.afterScreenshotUrl ? (
                  <AgentScreenshotPair
                    before={learning.beforeScreenshotUrl ?? null}
                    after={learning.afterScreenshotUrl ?? null}
                    label={learning.label}
                  />
                ) : (
                  <p>{matchingAgentReport.copy.noScreenshotsLabel}</p>
                )}
              </li>
            ))}
          </ul>
        </CanvasDialog>
      ) : null}
      {deleteOpen && deletion && onDeletePrototype ? (
        <HubConfirmDialog
          title={deletion.heading}
          descriptionId={deleteQuestionId}
          confirmLabel={deletingPrototype ? deletion.pendingLabel : deletion.confirmLabel}
          confirmBusy={deletingPrototype}
          closeDisabled={deletingPrototype}
          cancelLabel={deletion.cancelLabel}
          width="32rem"
          onConfirm={() => {
            if (!deletingPrototype) onDeletePrototype()
          }}
          onCancel={() => setDeleteOpen(false)}
        >
          <PrototypeDeletionDetails
            branchName={deletion.branchName}
            questionId={deleteQuestionId}
          />
          {deletePrototypeError ? (
            <HubAlert title={deletePrototypeError} variant="critical" layout="compact" />
          ) : null}
        </HubConfirmDialog>
      ) : null}
      {submission && canBranch ? (
        <CopilotAppContinuationDialog
          submission={submission}
          copy={data.branchContinuation}
          onClose={closeContinuation}
          onOpenApp={onOpenApp}
        />
      ) : null}
    </>
  )
}
