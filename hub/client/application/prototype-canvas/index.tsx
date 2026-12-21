import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { CanvasThemeProvider } from "@components/canvas-theme-provider"
import { AppDialogs } from "@features/prototype-canvas-dialogs"
import { BrowserBar } from "@components/prototype-browser-bar"
import { CanvasReviewFeedback } from "@components/canvas-review-feedback"
import { ControlsPanel } from "@components/prototype-controls-panel"
import type { ControlsPanelLayout } from "@components/prototype-controls-panel/types"
import { PrototypeCanvasHubPanel } from "@features/prototype-canvas-hub-panel"
import { copy } from "@utils/prototype-canvas/en"
import { canvasCommentDraftCopy } from "@utils/review-comment/en"
import { request } from "@utils/prototype-canvas-request"
import { resolveShareReadiness } from "@utils/resolve-prototype-share-readiness"
import { Toolbar } from "@components/prototype-canvas-toolbar"
import type { CanvasBootstrap, CanvasConfig } from "@utils/prototype-canvas/types"
import { useBrowserPreviewLaunch } from "@hooks/use-browser-preview-launch"
import { useCanvasAgent } from "@hooks/use-canvas-agent"
import { useCanvasOptionsShortcut } from "@hooks/use-canvas-options-shortcut"
import { useCanvasPublication } from "@hooks/use-canvas-publication"
import { useControlsConnection } from "@hooks/use-prototype-controls-connection"
import { useHubConnection } from "@hooks/use-canvas-hub-connection"
import { useHubStatus } from "@hooks/use-canvas-hub-status"
import { usePreviewNavigation } from "@hooks/use-canvas-preview-navigation"
import { usePrototypeState } from "@hooks/use-canvas-prototype-state"
import { usePublishPreference } from "@hooks/use-canvas-publish-preference"
import { useShareControlSettings } from "@hooks/use-prototype-share-control-settings"
import { useShareFullScreenPreview } from "@hooks/use-share-full-screen-preview"
import { useShareIntent } from "@hooks/use-canvas-share-intent"
import { useShareLinks } from "@hooks/use-canvas-share-links"
import { controlsStatus } from "@utils/prototype-controls-status"

import { CanvasPreviewFrame } from "./preview-frame"
import { ServerConnectionShell } from "./server-connection"
import { requestConnection } from "./server-connection/request-connection"
import { Creation } from "./creation"
import "./styles.css"

const ImprovementNotesPrototype = lazy(() =>
  import("@features/prototype-canvas-improvement-notes").then((module) => ({
    default: module.ImprovementNotesPrototype,
  })),
)

const PrototypeCanvasThreadSample = lazy(() =>
  import("@features/prototype-canvas-thread-sample").then((module) => ({
    default: module.PrototypeCanvasThreadSample,
  })),
)

