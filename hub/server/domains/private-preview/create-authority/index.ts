import { randomBytes } from "node:crypto"

import { hashAuthenticationValue } from "../../authentication/hash-authentication-value/index.ts"
import { normalizeBuildArtifactPath } from "../../build-artifacts/normalize-build-artifact-path/index.ts"
import { declaresPreviewMount } from "../../build-preview/declares-preview-mount/index.ts"
import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types.ts"
import type { PrivatePreviewAddress } from "../../../utils/private-preview-address/index.ts"
import { normalizeStartPage } from "../../../utils/normalize-start-page/index.ts"
import type { createPrivatePreviewAccessStore } from "../../../repositories/private-previews/create-private-preview-access-store/index.ts"
import {
  grantLifetime,
  maximumPrivatePreviewFileBytes,
  maximumPrivatePreviewManifestBytes,
  privatePreviewManifestPath,
  type PrivatePreviewAuthority,
  type PrivatePreviewTarget,
} from "../types.ts"
import type { ActiveFileRequest, NextRun } from "./types.ts"

interface Viewer {
  userId: string
  membershipId: string
  role: "ADMINISTRATOR" | "MEMBER"
  externalIdentityId?: string | null
  sessionProvider: string | null
}

interface Dependencies<CurrentViewer extends Viewer> {
  readerOrigin: string
  storage: Pick<ArtifactStorage, "read">
  access: ReturnType<typeof createPrivatePreviewAccessStore>
  restoreSession(this: void, digest: string): Promise<CurrentViewer | null>
  isRepositoryVisible(this: void, viewer: CurrentViewer, repositoryId: string): Promise<boolean>
  hasCurrentRepositoryAccess(
    this: void,
    viewer: CurrentViewer,
    repositoryId: string,
    githubRepositoryId: bigint,
  ): Promise<boolean>
  findTarget(this: void, address: PrivatePreviewAddress): Promise<PrivatePreviewTarget | null>
  findDistFile(
    this: void,
    buildId: string,
    path: string,
  ): Promise<{ storageKey: string; byteLength: number } | null>
}

const signedOut = Symbol("signed out")
export const filePermissionLifetime = 5 * 60_000
const maximumFilePermissions = 1024

function granted<Result>(value: Result | null | typeof signedOut) {
  return value === signedOut ? null : value
}

// Runs one task per key at a time. Callers that arrive while it runs share the next run, so every
// caller's result comes from a run that started after it asked.
function shareNextRun<Result>(
  queues: Map<string, NextRun<Result>>,
  key: string,
  run: () => Promise<Result>,
): Promise<Result> {
  const queue = queues.get(key) ?? { running: null, waiting: null }
  queues.set(key, queue)
  if (queue.waiting) return queue.waiting
  function start() {
    queue.waiting = null
    const running = run().finally(() => {
      if (queue.running === running) queue.running = null
      if (!queue.running && !queue.waiting && queues.get(key) === queue) queues.delete(key)
    })
    queue.running = running
    return running
  }
  if (!queue.running) return start()
  queue.waiting = queue.running.then(start, start)
  return queue.waiting
}

