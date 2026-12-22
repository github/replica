import { createHash, randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { IncomingMessage, Server, ServerResponse } from "node:http"

import { MAX_RELOAD_ADDRESS_LENGTH } from "../agent-commands/index.mjs"
import { projectControlsStatus } from "../controls-status/index.mjs"
import { createBrowserPreview } from "../create-browser-preview/index.mjs"
import {
  MAX_BROWSER_PREVIEW_HEADER_SIZE,
  MAX_BROWSER_PREVIEW_URL_LENGTH,
} from "../create-browser-preview/constants.mjs"
import { currentCanvasContext } from "../create-canvas-context/index.mjs"
import { getPrototypeState } from "../get-prototype-state/index.mjs"
import { createHubConnection } from "../create-hub-connection/index.mjs"
import { InvalidHubOrigin } from "../invalid-hub-origin/index.mjs"
import { openBrowser } from "../open-browser/index.mjs"
import { readCanvasRepository } from "../read-canvas-repository/index.mjs"
import { readErrorCode } from "../read-error-code/index.mjs"
import { readPrototypeStartPage } from "../read-prototype-start-page/index.mjs"
import { refreshPrototypeStatus } from "../refresh-prototype-status/index.mjs"
import { renderCanvasHtml } from "../render-canvas-html/index.mjs"
import { requestPublish } from "../request-publish/index.mjs"
import { requestFeedbackReview } from "../request-feedback-review/index.mjs"
import { requestPrototypeCreation } from "../request-prototype-creation/index.mjs"
import { MAXIMUM_CREATION_REQUEST_BYTES } from "../request-prototype-creation/constants.mjs"
import { preparePublish } from "../prepare-publish/index.mjs"
import { createPublishPreferences } from "../publish-preferences/index.mjs"
import { samePublishTarget } from "../publish-target/index.mjs"
import { requestCommentingFix } from "../request-commenting-fix/index.mjs"
import { requestControlsDiagnosis } from "../request-controls-diagnosis/index.mjs"
import { reviewAction } from "../review-action/index.mjs"
import { createCommentStore } from "../comment-store/index.mjs"
import { createImprovementNotes } from "../improvement-notes/index.mjs"
import { createShareLinks } from "../share-links/index.mjs"
import { evaluatePrototype } from "../evaluate-prototype/index.mjs"
import { startPreviewProxy } from "../start-preview-proxy/index.mjs"
import { captureReviewRevision } from "../capture-review-revision/index.mjs"
import { createLocalReviewComments } from "../create-local-review-comments/index.mjs"
import { createReviewerProfile } from "../create-reviewer-profile/index.mjs"
import { readHubObject } from "../read-hub-object/index.mjs"
import { readHubError } from "../read-hub-error/index.mjs"
import { relayReviewEvents } from "../relay-review-events/index.mjs"
import type { CanvasContext } from "../create-canvas-context/index.mjs"
import type { HubClient, HubStatus } from "../create-hub-client/index.mjs"
import type { HubConnection, HubConnectionOptions } from "../create-hub-connection/index.mjs"
import type { PublishSession } from "../request-publish/index.mjs"
import type { PublishTarget } from "../publish-target/index.mjs"
import type { PublishPreferences } from "../publish-preferences/index.mjs"
import type {
  LocalReviewComments,
  LocalReviewScope,
} from "../create-local-review-comments/index.mjs"
import type { ShareBrowser, ShareLinks } from "../share-links/index.mjs"
import type { PreviewProxy } from "../start-preview-proxy/index.mjs"
import type { AgentCommands } from "../agent-commands/index.mjs"
import type { PrototypeServerStatus } from "../check-prototype-server/index.mjs"
import type { ImprovementNotes } from "../improvement-notes/index.mjs"
import type { MissingPrototypeServer } from "../start-missing-prototype-server/index.mjs"
import { uuidInputPattern } from "../identity-patterns/index.mjs"

export type CanvasServerOptions = {
  publishPreferencesDirectory?: string
  localCommentsDirectory?: string
  improvementNotesDirectory?: string
  hubOptions?: HubConnectionOptions
  openBrowser?: ShareBrowser
  agentCommands?: AgentCommands
  serverConnection?: MissingPrototypeServer
  controlsDiagnosisDirectory?: string
  commentingDirectory?: string
  prototypeStatus?: () => Promise<PrototypeServerStatus>
  instanceId?: string
}
export type CanvasServer = Awaited<ReturnType<typeof startCanvasServer>>
type Asset = { contentType: string; fileUrl: URL }
type Metadata = { name?: unknown; description?: unknown; startPage?: unknown }
type UpdateMetadata = (
  input: Metadata,
  target?: Pick<PublishTarget, "repository" | "branch">,
) => Promise<Record<string, unknown>>
type RegisterForPublish = (context: CanvasContext) => Promise<Record<string, unknown>>
type AuthorizedStatus = Extract<HubStatus, { repositoryAuthorized: true }>
type LocalScope = (hub: HubClient, status: AuthorizedStatus) => Promise<LocalReviewScope>
type ExtendedStatus = HubStatus & {
  localCommentsError?: string
  reviewError?: string
  reviewRevision?: Record<string, unknown>
}
type HubStatusReader = () => Promise<
  ExtendedStatus | { state: "unconfigured"; repository: string | null; message: string }
>

const ASSET_PATHS = new Map<string, Asset>([
  [
    "/avatar-placeholder.svg",
    {
      contentType: "image/svg+xml",
      fileUrl: new URL("../assets/avatar-placeholder.svg", import.meta.url),
    },
  ],
  [
    "/assets/renderer.css",
    {
      contentType: "text/css; charset=utf-8",
      fileUrl: new URL("../assets/renderer.css", import.meta.url),
    },
  ],
  [
    "/assets/renderer-overflow.css",
    {
      contentType: "text/css; charset=utf-8",
      fileUrl: new URL("../assets/renderer-overflow.css", import.meta.url),
    },
  ],
  ...[
    "renderer.js",
    "renderer-vendor.js",
    "renderer-react-dom-vendor.js",
    "renderer-rolldown-runtime.js",
    "renderer-improvement-notes-prototype.js",
    "renderer-prototype-canvas-improvement-notes.js",
    "renderer-improvement-notes-vendor.js",
    "renderer-prototype-canvas-thread-sample.js",
    "renderer-prototype-canvas-improvement-threads.js",
  ].map((name): [string, Asset] => [
    `/assets/${name}`,
    {
      contentType: "text/javascript; charset=utf-8",
      fileUrl: new URL(`../assets/${name}`, import.meta.url),
    },
  ]),
  [
    "/assets/MonaSansVF-opsz-wght.woff2",
    {
      contentType: "font/woff2",
      fileUrl: new URL("../assets/MonaSansVF-opsz-wght.woff2", import.meta.url),
    },
  ],
])

export async function startCanvasServer(
  initialContext: CanvasContext,
  session: PublishSession,
  options: CanvasServerOptions = {},
) {
  let context = initialContext
  let preview: PreviewProxy | undefined
  const publishPreferences = createPublishPreferences(options.publishPreferencesDirectory)
  const comments = createCommentStore(initialContext.sessionWorkspacePath)
  const source = await readFile(new URL("../assets/canvas-bridge.js", import.meta.url), "utf8")
  const hubConnection = createHubConnection(() => context, options.hubOptions)
  const reviewStreams = new Set<() => void>()
  function closeReviewStreams() {
    for (const close of reviewStreams) close()
    reviewStreams.clear()
  }
  const { hubClient, refreshDiscovery, selectHubOrigin, discoveries } = hubConnection
  const improvementNotes = createImprovementNotes(() => context, session, hubClient, {
    directory: options.improvementNotesDirectory,
  })
  const stopWatchingAborts = session.on?.("abort", () => {
    void improvementNotes.interrupt().catch(() => {})
  })
  const localComments = createLocalReviewComments(initialContext, {
    directory: options.localCommentsDirectory,
  })
  const reviewerProfile = createReviewerProfile(initialContext)
  async function localScope(hub: HubClient, status: AuthorizedStatus) {
    const connectionId = await hub.connectionKey(status.repository)
    if (!connectionId || connectionId !== status.reviewConnectionId)
      throw httpError(409, "The Hub connection changed. Refresh before using local comments.")
    const scope = {
      hubOrigin: hub.origin,
      repository: status.repository,
      branch: status.branch,
      viewerLogin: status.state === "connected" ? status.prototype.viewerLogin : status.viewerLogin,
      connectionId,
    }
    if (typeof scope.viewerLogin !== "string" || !scope.viewerLogin)
      throw new Error("Hub did not identify the connected reviewer.")
    if (typeof scope.branch !== "string" || !scope.branch)
      throw new Error("Open a named branch before using local comments.")
    const identifiedScope = { ...scope, viewerLogin: scope.viewerLogin, branch: scope.branch }
    const identity = await readCanvasRepository(context)
    const hubHostname = new URL(hub.origin).hostname
    const local =
      identity.local &&
      identity.repository === scope.repository &&
      (hubHostname === "localhost" ||
        hubHostname === "127.0.0.1" ||
        hubHostname.endsWith(".localhost"))
    const profile = local
      ? {
          author: { login: identifiedScope.viewerLogin, name: null, avatarUrl: null },
          error: null,
        }
      : await reviewerProfile.read(identifiedScope)
    if ((await hub.connectionKey(status.repository)) !== connectionId)
      throw httpError(409, "The Hub connection changed. Refresh before using local comments.")
    return { ...identifiedScope, author: profile.author, profileError: profile.error }
  }
  async function updateMetadata(
    { name, description, startPage }: Metadata,
    expectedTarget?: Pick<PublishTarget, "repository" | "branch">,
  ) {
    const hub = await hubClient()
    if (!hub) throw httpError(409, "Enter a Hub URL before connecting.")
    const { branch, repository } = await hub.checkout()
    if (
      expectedTarget &&
      (branch !== expectedTarget.branch || repository !== expectedTarget.repository)
    ) {
      throw httpError(409, "The checkout changed while preparing to publish. Try again.")
    }
    let start_page = startPage
    if (typeof startPage === "string" && /^https?:\/\//i.test(startPage.trim())) {
      // URL parsing removes dot segments before Hub can validate the original path.
      const rawPath = startPage
        .trim()
        .replace(/^https?:\/\/[^/?#]*/i, "")
        .replace(/[?#].*$/s, "")
      if (
        rawPath
          .replace(/%2e/gi, ".")
          .split("/")
          .some((segment) => segment === "." || segment === "..")
      )
        throw httpError(422, "Start page must not contain dot path segments.")
      let url
      try {
        url = new URL(startPage.trim())
      } catch {
        throw httpError(422, "Start page must be a valid prototype URL or route.")
      }
      if (context.normalizedUrl && url.origin === new URL(context.normalizedUrl).origin) {
        if (
          url.username ||
          url.password ||
          startPage.includes("\\") ||
          Array.from(startPage).some(
            (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
          )
        )
          throw httpError(422, "Start page must not contain credentials or control characters.")
        start_page = `${url.pathname}${url.search}${url.hash}`
      }
    }
    return hub.request("/api/canvas/prototype", {
      method: "PATCH",
      interactive: true,
      body: { branch, name, description, start_page },
    })
  }
  async function registerForPublish(publishContext: CanvasContext) {
    let status
    try {
      status = await hubStatus()
    } catch (error) {
      if (!(error instanceof InvalidHubOrigin)) throw error
      return { state: "unavailable", message: error.message }
    }
    if (status.state === "undiscovered" || status.state === "connected") {
      if (
        status.repository !== publishContext.target.repository ||
        status.branch !== publishContext.target.branch
      ) {
        throw httpError(409, "The checkout changed while preparing to publish. Try again.")
      }
    }
    if (status.state === "undiscovered") return { ...status, buildNumber: 0 }
    if (status.state !== "connected") return status
    if (status.prototype.registered) {
      return {
        state: "registered",
        alreadyRegistered: true,
        buildNumber: readHubObject(status.prototype.build)?.number ?? 0,
      }
    }
    if (!status.prototype.canRegister) {
      throw httpError(403, "This branch is not eligible for registration in Hub.")
    }

    const branchName = status.branch.split("/").at(-1)?.replaceAll(/[-_]+/g, " ").trim()
    const canvasName =
      context.target.branch === publishContext.target.branch &&
      publishContext.normalizedUrl &&
      publishContext.name !== new URL(publishContext.normalizedUrl).hostname
        ? publishContext.name
        : null
    const name = status.prototype.name || canvasName || branchName || status.branch
    await updateMetadata(
      {
        name,
        description: status.prototype.description ?? undefined,
      },
      { branch: status.branch, repository: status.repository },
    )
    return {
      state: "registered",
      buildNumber: readHubObject(status.prototype.build)?.number ?? 0,
    }
  }
  async function hubStatus() {
    const hub = await hubClient()
    const { repository } = await readCanvasRepository(context)
    const discovery = discoveries.get(repository)
    let status:
      ExtendedStatus | { state: "unconfigured"; repository: string | null; message: string } = hub
      ? await hub.status({ register: Boolean(context.normalizedUrl) })
      : {
          state: "unconfigured",
          repository,
          message: "Enter a Hub URL to connect.",
        }
    if (
      hub &&
      context.normalizedUrl &&
      (status.state === "connected" || status.state === "undiscovered") &&
      status.branch &&
      status.registrationReason !== "branch_not_reviewable"
    ) {
      try {
        const connectionId = await hub.connectionKey(status.repository)
        if (!connectionId) throw httpError(401, "Connect to Hub before commenting.")
        const snapshot = await captureReviewRevision(context)
        if (snapshot.commitSha !== status.commitSha)
          throw httpError(
            409,
            "The checkout changed while preparing local comments. Refresh again.",
          )
        const scope = await localScope(hub, status)
        if (scope.connectionId !== connectionId)
          throw httpError(409, "The Hub connection changed while preparing local comments.")
        if (scope.profileError) status = { ...status, localCommentsError: scope.profileError }
        const prototype = status.state === "connected" ? status.prototype : undefined
        const build = readHubObject(prototype?.build)
        if (prototype?.build) {
          try {
            if (
              !build ||
              typeof prototype.repositoryId !== "number" ||
              typeof prototype.id !== "number" ||
              typeof build.number !== "number" ||
              typeof build.commitSha !== "string" ||
              typeof build.publishedAt !== "string"
            )
              throw new Error("Hub returned an invalid Build for local comments.")
            await localComments.sync(
              scope,
              {
                ...build,
                number: build.number,
                commitSha: build.commitSha,
                publishedAt: build.publishedAt,
                repositoryId: prototype.repositoryId,
                prototypeId: prototype.id,
              },
              hub,
            )
          } catch (error) {
            status = {
              ...status,
              localCommentsError: `Local comments not synced: ${readHubError(error).message}`,
            }
          }
        }
        const published = snapshot.clean && build?.commitSha === snapshot.commitSha
        status = {
          ...status,
          reviewRevision: {
            ...snapshot,
            id: published
              ? null
              : Number.parseInt(
                  createHash("sha256").update(snapshot.treeSha).digest("hex").slice(0, 12),
                  16,
                ) + 1,
            prototypeId: prototype?.id ?? null,
            repository: status.repository,
            branch: status.branch,
            buildNumber: published ? build?.number : null,
            hubOrigin: hub.origin,
            connectionId,
          },
        }
      } catch (error) {
        status = {
          ...status,
          reviewError: `Local comments unavailable: ${readHubError(error).message}`,
        }
      }
    }
    const ownsStartPage =
      status.state === "connected" &&
      (status.prototype?.startPageSet ?? status.prototype?.startPage !== undefined)
    return {
      ...status,
      ...(ownsStartPage ? {} : await readPrototypeStartPage(context.repositoryPath)),
      hubOrigin: hub?.origin,
      discovery: {
        ...discovery,
        mismatch: Boolean(hub && discovery?.state === "valid" && discovery.origin !== hub.origin),
      },
    }
  }
  const shareLinks = createShareLinks(hubClient, options.openBrowser || openBrowser)
  const token = randomBytes(24).toString("base64url")
  const documentToken = randomBytes(32).toString("base64url")
  const browserPreview = createBrowserPreview(() => {
    const { normalizedUrl, explicitName } = context
    if (preview && normalizedUrl) return { normalizedUrl, explicitName, previewUrl: preview.url }
  })
  const server = createServer(
    { maxHeaderSize: MAX_BROWSER_PREVIEW_HEADER_SIZE },
    (request, response) => void serve(request, response),
  )
  async function serve(request: IncomingMessage, response: ServerResponse) {
    try {
      if (request.headers.host !== `127.0.0.1:${request.socket.localPort}`) {
        throw httpError(403, "Invalid canvas host.")
      }
      const hubSelectionRevision = hubConnection.selectionRevision
      await routeRequest(
        request,
        response,
        { ...context, previewUrl: preview?.url },
        session,
        token,
        documentToken,
        browserPreview,
        hubClient,
        updateMetadata,
        registerForPublish,
        selectHubOrigin,
        options,
        hubStatus,
        refreshDiscovery,
        options.openBrowser || openBrowser,
        options.agentCommands,
        shareLinks,
        publishPreferences,
        improvementNotes,
        localComments,
        localScope,
        reviewStreams,
        (expectedContext) => {
          if (
            context.stateFile !== expectedContext.stateFile ||
            context.normalizedUrl !== expectedContext.normalizedUrl ||
            hubConnection.selectionRevision !== hubSelectionRevision
          )
            throw httpError(
              409,
              "Hub or canvas changed. Refresh before requesting a feedback review.",
            )
        },
      )
    } catch (caught) {
      if (response.headersSent) {
        response.end()
        return
      }
      const error = readHubError(caught)
      sendJson(
        response,
        typeof error.statusCode === "number"
          ? error.statusCode
          : error.code === "stale_comment_target"
            ? 409
            : 500,
        {
          error: error instanceof Error ? error.message : String(error),
          ...(request.url?.startsWith("/api/hub/share-links")
            ? {
                code: error.code,
                deliveryPhase: error.deliveryPhase,
                authorization: readHubObject(error)?.authorization,
              }
            : {}),
        },
      )
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })

  const address = server.address()
  if (!address || typeof address === "string") {
    await closeServer(server)
    throw new Error("Replica prototype server did not receive a loopback port.")
  }

  const url = `http://127.0.0.1:${address.port}/?document=${documentToken}`
  function connectPreview(prototypeUrl: string) {
    return startPreviewProxy({
      prototypeUrl,
      parentOrigin: new URL(url).origin,
      source,
    })
  }
  let previewUpdate = Promise.resolve(true)
  try {
    if (context.normalizedUrl) preview = await connectPreview(context.normalizedUrl)
  } catch (error) {
    await closeServer(server)
    throw error
  }
  return {
    url,
    setContext(
      nextContext: CanvasContext,
      transition?: { save?: () => Promise<void>; commit: () => boolean },
    ) {
      // Each caller receives its own failure; a failed transition must not block later retries.
      previewUpdate = previewUpdate
        .catch(() => {})
        .then(async () => {
          const upstream = nextContext.normalizedUrl ? new URL(nextContext.normalizedUrl) : null
          if (upstream && (upstream.username || upstream.password))
            throw new Error("Replica preview requires an unauthenticated loopback prototype URL.")
          const previous = preview
          const origin = context.normalizedUrl ? new URL(context.normalizedUrl).origin : undefined
          const nextPreview =
            upstream?.origin === origin
              ? previous
              : upstream
                ? await connectPreview(upstream.href)
                : undefined
          let committed = false
          try {
            // Validate the replacement proxy before changing the saved connection.
            await transition?.save?.()
            committed = transition?.commit() ?? true
          } finally {
            if (!committed && nextPreview !== previous) await nextPreview?.close()
          }
          if (!committed) return false
          closeReviewStreams()
          options.agentCommands?.close()
          context = nextContext
          preview = nextPreview
          hubConnection.invalidate()
          if (previous !== nextPreview) {
            browserPreview.revoke()
            await previous?.close()
          }
          return true
        })
      return previewUpdate
    },
    getHubStatus: hubStatus,
    evaluatePrototype: async (input: { currentRoute: string | null; screenshots: unknown }) => {
      const hub = await hubClient()
      if (!hub)
        throw Object.assign(new Error("Connect this repository to Hub first."), {
          statusCode: 401,
        })
      return evaluatePrototype(hub, input)
    },
    reviewAction: async (action: string, input: unknown) =>
      reviewAction(await hubClient(), action, input, comments),
    updateMetadata,
    improvementNotes,
    close: async () => {
      closeReviewStreams()
      stopWatchingAborts?.()
      browserPreview.close()
      options.agentCommands?.close()
      try {
        await previewUpdate.catch(() => {})
      } finally {
        try {
          await preview?.close()
        } finally {
          await closeServer(server)
        }
      }
    },
  }
}

async function routeRequest(
  request: IncomingMessage,
  response: ServerResponse,
  context: CanvasContext & { previewUrl?: string },
  session: PublishSession,
  token: string,
  documentToken: string,
  browserPreview: ReturnType<typeof createBrowserPreview>,
  hubClient: HubConnection["hubClient"],
  updateMetadata: UpdateMetadata,
  registerForPublish: RegisterForPublish,
  selectHubOrigin: HubConnection["selectHubOrigin"],
  options: CanvasServerOptions,
  hubStatus: HubStatusReader,
  refreshDiscovery: HubConnection["refreshDiscovery"],
  launchBrowser: ShareBrowser,
  agentCommands: AgentCommands | undefined,
  shareLinks: ShareLinks,
  publishPreferences: PublishPreferences,
  improvementNotes: ImprovementNotes,
  localComments: LocalReviewComments,
  localScope: LocalScope,
  reviewStreams: Set<() => void>,
  verifyFeedbackContext: (context: CanvasContext) => undefined,
) {
  const requestUrl = new URL(request.url || "/", "http://127.0.0.1")

  if (request.method === "GET" && requestUrl.pathname === "/browser") {
    const page = browserPreview.read(requestUrl.searchParams)
    // Keep the large destination out of both the OS command line and HTTP Location headers.
    const html =
      page.kind === "handoff"
        ? `<!doctype html><title>Opening Replica preview</title><script>window.location.replace(${JSON.stringify(page.destination)});</script>`
        : renderCanvasHtml({ surface: "browser", ...page.config })
    sendHtml(response, html, page.frameOrigin)
    return
  }
  if (request.method === "GET" && requestUrl.pathname === "/") {
    if (
      requestUrl.searchParams.getAll("document").length !== 1 ||
      requestUrl.searchParams.get("document") !== documentToken
    ) {
      throw httpError(403, "Invalid canvas document token.")
    }
    sendHtml(
      response,
      renderCanvasHtml({ ...context, monitorPrototype: Boolean(options.prototypeStatus) }, token),
    )
    return
  }
  if (request.method === "GET" && ASSET_PATHS.has(requestUrl.pathname)) {
    const asset = ASSET_PATHS.get(requestUrl.pathname)
    if (asset) await sendAsset(response, asset)
    return
  }
  requireToken(request, token)
  if (requestUrl.pathname === "/api/prototypes/new") {
    const hub = await hubClient()
    if (request.method === "GET") {
      if (!hub) throw httpError(409, "Connect to Hub to load creation templates.")
      sendJson(response, 200, await hub.request("/api/canvas/templates"))
      return
    }
    if (request.method === "POST") {
      sendJson(
        response,
        200,
        await requestPrototypeCreation(
          await currentCanvasContext(context),
          session,
          hub,
          await readJson(request, MAXIMUM_CREATION_REQUEST_BYTES),
        ),
      )
      return
    }
  }
  if (request.method === "GET" && requestUrl.pathname === "/api/state" && context.normalizedUrl) {
    sendJson(response, 200, await getPrototypeState(await currentCanvasContext(context)))
    return
  }

  if (
    request.method === "GET" &&
    requestUrl.pathname === "/api/prototype/status" &&
    options.prototypeStatus
  ) {
    sendJson(response, 200, await options.prototypeStatus())
    return
  }
  const serverConnection = options.serverConnection
  if (serverConnection && request.method === "GET") {
    if (requestUrl.pathname === "/api/server/status") {
      sendJson(response, 200, serverConnection.status())
      return
    }
    if (requestUrl.pathname === "/api/servers") {
      sendJson(response, 200, await serverConnection.request("/servers"))
      return
    }
  }
  if (
    serverConnection &&
    request.method === "POST" &&
    ["/api/server/start", "/api/server/connect"].includes(requestUrl.pathname)
  ) {
    if (context.normalizedUrl) throw httpError(409, "This canvas already has a connected server.")
    const body = await readJson(request)
    if (requestUrl.pathname === "/api/server/start") {
      if (typeof body.script !== "string") throw httpError(422, "Choose a dev server script.")
      await serverConnection.request(`/start?script=${encodeURIComponent(body.script)}`, "POST")
    } else {
      if (typeof body.url !== "string") throw httpError(422, "Choose a running server.")
      await serverConnection.request(`/connect?url=${encodeURIComponent(body.url)}`, "POST")
    }
    sendJson(response, 200, { connected: true })
    return
  }
  const connectionRoute =
    /^\/api\/hub\/(?:open|activity|discovery|origin|status|pair(?:\/cancel)?|connect|poll|disconnect)$/.test(
      requestUrl.pathname,
    )
  if (!context.normalizedUrl && !connectionRoute)
    throw httpError(409, "Connect to a prototype server first.")

  if (requestUrl.pathname === "/api/improvement-notes/capture" && request.method === "POST") {
    sendJson(response, 200, await improvementNotes.capture())
    return
  }
  if (requestUrl.pathname === "/api/improvement-notes" && request.method === "GET") {
    sendJson(response, 200, await improvementNotes.load())
    return
  }
  if (requestUrl.pathname === "/api/improvement-notes" && request.method === "POST") {
    sendJson(response, 200, await improvementNotes.save(await readJson(request, 1_550_000)))
    return
  }
  if (
    request.method === "POST" &&
    ["/api/improvement-notes/sync", "/api/improvement-notes/fix"].includes(requestUrl.pathname)
  ) {
    const action = requestUrl.pathname.endsWith("/fix") ? "fix" : "sync"
    sendJson(response, 200, await improvementNotes[action](await readJson(request)))
    return
  }
  const sharingRoute =
    /^\/api\/hub\/share-links\/(context|list|create|delete|open|controls-preference|preview-preference|authorize)$/.exec(
      requestUrl.pathname,
    )
  if (sharingRoute?.[1]) {
    if (request.method !== "POST") throw httpError(405, "Sharing action not supported.")
    sendJson(
      response,
      sharingRoute[1] === "create" ? 201 : 200,
      await shareLinks(sharingRoute[1], await readJson(request)),
    )
    return
  }
  if (requestUrl.pathname === "/api/controls/diagnose" && request.method === "POST") {
    sendJson(
      response,
      200,
      await requestControlsDiagnosis(
        await currentCanvasContext(context),
        session,
        await readJson(request, 16_384),
        { directory: options.controlsDiagnosisDirectory },
      ),
    )
    return
  }
  if (agentCommands && request.method === "GET" && requestUrl.pathname === "/api/agent/next") {
    const rendererUrl = request.headers["x-replica-prototype-url"]
    sendJson(response, 200, {
      prototypeUrl: context.normalizedUrl,
      command:
        rendererUrl && rendererUrl !== context.normalizedUrl
          ? null
          : agentCommands.next(request.headers["x-replica-renderer-id"]),
    })
    return
  }
  if (agentCommands && request.method === "POST" && requestUrl.pathname === "/api/agent/progress") {
    const progress = await readJson(request, 1024)
    agentCommands.progress(progress, request.headers["x-replica-renderer-id"])
    sendJson(response, 200, { received: true })
    return
  }
  if (agentCommands && request.method === "POST" && requestUrl.pathname === "/api/agent/result") {
    const result = await readJson(request, 1_048_576)
    if (!validAgentResult(result)) throw httpError(422, "Invalid agent result payload.")
    agentCommands.complete(result, request.headers["x-replica-renderer-id"])
    sendJson(response, 200, { received: true })
    return
  }
  if (request.method === "POST" && requestUrl.pathname === "/api/prototype/open") {
    const input = await readJson(request, MAX_BROWSER_PREVIEW_URL_LENGTH + 2048)
    const handoff = browserPreview.prepare(input)
    try {
      const link = new URL(handoff.path, `http://${request.headers.host}`)
      const opened = await launchBrowser(link.href)
      if (!opened.ok) throw new Error(opened.error)
    } catch (cause) {
      handoff.cancel()
      throw Object.assign(httpError(502, "Could not open the browser."), { cause })
    }
    sendJson(response, 200, { opened: true })
    return
  }
  if (request.method === "POST" && requestUrl.pathname === "/api/commenting/fix") {
    sendJson(
      response,
      200,
      await requestCommentingFix(await currentCanvasContext(context), session, {
        directory: options.commentingDirectory,
      }),
    )
    return
  }
  if (
    request.method === "POST" &&
    ["/api/hub/open", "/api/hub/activity", "/api/hub/discovery"].includes(requestUrl.pathname)
  ) {
    await refreshDiscovery(requestUrl.pathname === "/api/hub/discovery")
    const hub = await hubClient()
    if (hub && requestUrl.pathname === "/api/hub/activity") {
      try {
        await hub.activity()
      } catch (error) {
        const status = await hubStatus()
        sendJson(response, 200, {
          ...status,
          message: `Connection activity could not be verified: ${readHubError(error).message}`,
        })
        return
      }
    }
    sendJson(response, 200, await hubStatus())
    return
  }
  if (request.method === "POST" && requestUrl.pathname === "/api/hub/origin") {
    const { origin } = await readJson(request)
    if (typeof origin !== "string") throw httpError(422, "Enter a valid Hub URL.")
    sendJson(response, 200, await selectHubOrigin(origin))
    return
  }
  if (request.method === "GET" && requestUrl.pathname === "/api/hub/status") {
    sendJson(response, 200, await hubStatus())
    return
  }
  const hub = requestUrl.pathname.startsWith("/api/hub/") ? await hubClient() : null
  if (requestUrl.pathname.startsWith("/api/hub/") && !hub) {
    throw httpError(409, "Enter a Hub URL before connecting.")
  }
  if (hub) {
    if (request.method === "POST" && requestUrl.pathname === "/api/hub/feedback-review") {
      sendJson(
        response,
        202,
        await requestFeedbackReview(context, session, hub, await readJson(request), {
          verifyCurrent: () => verifyFeedbackContext(context),
        }),
      )
      return
    }
    if (
      request.method === "POST" &&
      ["/api/hub/pair", "/api/hub/connect"].includes(requestUrl.pathname)
    ) {
      const pairing = await hub.pair()
      let browserError
      if (requestUrl.pathname === "/api/hub/connect") {
        try {
          const result = await launchBrowser(pairing.verificationUrl)
          if (!result.ok) browserError = result.error
        } catch (error) {
          browserError = error instanceof Error ? error.message : String(error)
        }
      }
      sendJson(response, 201, {
        ...pairing,
        ...(browserError ? { browserError } : {}),
      })
      return
    }
    if (request.method === "POST" && requestUrl.pathname === "/api/hub/pair/cancel") {
      const { userCode } = await readJson(request, 1024, { allowEmpty: true })
      if (userCode !== undefined && typeof userCode !== "string")
        throw httpError(422, "Invalid Hub approval.")
      await hub.cancelPairing(userCode)
      sendJson(response, 200, await hubStatus())
      return
    }
    if (request.method === "POST" && requestUrl.pathname === "/api/hub/poll") {
      sendJson(response, 200, await hub.poll())
      return
    }
    if (request.method === "POST" && requestUrl.pathname === "/api/hub/disconnect") {
      for (const close of reviewStreams) close()
      await hub.disconnect()
      sendJson(response, 200, { state: "disconnected" })
      return
    }
    if (request.method === "PATCH" && requestUrl.pathname === "/api/hub/metadata") {
      sendJson(response, 200, await updateMetadata(await readJson(request)))
      return
    }
    if (requestUrl.pathname === "/api/hub/events" && request.method === "GET") {
      const status = await hub.status()
      if (status.state === "denied" || status.state === "disconnected")
        throw httpError(403, "Connect to Hub before loading live comments.")
      if (status.state !== "connected")
        throw httpError(409, "Live comments require a discovered Hub prototype.")
      if (
        requestUrl.searchParams.get("prototypeId") !== String(status.prototype.id) ||
        requestUrl.searchParams.get("connectionId") !== status.reviewConnectionId ||
        requestUrl.searchParams.get("branch") !== status.branch ||
        requestUrl.searchParams.get("hubOrigin") !== hub.origin ||
        requestUrl.searchParams.get("repository") !== status.repository
      )
        throw httpError(409, "The Hub review target changed. Refresh before loading comments.")
      for (const close of reviewStreams) close()
      reviewStreams.clear()
      const close = relayReviewEvents({
        request,
        response,
        hub,
        status,
        isCurrent: async () => {
          const currentHub = await hubClient()
          if (!currentHub || currentHub.origin !== hub.origin) return false
          const target = await currentHub.checkout()
          return (
            target.repository === status.repository &&
            target.branch === status.branch &&
            (await currentHub.connectionKey(status.repository)) === status.reviewConnectionId
          )
        },
      })
      reviewStreams.add(close)
      response.once("close", () => reviewStreams.delete(close))
      return
    }
    if (requestUrl.pathname === "/api/hub/comments" && request.method === "GET") {
      const status = await hub.status()
      if (status.state === "unavailable")
        throw httpError(503, "Hub is unavailable. Try loading comments again.")
      if (status.state !== "connected" && status.state !== "undiscovered")
        throw httpError(403, "Connect to Hub before commenting.")
      const scope = await localScope(hub, status)
      const cursor = requestUrl.searchParams.get("cursor")
      const page =
        status.state === "connected" && requestUrl.searchParams.get("local_only") !== "true"
          ? await hub.request(
              `${await reviewPath(hub)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
            )
          : { comments: [], hasMore: false, nextCursor: null }
      if (!Array.isArray(page.comments)) throw httpError(502, "Hub returned invalid comments.")
      const remoteComments: unknown[] = page.comments
      const revision = requestUrl.searchParams.get("local_revision_id")
      const drafts = cursor
        ? []
        : (await localComments.list(scope)).filter(
            (comment) => !revision || comment.draftRevisionId === Number(revision),
          )
      sendJson(response, 200, {
        ...page,
        comments: [...remoteComments, ...drafts],
      })
      return
    }
    if (requestUrl.pathname === "/api/hub/mention-candidates" && request.method === "GET") {
      const base = await reviewPath(hub)
      const expected = `/api/canvas/repositories/${requestUrl.searchParams.get("repositoryId")}/prototypes/${requestUrl.searchParams.get("prototypeId")}/review_comments`
      if (base !== expected)
        throw httpError(409, "The Hub prototype changed. Refresh before mentioning someone.")
      sendJson(
        response,
        200,
        await hub.request(base.replace(/\/review_comments$/, "/mention_candidates")),
      )
      return
    }
    if (requestUrl.pathname === "/api/hub/comments" && request.method === "POST") {
      const body = await readJson(request, 32_768)
      const expected = readHubObject(body.review_revision)
      const status = await hub.status()
      if (status.state === "unavailable")
        throw httpError(503, "Hub is unavailable. Try saving the comment again.")
      if (status.state === "denied" || status.state === "disconnected")
        throw httpError(403, "Connect to Hub before commenting.")
      if (
        !expected ||
        expected.hubOrigin !== hub.origin ||
        typeof expected.connectionId !== "string" ||
        !expected.connectionId ||
        (status.state !== "connected" && status.state !== "undiscovered") ||
        (status.state === "connected" ? status.prototype.id : null) !== expected.prototypeId ||
        status.repository !== expected.repository ||
        status.branch !== expected.branch ||
        expected.connectionId !== (await hub.connectionKey(status.repository))
      )
        throw httpError(
          409,
          "The Hub review target changed. Select a target again before commenting.",
        )
      const commentInput = readHubObject(body.review_comment)
      const attributes: {
        body: unknown
        anchor: unknown
        build_number?: number
      } = {
        body: commentInput?.body,
        anchor: commentInput?.anchor,
      }
      if (expected.id === null) {
        if (
          typeof expected.buildNumber !== "number" ||
          !Number.isSafeInteger(expected.buildNumber) ||
          expected.buildNumber < 1
        )
          throw httpError(400, "Select a valid published Build before commenting.")
        attributes.build_number = expected.buildNumber
      } else {
        if (
          typeof expected.id !== "number" ||
          !Number.isSafeInteger(expected.id) ||
          expected.id < 1
        )
          throw httpError(400, "Select a valid local revision before commenting.")
        const scope = await localScope(hub, status)
        if (scope.connectionId !== expected.connectionId)
          throw httpError(409, "The Hub connection changed. Select a target again.")
        if (
          typeof expected.treeSha !== "string" ||
          (expected.prototypeId !== null && typeof expected.prototypeId !== "number")
        )
          throw httpError(400, "Select a valid local revision before commenting.")
        const comment = await localComments.create(
          scope,
          {
            ...expected,
            id: expected.id,
            treeSha: expected.treeSha,
            prototypeId: expected.prototypeId,
          },
          attributes,
        )
        sendJson(response, 201, { comments: [comment] })
        return
      }
      if (status.state !== "connected")
        throw httpError(409, "Connect to a discovered Hub prototype.")
      const base = prototypeReviewPath(status.prototype)
      sendJson(
        response,
        201,
        await hub.request(base, {
          method: "POST",
          interactive: true,
          expectedTarget: status,
          connectionScope: { identity: expected.connectionId },
          body: { review_comment: attributes },
        }),
      )
      return
    }
    const commentRoute =
      /^\/api\/hub\/comments\/(\d+)(?:\/(replies|resolution|read|reactions|restore)(?:\/(%2B1|\+1|-1|laugh|hooray|confused|heart|rocket|eyes))?)?$/i.exec(
        requestUrl.pathname,
      )
    if (commentRoute) {
      const [, id, operation, content] = commentRoute
      const method = request.method || ""
      const valid = !operation
        ? ["PATCH", "DELETE"].includes(method)
        : operation === "replies" || operation === "restore"
          ? method === "POST" && !content
          : operation === "resolution" || operation === "read"
            ? ["POST", "DELETE"].includes(method) && !content
            : (method === "POST" && !content) || (method === "DELETE" && !!content)
      if (!valid) throw httpError(405, "Review action not supported.")
      const body =
        (!operation && method === "PATCH") ||
        operation === "replies" ||
        (operation === "read" && method === "POST") ||
        operation === "reactions"
          ? await readJson(request)
          : undefined
      const status = await hub.status()
      if (status.state === "unavailable")
        throw httpError(503, "Hub is unavailable. Try updating the comment again.")
      if (status.state !== "connected" && status.state !== "undiscovered")
        throw httpError(403, "Connect to Hub before commenting.")
      const scope = await localScope(hub, status)
      if ((await localComments.list(scope)).some((comment) => comment.id === Number(id))) {
        if (operation === "read" && method === "POST") {
          sendJson(response, 200, {})
          return
        }
        if (operation) throw httpError(409, "Publish this comment before starting a conversation.")
        const comment =
          method === "PATCH"
            ? await localComments.update(scope, id, readHubObject(body?.review_comment)?.body)
            : await localComments.remove(scope, id)
        sendJson(response, 200, { comments: [comment] })
        return
      }
      let suffix = operation ? `/${operation}${content ? `/${content}` : ""}` : ""
      let hubBody = body
      if (operation === "reactions" && method === "DELETE") {
        const activityVersion = readHubObject(body?.review_comment_reaction)?.activity_version
        if (
          typeof activityVersion !== "number" ||
          !Number.isSafeInteger(activityVersion) ||
          activityVersion < 1
        )
          throw httpError(400, "Reaction removal needs the thread's activity version.")
        suffix += `?activity_version=${activityVersion}`
        hubBody = undefined
      }
      sendJson(
        response,
        200,
        await hub.request(`${await reviewPath(hub)}/${id}${suffix}`, {
          method,
          body: hubBody,
          interactive: operation !== "read" || method === "DELETE",
        }),
      )
      return
    }
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/refresh") {
    sendJson(response, 200, await refreshPrototypeStatus(await currentCanvasContext(context)))
    return
  }
  if (request.method === "POST" && requestUrl.pathname === "/api/publish") {
    const input = await readJson(request, 16_384, { allowEmpty: true })
    const publishContext = await currentCanvasContext(context)
    const preparation = await preparePublish(publishContext, publishPreferences)
    if (input.target && !samePublishTarget(readPublishTarget(input.target), preparation.target))
      throw httpError(409, "The checkout changed while preparing to publish. Try again.")
    if (
      input.workingTree !== undefined &&
      (typeof input.workingTree !== "string" ||
        !["clean", "changed", "unavailable"].includes(input.workingTree))
    )
      throw httpError(422, "Invalid working tree state.")
    if (preparation.workingTree === "unavailable" && input.mode !== "committed-only")
      throw httpError(
        409,
        `Could not check local changes. Retry the check or choose Publish without committing. ${"workingTreeError" in preparation ? preparation.workingTreeError : undefined}`,
      )
    if (input.workingTree === "clean" && preparation.workingTree === "changed")
      throw httpError(409, "Uncommitted changes appeared while preparing to publish. Try again.")
    const mode =
      input.mode ??
      (preparation.workingTree === "changed" && preparation.remember
        ? "commit-changes"
        : preparation.workingTree === "clean"
          ? "committed-only"
          : null)
    if (!mode)
      throw httpError(409, "Uncommitted changes exist. Choose how to publish before continuing.")
    if (mode !== "commit-changes" && mode !== "committed-only")
      throw httpError(422, "Choose a supported publishing mode.")
    if (input.remember !== undefined && typeof input.remember !== "boolean")
      throw httpError(422, "Invalid publishing preference.")
    if (input.remember === true && mode !== "commit-changes")
      throw httpError(422, "Only Commit changes & publish can be remembered.")
    const remember = input.remember
    sendJson(
      response,
      202,
      await requestPublish(publishContext, session, {
        prepareRegistration: () => registerForPublish(publishContext),
        instanceId: options.instanceId,
        mode,
        expectedTarget: preparation.target,
        savePreference:
          remember !== undefined
            ? (target) => publishPreferences.write(target, remember)
            : undefined,
      }),
    )
    return
  }
  if (request.method === "POST" && requestUrl.pathname === "/api/publish/prepare") {
    sendJson(
      response,
      200,
      await preparePublish(await currentCanvasContext(context), publishPreferences),
    )
    return
  }
  if (request.method === "POST" && requestUrl.pathname === "/api/publish/preference") {
    const input = await readJson(request)
    const preparation = await preparePublish(
      await currentCanvasContext(context),
      publishPreferences,
    )
    if (!input.target || !samePublishTarget(readPublishTarget(input.target), preparation.target))
      throw httpError(409, "The checkout changed. Refresh Settings and try again.")
    if (typeof input.remember !== "boolean") throw new Error("Invalid publishing preference.")
    await publishPreferences.write(preparation.target, input.remember)
    sendJson(response, 200, { remember: input.remember })
    return
  }

  if (requestUrl.pathname === "/api/hub/events")
    throw httpError(409, "Connect to Hub before loading live comments.")
  sendJson(response, 404, { error: "Not found." })
}

function readPublishTarget(input: unknown): Partial<PublishTarget> | null {
  const value = readHubObject(input)
  if (!value) return null
  if (
    (value.repository !== undefined &&
      value.repository !== null &&
      typeof value.repository !== "string") ||
    (value.branch !== undefined && typeof value.branch !== "string") ||
    (value.commitSha !== undefined && typeof value.commitSha !== "string") ||
    (value.originFingerprint !== undefined &&
      value.originFingerprint !== null &&
      typeof value.originFingerprint !== "string") ||
    (value.pushFingerprint !== undefined &&
      value.pushFingerprint !== null &&
      typeof value.pushFingerprint !== "string")
  )
    throw httpError(422, "Invalid publication target.")
  return {
    repository: value.repository,
    branch: value.branch,
    commitSha: value.commitSha,
    originFingerprint: value.originFingerprint,
    pushFingerprint: value.pushFingerprint,
  }
}

function requireToken(request: IncomingMessage, token: string) {
  if (request.headers["x-replica-canvas-token"] !== token) {
    throw httpError(403, "Invalid canvas request token.")
  }
}

function sendHtml(response: ServerResponse, html: string, browserFrameOrigin?: string) {
  response.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": [
      "default-src 'none'",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self' 'unsafe-inline'",
      browserFrameOrigin ? "connect-src 'none'" : "connect-src 'self'",
      browserFrameOrigin
        ? "img-src 'self' data:"
        : "img-src 'self' data: https://avatars.githubusercontent.com",
      browserFrameOrigin ? `frame-src ${browserFrameOrigin}` : "frame-src http: https:",
      ...(browserFrameOrigin ? ["frame-ancestors 'none'"] : []),
      "font-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; "),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  })
  response.end(html)
}

async function sendAsset(response: ServerResponse, asset: Asset) {
  let body: Buffer
  try {
    body = await readFile(asset.fileUrl)
  } catch (error) {
    // File system errors include the local asset path, so report only the outcome.
    if (readErrorCode(error) === "ENOENT") throw httpError(404, "Canvas asset not found.")
    throw httpError(500, "Canvas asset could not be read.")
  }
  response.writeHead(200, {
    "Cache-Control": "no-cache",
    "Content-Type": asset.contentType,
    "X-Content-Type-Options": "nosniff",
  })
  response.end(body)
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown) {
  if (response.headersSent) {
    return
  }

  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  })
  response.end(`${JSON.stringify(body)}\n`)
}

function httpError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode })
}

function hasKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

function boundedString(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit
}

function validRoute(route: unknown) {
  return (
    hasKeys(route, ["pathname", "search", "hash"]) &&
    boundedString(route.pathname, 2048) &&
    boundedString(route.search, 2048) &&
    boundedString(route.hash, 1024)
  )
}

function validAgentResult(result: Record<string, unknown>) {
  if (!boundedString(result.id, 36) || !uuidInputPattern.test(result.id)) return false
  if (result.ok === false)
    return (
      hasKeys(result, ["id", "ok", "error"]) &&
      boundedString(result.error, 2048) &&
      result.error.length > 0
    )
  if (result.ok !== true || !hasKeys(result, ["id", "ok", "value"])) return false
  const value = result.value
  if (
    hasKeys(value, ["status", "url", "error", "controls"]) ||
    hasKeys(value, ["status", "url", "error", "controls", "runtime"])
  ) {
    try {
      projectControlsStatus(value)
      return true
    } catch {
      return false
    }
  }
  if (hasKeys(value, ["clicked", "route"])) return value.clicked === true && validRoute(value.route)
  if (hasKeys(value, ["reloaded", "address"]))
    return value.reloaded === true && boundedString(value.address, MAX_RELOAD_ADDRESS_LENGTH)
  return (
    hasKeys(value, [
      "address",
      "addressDraft",
      "appearance",
      "canGoBack",
      "canGoForward",
      "historyIndex",
      "historyLength",
      "route",
    ]) &&
    boundedString(value.address, 2048) &&
    boundedString(value.addressDraft, 2048) &&
    (value.appearance === "light" || value.appearance === "dark") &&
    typeof value.canGoBack === "boolean" &&
    typeof value.canGoForward === "boolean" &&
    Number.isSafeInteger(value.historyIndex) &&
    Number.isSafeInteger(value.historyLength) &&
    (value.route === null || validRoute(value.route))
  )
}

async function reviewPath(hub: HubClient) {
  const status = await hub.status()
  if (status.state !== "connected") throw httpError(409, "Connect to a discovered Hub prototype.")
  return prototypeReviewPath(status.prototype)
}

function prototypeReviewPath(prototype: Record<string, unknown>) {
  if (
    typeof prototype.repositoryId !== "number" ||
    !Number.isSafeInteger(prototype.repositoryId) ||
    prototype.repositoryId < 1 ||
    typeof prototype.id !== "number" ||
    !Number.isSafeInteger(prototype.id) ||
    prototype.id < 1
  )
    throw httpError(502, "Hub returned an invalid prototype identity.")
  return `/api/canvas/repositories/${prototype.repositoryId}/prototypes/${prototype.id}/review_comments`
}

async function readJson(
  request: IncomingMessage,
  limit = 16_384,
  { allowEmpty = false } = {},
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let bytes = 0
  const incoming: AsyncIterable<unknown> = request
  for await (const chunk of incoming) {
    if (!Buffer.isBuffer(chunk)) throw httpError(400, "Invalid canvas request body.")
    bytes += chunk.length
    if (bytes > limit) throw httpError(413, "Canvas request is too large.")
    chunks.push(chunk)
  }
  if (bytes === 0 && allowEmpty) return {}
  try {
    const parsed = readHubObject(JSON.parse(Buffer.concat(chunks).toString("utf8")))
    if (parsed && !Array.isArray(parsed)) return parsed
  } catch {
    // Report malformed JSON as an invalid request.
  }
  throw httpError(400, "Invalid canvas JSON.")
}

function closeServer(server: Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
}