export function App({ config }: { config: CanvasBootstrap }) {
  const { monitorPrototype, prototypeUrl, token } = config
  const [healthError, setHealthError] = useState("")
  const connection = useMemo(() => requestConnection(token), [token])

  useLayoutEffect(() => {
    document.body.classList.remove("renderer-loading")
  }, [])

  useEffect(() => {
    if (!monitorPrototype) return
    const controller = new AbortController()
    let timer: number | undefined
    async function check() {
      try {
        const status = await request<{ available: boolean }>("/api/prototype/status", token, {
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (status.available !== (prototypeUrl !== null)) {
          reloadCanvas()
          return
        }
        setHealthError("")
      } catch (error) {
        if (!controller.signal.aborted)
          setHealthError(error instanceof Error ? error.message : String(error))
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void check(), 5_000)
    }

    void check()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [monitorPrototype, prototypeUrl, token])

  return config.prototypeUrl === null ? (
    <ServerConnectionShell
      connection={connection}
      onConnected={reloadCanvas}
      healthError={healthError}
    >
      <Creation token={token} />
    </ServerConnectionShell>
  ) : (
    <ConnectedCanvas config={config} healthError={healthError} />
  )
}

function reloadCanvas() {
  window.location.reload()
}

/** Composes canvas workflows while preserving the preview across panels and dialogs. */
function ConnectedCanvas({ config, healthError }: { config: CanvasConfig; healthError: string }) {
  const shellRef = useRef<HTMLElement>(null)
  const toolbarRef = useRef<HTMLElement>(null)
  const addressRef = useRef<HTMLInputElement>(null)
  const publishButtonRef = useRef<HTMLButtonElement>(null)
  const shareButtonRef = useRef<HTMLButtonElement>(null)
  const hubButtonRef = useRef<HTMLButtonElement>(null)
  const connectionButtonRef = useRef<HTMLButtonElement>(null)
  const titleButtonRef = useRef<HTMLButtonElement>(null)
  const controlsButtonRef = useRef<HTMLButtonElement>(null)
  const cancelClick = useRef<(() => void) | null>(null)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [controlsLayout, setControlsLayout] = useState<ControlsPanelLayout>({
    position: null,
    collapsed: false,
    collapsedGroups: {},
  })
  const [hubOpen, setHubOpen] = useState(false)
  const [reviewSurface, setReviewSurface] = useState<"comments" | "improvements">("comments")
  const [commentInteraction, setCommentInteraction] = useState(false)
  const [commentComposerOpen, setCommentComposerOpen] = useState(false)
  const [improvementInteraction, setImprovementInteraction] = useState(false)
  const activateComments = useCallback(() => setReviewSurface("comments"), [])
  const [improvementControls, setImprovementControls] = useState<HTMLDivElement | null>(null)
  const [buildDetailsOpen, setBuildDetailsOpen] = useState(false)
  const feedbackInFlight = useRef(false)
  const [improvingContext, setImprovingContext] = useState(false)
  const [feedbackMessage, setFeedbackMessage] = useState<{
    target: string
    message: string
  } | null>(null)
  const closeHub = useCallback(() => {
    if (!hubOpen) return
    setHubOpen(false)
    hubButtonRef.current?.focus()
  }, [hubOpen])
  const {
    frameRef,
    frameKey,
    source,
    navigation,
    address,
    replaceAddress,
    appearance,
    setAppearance,
    liveRoute,
    initialize,
    reportRoute,
    reload,
    navigate,
    travel,
  } = usePreviewNavigation({
    prototypeUrl: config.prototypeUrl,
    previewUrl: config.previewUrl,
    shellRef,
    cancelClick,
  })
  const controls = useControlsConnection({ ...config, frameRef, address, replaceAddress })
  const controlsState = controls.state
  useCanvasAgent({
    ...config,
    frameRef,
    addressRef,
    appearance,
    navigation,
    liveRoute,
    cancelClick,
    reload: () => {
      if (commentComposerOpen) throw new Error(canvasCommentDraftCopy.navigationBlocked)
      reload()
    },
    controlsConnection: controls.connection,
  })
  const { state, error, setError, refresh } = usePrototypeState(config.token)
  const hub = useHubStatus({
    token: config.token,
    onStatus: initialize,
    onError: setError,
  })
  const browserPreview = useBrowserPreviewLaunch({ ...config, address, status: hub.status })
  const connection = useHubConnection({
    token: config.token,
    status: hub.status,
    onStatusChange: hub.refresh,
    onSelectHub: hub.select,
  })
  const feedbackTarget = JSON.stringify({
    hubOrigin: hub.status?.hubOrigin,
    repository: hub.status?.repository,
    branch: hub.status?.branch,
    reviewConnectionId: hub.status?.reviewConnectionId,
  })
  const canReviewFeedback =
    hub.status?.repositoryAuthorized === true &&
    (hub.status.state === "connected" || hub.status.state === "undiscovered") &&
    Boolean(
      hub.status.repository &&
      hub.status.branch &&
      hub.status.hubOrigin &&
      hub.status.reviewConnectionId,
    )
  const sharing = useShareLinks({
    token: config.token,
    hubStatus: hub.status,
    prototypeState: state,
  })
  useCanvasOptionsShortcut({
    frameRef,
    prototypeUrl: config.prototypeUrl,
    previewUrl: config.previewUrl,
    enabled: Boolean(config.prototypeUrl) && !hubOpen && !sharing.state.open,
    onToggle: () => {
      setControlsOpen((open) => !open)
      if (controlsOpen) controlsButtonRef.current?.focus()
    },
  })
  const shareIntent = useShareIntent({ token: config.token, state, hubStatus: hub.status })
  const publishPreference = usePublishPreference({
    token: config.token,
    enabled:
      hubOpen &&
      hub.status?.state === "connected" &&
      hub.status.prototype?.registered === true &&
      Boolean(hub.status.prototype.build) &&
      hub.status.repository === state?.stats.repository &&
      hub.status.branch === state?.stats.branch,
    repository: state?.stats.repository,
    branch: state?.stats.branch,
    commitSha: state?.stats.commitSha,
    publicationRevision: state?.publishRequest?.requestedAt,
  })
  const publication = useCanvasPublication({
    token: config.token,
    state,
    hubStatus: hub.status,
    error,
    setError,
    refresh,
    refreshHub: hub.refresh,
    preferenceSaving: publishPreference.saving,
  })
  const readiness = resolveShareReadiness(state, hub.status, publication.publication)
  const shareContext = sharing.state.context
  const shareControlSettings = useShareControlSettings(
    shareContext
      ? `${shareContext.hubOrigin}:${shareContext.prototype.repositoryId}:${shareContext.prototype.id}`
      : undefined,
    controls.connection?.getControlValues() ?? {},
    {
      included: shareContext?.controlSettingsIncluded ?? false,
      error: shareContext?.controlSettingsError,
      revision: shareContext?.target,
      onChange: sharing.setControlPreference,
    },
    controls.connection?.getControlValuesError(),
  )
  const sharePreviewPreference = useShareFullScreenPreview({
    fullScreenPreview: shareContext?.fullScreenPreview,
    error: shareContext?.fullScreenPreviewError,
    revision: shareContext?.target,
    onChange: sharing.setPreviewPreference,
  })

  useLayoutEffect(() => {
    const shell = shellRef.current
    const toolbar = toolbarRef.current
    if (!shell || !toolbar) return

    function updateToolbarHeight() {
      const height = toolbar?.getBoundingClientRect().height
      if (height) shell?.style.setProperty("--canvas-toolbar-height", `${height}px`)
    }
    const observer = new ResizeObserver(updateToolbarHeight)
    observer.observe(toolbar)
    updateToolbarHeight()
    return () => observer.disconnect()
  }, [])

  function handleShare() {
    connection.close()
    if (readiness.kind === "ready") {
      void sharing.open()
      return
    }

    shareIntent.begin()
  }

  async function handleImproveContext() {
    if (!canReviewFeedback || feedbackInFlight.current) return

    feedbackInFlight.current = true
    setImprovingContext(true)
    setFeedbackMessage(null)
    try {
      const result = await request<{ requested?: unknown } | null>(
        "/api/hub/feedback-review",
        config.token,
        {
          method: "POST",
          body: feedbackTarget,
        },
      )
      if (result?.requested !== true) throw new Error(copy.invalidResponse)
    } catch (cause) {
      setFeedbackMessage({
        target: feedbackTarget,
        message: copy.feedbackReviewFailed(
          cause instanceof Error && "statusCode" in cause
            ? cause.message
            : copy.feedbackReviewDeliveryUnknown,
        ),
      })
    } finally {
      feedbackInFlight.current = false
      setImprovingContext(false)
    }
  }

  return (
    <CanvasThemeProvider colorMode={appearance}>
      <CanvasReviewFeedback>
        <main
          ref={shellRef}
          className={`canvas-shell${sharing.state.open ? " canvas-shell--inactive" : ""}`}
          inert={sharing.state.open}
          aria-hidden={sharing.state.open ? true : undefined}
        >
          <BrowserBar
            address={address}
            addressRef={addressRef}
            navigationBlocked={commentComposerOpen}
            canGoBack={navigation.index > 0}
            canGoForward={navigation.index < navigation.entries.length - 1}
            appearance={appearance}
            onAppearanceChange={setAppearance}
            onBack={() => travel(navigation.index - 1)}
            onForward={() => travel(navigation.index + 1)}
            onNavigate={navigate}
            onOpenTab={browserPreview.open}
            onReload={reload}
          />

          <Toolbar
            toolbarRef={toolbarRef}
            improvementControlsRef={setImprovementControls}
            config={config}
            state={publication.presentedState}
            prototypeName={
              hub.status?.state === "connected"
                ? hub.status.prototype?.name || undefined
                : undefined
            }
            publishing={publication.busy}
            publication={publication.publication}
            publishButtonRef={publishButtonRef}
            hubButtonRef={hubButtonRef}
            titleButtonRef={titleButtonRef}
            onBuildDetails={() => setBuildDetailsOpen(true)}
            controlsButtonRef={controlsButtonRef}
            controlsOpen={controlsOpen}
            onControls={() => setControlsOpen(!controlsOpen)}
            onPublish={() => void publication.publish()}
            onShare={handleShare}
            onImproveContext={canReviewFeedback ? () => void handleImproveContext() : undefined}
            improvingContext={improvingContext}
            feedbackMessage={
              feedbackMessage?.target === feedbackTarget ? feedbackMessage : undefined
            }
            shareButtonRef={shareButtonRef}
            hubOpen={hubOpen}
            // Until the first status arrives, don't suggest that a Hub is connected.
            hubDisconnected={
              !hub.status || ["disconnected", "pairing", "unconfigured"].includes(hub.status.state)
            }
            onHub={() => {
              setHubOpen(!hubOpen)
              void hub.refresh("interaction")
            }}
          />

          <CanvasPreviewFrame
            frameKey={frameKey}
            frameRef={frameRef}
            title={copy.prototypeFrameTitle(config.name)}
            source={source}
            appearance={appearance}
            healthError={healthError}
            startPageError={
              hub.status?.prototype?.startPageImportError ||
              hub.status?.localStartPageError ||
              undefined
            }
          />

          <PrototypeCanvasHubPanel
            config={config}
            frameRef={frameRef}
            onRouteChange={reportRoute}
            status={hub.status}
            onStatusChange={hub.refresh}
            onSelectHub={hub.select}
            onConnect={connection.showAndConnect}
            onDisconnected={connection.show}
            connectionButtonRef={connectionButtonRef}
            connecting={connection.connecting}
            publication={publication.publication}
            publicationBusy={publication.busy}
            dirty={state?.stats.workingTree === "changed"}
            onPublish={() => void publication.publish()}
            onRetryPublication={() => void publication.retry()}
            publishPreference={publishPreference}
            open={hubOpen}
            onClose={closeHub}
            active={reviewSurface === "comments"}
            onActivate={activateComments}
            selectionDisabled={improvementInteraction}
            onInteractionChange={setCommentInteraction}
            onComposerOpenChange={setCommentComposerOpen}
          />

          {config.improvementThreadsSample ? (
            <Suspense fallback={<p role="status">{copy.improvementNotesLoading}</p>}>
              <PrototypeCanvasThreadSample />
            </Suspense>
          ) : config.pickAndPolish ? (
            <Suspense
              fallback={
                <p className="visually-hidden" role="status">
                  {copy.improvementNotesLoading}
                </p>
              }
            >
              <ImprovementNotesPrototype
                canvas={{
                  token: config.token,
                  frameRef,
                  toolbarTarget: improvementControls,
                  prototypeUrl: config.prototypeUrl,
                  previewUrl: config.previewUrl,
                  slowIdleNotesPolling: config.slowIdleNotesPolling,
                  hubOrigin: hub.status?.hubOrigin,
                  hubOpen,
                  active: reviewSurface === "improvements",
                  selectionDisabled: commentInteraction,
                  onInteractionChange: setImprovementInteraction,
                  onOpenNotes: () => {
                    setHubOpen(false)
                    setReviewSurface("improvements")
                  },
                  onNavigate: navigate,
                }}
              />
            </Suspense>
          ) : null}

          {controlsOpen && controls.connection && controlsState ? (
            <ControlsPanel
              autoFocus={false}
              state={controlsState}
              connection={controls.connection}
              layout={controlsLayout}
              onLayoutChange={setControlsLayout}
              diagnosisTarget={address}
              onDiagnose={() =>
                request("/api/controls/diagnose", config.token, {
                  method: "POST",
                  body: JSON.stringify({
                    status: controlsState.status,
                    runtimeAvailable: controlsState.runtimeAvailable,
                    reconnectRequired: controlsState.reconnectRequired === true,
                    hasError:
                      Boolean(controlsState.error) ||
                      controlsStatus(controlsState, controlsState.loading, address).controls.some(
                        (control) => control.visible && Boolean(control.error),
                      ),
                    hasStorageError: Boolean(controlsState.storageError),
                    previewUrl: address,
                  }),
                })
              }
            />
          ) : null}
        </main>

        <div role="status" aria-live="polite" className="visually-hidden">
          {error || publication.notice}
        </div>
        <div role="status" aria-live="polite" className="visually-hidden">
          {browserPreview.notice}
        </div>

        <AppDialogs
          hub={hub}
          connection={connection}
          publication={publication}
          sharing={sharing}
          shareIntent={shareIntent}
          controlSettings={shareControlSettings}
          previewPreference={sharePreviewPreference}
          readiness={readiness}
          state={state}
          hubOpen={hubOpen}
          buildDetailsOpen={buildDetailsOpen}
          onCloseBuildDetails={() => setBuildDetailsOpen(false)}
          shareButtonRef={shareButtonRef}
          hubButtonRef={hubButtonRef}
          connectionButtonRef={connectionButtonRef}
          publishButtonRef={publishButtonRef}
          titleButtonRef={titleButtonRef}
        />
      </CanvasReviewFeedback>
    </CanvasThemeProvider>
  )
}