export function createPrivatePreviewAuthority<CurrentViewer extends Viewer>({
  readerOrigin,
  storage,
  access,
  restoreSession,
  isRepositoryVisible,
  hasCurrentRepositoryAccess,
  findTarget,
  findDistFile,
}: Dependencies<CurrentViewer>): PrivatePreviewAuthority {
  const filePermissions = new Map<
    string,
    {
      sessionDigest: string
      githubRepositoryId: string
      allowed: Promise<boolean>
      expiresAt: number
      pending: boolean
    }
  >()
  // Work still relying on a repository check, so a denial or lost scope seen elsewhere cancels it.
  const activeFileRequests = new Set<ActiveFileRequest>()
  // A page load sends many files with one reader access token. They share the check before their
  // file lookups and batch the check after them, instead of each restoring the Hub session twice.
  const fileAccessChecks = new Map<string, SharedFileAccessCheck>()
  const fileRechecks = new Map<string, NextRun<boolean | typeof signedOut>>()

  // A failed check forgets only that repository, so it cannot deny another repository's load.
  function forgetFilePermissions(sessionDigest: string, address?: PrivatePreviewAddress) {
    function matches(entry: { sessionDigest: string; githubRepositoryId: string }) {
      return (
        entry.sessionDigest === sessionDigest &&
        (!address || entry.githubRepositoryId === address.repositoryId)
      )
    }
    for (const [key, entry] of filePermissions) {
      if (matches(entry)) filePermissions.delete(key)
    }
    for (const request of activeFileRequests) {
      if (matches(request)) request.revoked = true
    }
  }

  function checkRepositoryAccess(
    viewer: CurrentViewer,
    target: PrivatePreviewTarget,
    address: PrivatePreviewAddress,
  ) {
    // findTarget matched this immutable GitHub identity, so the check needs no repository lookup.
    return hasCurrentRepositoryAccess(viewer, target.repositoryId, BigInt(address.repositoryId))
  }

  function permissionKey(
    sessionDigest: string,
    viewer: CurrentViewer,
    address: PrivatePreviewAddress,
    target: PrivatePreviewTarget,
  ) {
    return JSON.stringify([
      sessionDigest,
      viewer.userId,
      viewer.membershipId,
      viewer.externalIdentityId,
      viewer.sessionProvider,
      viewer.role,
      address.repositoryId,
      target.repositoryId,
      target.buildId,
    ])
  }

  function makeRoomForPermission() {
    if (filePermissions.size < maximumFilePermissions) return true
    const settled = [...filePermissions].find(([, entry]) => !entry.pending)
    if (settled) filePermissions.delete(settled[0])
    return Boolean(settled)
  }

  // A launch, handoff or exchange that just passed GitHub lets the opened Build's files reuse it.
  function rememberFilePermission(
    sessionDigest: string,
    viewer: CurrentViewer,
    address: PrivatePreviewAddress,
    target: PrivatePreviewTarget,
    checkedAt: number,
  ) {
    const key = permissionKey(sessionDigest, viewer, address, target)
    if (filePermissions.get(key)?.pending) return
    filePermissions.delete(key)
    if (!makeRoomForPermission()) return
    filePermissions.set(key, {
      sessionDigest,
      githubRepositoryId: address.repositoryId,
      allowed: Promise.resolve(true),
      // The lifetime starts when the check started, so a slow GitHub reply cannot extend it.
      expiresAt: checkedAt + filePermissionLifetime,
      pending: false,
    })
  }

  // Shares one in-flight check and remembers only an allowed result for this viewer and exact Build.
  function filePermission(
    sessionDigest: string,
    viewer: CurrentViewer,
    address: PrivatePreviewAddress,
    target: PrivatePreviewTarget,
  ) {
    const key = permissionKey(sessionDigest, viewer, address, target)
    const now = performance.now()
    const previous = filePermissions.get(key)
    if (previous && (previous.pending || previous.expiresAt > now)) return previous.allowed
    if (previous) filePermissions.delete(key)
    if (!makeRoomForPermission())
      throw new Error("Too many pending private preview permission checks.")
    const entry = {
      sessionDigest,
      githubRepositoryId: address.repositoryId,
      allowed: Promise.resolve(false),
      expiresAt: now + filePermissionLifetime,
      pending: true,
    }
    entry.allowed = checkRepositoryAccess(viewer, target, address).then(
      (allowed) => {
        entry.pending = false
        if (!allowed) forgetFilePermissions(sessionDigest, address)
        return allowed
      },
      (error: unknown) => {
        if (filePermissions.get(key) === entry) filePermissions.delete(key)
        throw error
      },
    )
    filePermissions.set(key, entry)
    return entry.allowed
  }

  async function stillLocallyAuthorized(
    sessionDigest: string,
    viewer: CurrentViewer,
    address: PrivatePreviewAddress,
    target: PrivatePreviewTarget,
  ) {
    const [current, currentTarget] = await Promise.all([
      restoreSession(sessionDigest),
      findTarget(address),
    ])
    if (!current) {
      forgetFilePermissions(sessionDigest)
      return signedOut
    }
    if (
      currentTarget?.buildId === target.buildId &&
      currentTarget.repositoryId === target.repositoryId &&
      current.userId === viewer.userId &&
      current.membershipId === viewer.membershipId &&
      current.externalIdentityId === viewer.externalIdentityId &&
      current.sessionProvider === viewer.sessionProvider &&
      current.role === viewer.role &&
      (await isRepositoryVisible(current, target.repositoryId))
    )
      return true
    forgetFilePermissions(sessionDigest, address)
    return false
  }

  async function withAccess<Result>(
    sessionDigest: string,
    address: PrivatePreviewAddress,
    read: (target: PrivatePreviewTarget) => Result | Promise<Result>,
    expectedBuildId?: string,
  ): Promise<Result | null | typeof signedOut> {
    const viewer = await restoreSession(sessionDigest)
    if (!viewer) {
      forgetFilePermissions(sessionDigest)
      return signedOut
    }
    const target = await findTarget(address)
    if (
      !target ||
      (expectedBuildId && target.buildId !== expectedBuildId) ||
      !(await isRepositoryVisible(viewer, target.repositoryId))
    ) {
      forgetFilePermissions(sessionDigest, address)
      return null
    }
    const result = await read(target)
    // Track the check so a denial seen elsewhere while it runs stops this result from being reused.
    const check = { sessionDigest, githubRepositoryId: address.repositoryId, revoked: false }
    const checkedAt = performance.now()
    activeFileRequests.add(check)
    let allowed: boolean
    try {
      allowed = await checkRepositoryAccess(viewer, target, address)
    } finally {
      activeFileRequests.delete(check)
    }
    if (!allowed) {
      forgetFilePermissions(sessionDigest, address)
      return null
    }
    if (!check.revoked) rememberFilePermission(sessionDigest, viewer, address, target, checkedAt)
    const current = await stillLocallyAuthorized(sessionDigest, viewer, address, target)
    return current === true ? result : current === signedOut ? signedOut : null
  }

  type SharedFileAccessCheck = {
    result: ReturnType<typeof checkFileAccess>
    sessionDigest: string | null
    // Marked like a request when a denial is seen, so later requests start a fresh check instead.
    tracking: ActiveFileRequest
    // Requests that joined before the reader session was read; they are tracked once it is known.
    untracked: ActiveFileRequest[]
  }

  function trackFileRequest(request: ActiveFileRequest, sessionDigest: string) {
    request.sessionDigest = sessionDigest
    activeFileRequests.add(request)
  }

  // Checks the reader session, Hub session, exact Build, scope and repository permission once.
  async function checkFileAccess(
    tokenDigest: string,
    address: PrivatePreviewAddress,
    sessionRead: (sessionDigest: string) => void,
  ) {
    const started = performance.now()
    // An ended reader or Hub session lets the reader renew a prototype navigation through Hub.
    const session = await access.read(tokenDigest, readerOrigin, null)
    if (!session) return "session-ended"
    const { sessionDigest } = session
    sessionRead(sessionDigest)
    const viewer = await restoreSession(sessionDigest)
    if (!viewer) {
      forgetFilePermissions(sessionDigest)
      return "session-ended"
    }
    const target = await findTarget(address)
    if (
      !target ||
      target.buildId !== session.buildId ||
      !(await isRepositoryVisible(viewer, target.repositoryId))
    ) {
      forgetFilePermissions(sessionDigest, address)
      return null
    }
    if (!(await filePermission(sessionDigest, viewer, address, target))) return null
    return {
      sessionDigest,
      viewer,
      target,
      // Advance the lookup's database time locally rather than querying the clock again.
      deadline: started + session.expiresAt.getTime() - session.now.getTime(),
    }
  }

  // Each request is tracked from the moment its reader session is known until it returns, so a
  // denial seen anywhere in between withholds its file.
  function sharedFileAccessCheck(
    token: string,
    address: PrivatePreviewAddress,
    request: ActiveFileRequest,
  ) {
    const tokenDigest = hashAuthenticationValue(token)
    const key = JSON.stringify([tokenDigest, address.repositoryId, address.runId])
    let shared = fileAccessChecks.get(key)
    if (!shared || shared.tracking.revoked) {
      const created: SharedFileAccessCheck = {
        result: checkFileAccess(tokenDigest, address, (sessionDigest) => {
          created.sessionDigest = sessionDigest
          trackFileRequest(created.tracking, sessionDigest)
          for (const waiting of created.untracked) trackFileRequest(waiting, sessionDigest)
          created.untracked = []
        }).finally(() => {
          activeFileRequests.delete(created.tracking)
          if (fileAccessChecks.get(key) === created) fileAccessChecks.delete(key)
        }),
        sessionDigest: null,
        tracking: { sessionDigest: "", githubRepositoryId: address.repositoryId, revoked: false },
        untracked: [],
      }
      fileAccessChecks.set(key, created)
      shared = created
    }
    if (shared.sessionDigest) trackFileRequest(request, shared.sessionDigest)
    else shared.untracked.push(request)
    return shared.result
  }

  async function isCompatible(target: PrivatePreviewTarget, address: PrivatePreviewAddress) {
    const manifest = await findDistFile(target.buildId, privatePreviewManifestPath)
    if (
      !manifest ||
      manifest.byteLength < 1 ||
      manifest.byteLength > maximumPrivatePreviewManifestBytes
    )
      return false
    const result = await storage.read(manifest.storageKey)
    if (result.status === "unavailable") throw new Error("Private preview manifest is unavailable.")
    if (result.status !== "ok" || result.bytes.byteLength !== manifest.byteLength) return false
    return declaresPreviewMount(result.bytes, address.mount)
  }

  return {
    async launchDeadline() {
      return new Date((await access.clock()).getTime() + grantLifetime)
    },
    async locateInline(sessionDigest, address, buildId) {
      const viewer = await restoreSession(sessionDigest)
      if (!viewer) return null
      const target = await findTarget(address)
      if (target?.buildId !== buildId || !(await isRepositoryVisible(viewer, target.repositoryId)))
        return null
      const startPage = normalizeStartPage(target.startPage)
      return startPage ? { startPage } : null
    },
    async launch(sessionDigest, address, buildId) {
      return (
        granted(
          await withAccess(
            sessionDigest,
            address,
            async (target) => ((await isCompatible(target, address)) ? "allowed" : "incompatible"),
            buildId,
          ),
        ) ?? "denied"
      )
    },
    async issue(sessionDigest, address, challengeDigest, intent) {
      if (intent.expiresAt <= (await access.clock())) return null
      const target = granted(
        await withAccess(
          sessionDigest,
          address,
          async (candidate) => ((await isCompatible(candidate, address)) ? candidate : null),
          intent.buildId,
        ),
      )
      if (!target) return null
      const grant = randomBytes(32).toString("base64url")
      const issued = await access.issue({
        id: intent.id,
        tokenDigest: hashAuthenticationValue(grant),
        sessionDigest,
        buildId: target.buildId,
        readerOrigin,
        challengeDigest,
        expiresAt: intent.expiresAt,
      })
      return issued ? grant : null
    },
    async exchange(grant, address, challengeDigest) {
      const grantDigest = hashAuthenticationValue(grant)
      const handoff = await access.read(grantDigest, readerOrigin, challengeDigest)
      if (!handoff) return null
      const startPage = granted(
        await withAccess(
          handoff.sessionDigest,
          address,
          (target) => normalizeStartPage(target.startPage),
          handoff.buildId,
        ),
      )
      if (!startPage) return null
      const token = randomBytes(32).toString("base64url")
      const exchanged = await access.exchange({
        grantDigest,
        tokenDigest: hashAuthenticationValue(token),
        readerOrigin,
        challengeDigest,
      })
      return exchanged ? { access: token, startPage, buildId: handoff.buildId } : null
    },
    async readerSession(token) {
      const session = await access.read(hashAuthenticationValue(token), readerOrigin, null)
      return session && { sessionDigest: session.sessionDigest, buildId: session.buildId }
    },
    async authorizeFile(token, address, path, allowEntryPointFallback) {
      if (
        normalizeBuildArtifactPath(path) !== path ||
        !path.startsWith("dist/") ||
        path === privatePreviewManifestPath
      )
        return null
      const request = {
        sessionDigest: "",
        githubRepositoryId: address.repositoryId,
        revoked: false,
      }
      try {
        const checked = await sharedFileAccessCheck(token, address, request)
        if (!checked || checked === "session-ended") return checked
        const { sessionDigest, viewer, target, deadline } = checked
        if (request.revoked) return null
        let selectedPath = path
        let artifact = await findDistFile(target.buildId, selectedPath)
        if (!artifact && allowEntryPointFallback && path !== "dist/index.html") {
          selectedPath = "dist/index.html"
          artifact = await findDistFile(target.buildId, selectedPath)
        }
        if (
          !artifact ||
          artifact.byteLength < 0 ||
          artifact.byteLength > maximumPrivatePreviewFileBytes
        )
          return null
        const current = await shareNextRun(
          fileRechecks,
          permissionKey(sessionDigest, viewer, address, target),
          () => stillLocallyAuthorized(sessionDigest, viewer, address, target),
        )
        if (current === signedOut) return "session-ended"
        if (!current) return null
        if (performance.now() >= deadline) return "session-ended"
        // A denial or lost scope seen by a concurrent request cancels this one too.
        if (request.revoked) return null
        return { ...artifact, path: selectedPath }
      } finally {
        activeFileRequests.delete(request)
      }
    },
  }
}
