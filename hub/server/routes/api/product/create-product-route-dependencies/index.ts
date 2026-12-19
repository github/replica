import { Prisma } from "../../../../generated/prisma/client.ts"
import { createAnalyticsDestinationService } from "../../../../domains/analytics/create-destination-service/index.ts"
import { createHostedAnalyticsAuthorization } from "../../../../domains/analytics/hosted-authorization/index.ts"
import { recordAnalyticsEvent } from "../../../../domains/analytics/record-event/index.ts"
import type { AnalyticsSettings } from "../../../../domains/analytics/types.ts"
import type { ArtifactStorage } from "../../../../domains/artifacts/create-artifact-storage/types.ts"
import { restoreHubSession } from "../../../../domains/admission/restore-hub-session/index.ts"
import { runSessionRestoreTransaction } from "../../../../domains/admission/run-session-restore-transaction/index.ts"
import { createCanvasAuthorization } from "../../../../domains/canvas/authorization/index.ts"
import { authorizeCanvasReviewMutation } from "../../../../domains/canvas/authorize-canvas-review-mutation/index.ts"
import { createBuildPreviewOrigin } from "../../../../domains/build-preview/create-build-preview-origin/index.ts"
import { editPrototypeMetadata } from "../../../../domains/prototypes/edit-prototype-metadata/index.ts"
import { deletePrototype } from "../../../../domains/prototypes/delete-prototype/index.ts"
import {
  PrototypeDeletionError,
  PrototypeMetadataError,
} from "../../../../domains/prototypes/errors.ts"
import { readPrototypeWithIntroduction } from "../../../../domains/prototypes/read-prototype-with-introduction/index.ts"
import { createReviewSharingDirectory } from "../../../../domains/public-sharing/create-review-sharing-directory/index.ts"
import { authorizeRepositoryReview } from "../../../../domains/review-comments/authorize-repository-review/index.ts"
import { createReviewCommentService } from "../../../../domains/review-comments/create-review-comment-service/index.ts"
import { createReviewInbox } from "../../../../domains/review-comments/create-review-inbox/index.ts"
import {
  createReviewMentionDirectory,
  githubReviewId,
} from "../../../../domains/review-comments/create-review-mention-directory/index.ts"
import { ReviewCommentError } from "../../../../domains/review-comments/errors.ts"
import type { GitHubReviewDirectory } from "../../../../integrations/github/create-review-directory/types.ts"
import { logger } from "../../../../integrations/pino/index.ts"
import { prisma } from "../../../../integrations/prisma/index.ts"
import { readRepositoryPermission } from "../../../../integrations/github/read-repository-permission/index.ts"
import type {
  RepositoryPermission,
  RepositoryPermissionInput,
} from "../../../../integrations/github/read-repository-permission/types.ts"
import { lockAuthenticationProvidersForPrototypeEdit } from "../../../../repositories/authentication-providers/lock-authentication-providers-for-prototype-edit/index.ts"
import { findBuildArtifact } from "../../../../repositories/build-artifacts/find-build-artifact/index.ts"
import { findBuildPreviewTarget } from "../../../../repositories/build-artifacts/find-build-preview-target/index.ts"
import type { BuildArtifactUrl } from "../../../../repositories/build-artifacts/types.ts"
import { findDefaultTemplateBuild } from "../../../../repositories/build-artifacts/find-default-template-build/index.ts"
import { lockGitHubRepositoryAccessState } from "../../../../repositories/github-repository-access-states/lock-github-repository-access-state/index.ts"
import { readGitHubRepositoryAccessState } from "../../../../repositories/github-repository-access-states/read-github-repository-access-state/index.ts"
import { findLocalPrototypeManagement } from "../../../../repositories/prototype-index/find-local-prototype-management/index.ts"
import { findRepositoryAuthors } from "../../../../repositories/prototype-index/find-repository-authors/index.ts"
import { findRepositoryIndex } from "../../../../repositories/prototype-index/find-repository-index/index.ts"
import { findRepositoryPermissionSubject } from "../../../../repositories/prototype-index/find-repository-permission-subject/index.ts"
import { findPrototypeDetail } from "../../../../repositories/prototype-index/find-prototype-detail/index.ts"
import { listRepositories } from "../../../../repositories/prototype-index/list-repositories/index.ts"
import {
  type RepositoryScope,
  visibleRepositoryWhere,
} from "../../../../repositories/prototype-index/visible-repository-where/index.ts"
import { recordPrototypeIntroduction } from "../../../../repositories/prototype-introductions/record-prototype-introduction/index.ts"
import { lockEditablePrototype } from "../../../../repositories/prototypes/lock-editable-prototype/index.ts"
import { prototypeBranchDeletionTimeoutMs } from "../../../../repositories/prototypes/lock-prototype-branch-lifecycle/constants.ts"
import { lockPrototypeBranchLifecycle } from "../../../../repositories/prototypes/lock-prototype-branch-lifecycle/index.ts"
import { lockVisiblePrototype } from "../../../../repositories/prototypes/lock-visible-prototype/index.ts"
import { retirePrototypeBranch } from "../../../../repositories/prototypes/retire-prototype-branch/index.ts"
import { revokePrototypeExportLinks } from "../../../../repositories/public-sharing/revoke-prototype-export-links/index.ts"
import { findRepositoryReviewAccess } from "../../../../repositories/review-comments/find-repository-review-access/index.ts"
import { findReviewRepository } from "../../../../repositories/review-comments/collaboration-queries/index.ts"
import { findSessionGitHubSubject } from "../../../../repositories/review-comments/inbox-queries/index.ts"
import { updatePrototypeMetadata } from "../../../../repositories/prototypes/update-prototype-metadata/index.ts"
import { recordRepositoryAudit } from "../../../../repositories/security-audits/record-repository-audit/index.ts"
import { lockSessionRevocationState } from "../../../../repositories/session-revocation-states/lock-session-revocation-state/index.ts"
import { findCurrentSessionProfile } from "../../../../repositories/user-profiles/find-current-session-profile/index.ts"
import {
  hideWelcome,
  isWelcomeHidden,
} from "../../../../repositories/users/welcome-preference/index.ts"
import { canWriteRepository } from "../../../../utils/can-write-repository/index.ts"
import { isHubGeneratedBranch } from "../../../../utils/is-hub-generated-branch/index.ts"
import { localDeveloperIdentity } from "../../../../utils/local-developer-identity/index.ts"
import type { AnalyticsViewer } from "../../repositories/analytics/types.ts"
import { readWithPersistedRepositoryScope } from "../read-with-persisted-repository-scope/index.ts"
import { resolvePersistedRepositoryScope } from "../resolve-persisted-repository-scope/index.ts"
import type { resolveRepositoryScope } from "../resolve-repository-scope/index.ts"
import type { ProductViewer, WorkspaceProductRouteDependencies } from "../types.ts"
import { canViewPrivatePreview } from "../../../../domains/private-preview/can-view-private-preview/index.ts"
import { BranchExclusionsError } from "../../../../domains/repository-settings/errors.ts"
import { readBranchExclusions } from "../../../../domains/repository-settings/read-branch-exclusions/index.ts"
import { proposeBranchExclusions } from "../../../../domains/repository-settings/propose-branch-exclusions/index.ts"
import { createRepositorySettingsClient } from "../../../../integrations/github/create-repository-settings-client/index.ts"
import { RepositorySettingsGitHubError } from "../../../../integrations/github/create-repository-settings-client/errors.ts"
import { reserveAuthenticationRateLimit } from "../../../../repositories/authentication-rate-limits/reserve-authentication-rate-limit/index.ts"

interface CreateProductRouteDependenciesOptions {
  analyticsSettings?: AnalyticsSettings
  localAnalyticsAdministration?: boolean
  registerLocalRepositories?: () => Promise<void>
  applicationOrigin?: string
  /** Lets Hub serve Build screenshots from its own origin. */
  artifactStorage?: ArtifactStorage
  githubRepositoryCredentials?: RepositoryPermissionInput["credentials"]
  requestGitHub?: typeof fetch
  scopeGitHubMembers?: boolean
  githubReviewDirectory?: GitHubReviewDirectory
  authorizeReviewMutation?: (
    transaction: Prisma.TransactionClient,
    sessionDigest: string,
    userId: string,
    repositoryId: string,
  ) => Promise<boolean>
  deploymentReviewConsent?: boolean
  onReviewCommentDeleted?: (input: {
    repositoryId: string
    commentId: number
    actorLogin: string
  }) => Promise<void>
  previewBaseOrigin?: string
  privatePreviewHubOrigin?: string
  privatePreviewInline?: boolean
  privatePreviewLocalSignIn?: boolean
  getRepositoryPermission?: WorkspaceProductRouteDependencies["getRepositoryPermission"]
  withReviewCommentDeleteLock?: <T>(operation: () => Promise<T>) => Promise<T>
}

export function createProductRouteDependencies({
  analyticsSettings,
  localAnalyticsAdministration = false,
  registerLocalRepositories,
  applicationOrigin,
  artifactStorage,
  githubRepositoryCredentials,
  requestGitHub,
  scopeGitHubMembers = false,
  githubReviewDirectory,
  authorizeReviewMutation,
  deploymentReviewConsent,
  onReviewCommentDeleted,
  previewBaseOrigin,
  privatePreviewHubOrigin,
  privatePreviewInline = false,
  privatePreviewLocalSignIn = false,
  getRepositoryPermission: permissionOverride,
  withReviewCommentDeleteLock,
}: CreateProductRouteDependenciesOptions = {}): WorkspaceProductRouteDependencies {
  let localRepositoryRegistration: Promise<void> | null = null
  async function registerLocalRepositoriesForViewer(viewer: ProductViewer) {
    if (
      !localAnalyticsAdministration ||
      viewer.sessionProvider !== "local" ||
      viewer.role !== "ADMINISTRATOR" ||
      !registerLocalRepositories
    ) {
      return
    }
    const registration = localRepositoryRegistration ?? registerLocalRepositories()
    localRepositoryRegistration = registration
    try {
      await registration
    } catch (error) {
      if (localRepositoryRegistration === registration) localRepositoryRegistration = null
      throw error
    }
  }
  function scope(
    viewer: Parameters<typeof resolveRepositoryScope>[0],
    database: Pick<Prisma.TransactionClient, "gitHubRepositoryAccessState"> = prisma,
  ) {
    return resolvePersistedRepositoryScope(database, viewer, scopeGitHubMembers)
  }
  function readScoped<Result>(
    viewer: Parameters<typeof resolveRepositoryScope>[0],
    read: (scope: RepositoryScope) => Promise<Result>,
    database: Pick<Prisma.TransactionClient, "gitHubRepositoryAccessState"> = prisma,
  ) {
    return readWithPersistedRepositoryScope(database, viewer, scopeGitHubMembers, read)
  }
  function joinTransaction(transaction: Prisma.TransactionClient) {
    return {
      $transaction: <Result>(read: (client: Prisma.TransactionClient) => Promise<Result>) =>
        read(transaction),
      repository: transaction.repository,
    }
  }
  async function lockAuthority(transaction: Prisma.TransactionClient) {
    await lockAuthenticationProvidersForPrototypeEdit(transaction)
    await lockSessionRevocationState(transaction)
    return lockGitHubRepositoryAccessState(transaction)
  }
  async function restoreSession(
    transaction: Prisma.TransactionClient,
    joined: Parameters<typeof runSessionRestoreTransaction>[0],
    digest: string,
  ) {
    const session = await restoreHubSession(digest, {
      runTransaction: (restore) => runSessionRestoreTransaction(joined, restore),
    })
    if (!session) return null
    const profile = await findCurrentSessionProfile(transaction, session)
    return profile ? { ...session, ...profile } : null
  }
  async function repositoryIsVisible(
    database: Pick<Prisma.TransactionClient, "gitHubRepositoryAccessState" | "repository">,
    repositoryId: string,
    viewer: Parameters<typeof resolveRepositoryScope>[0],
  ) {
    return readScoped(
      viewer,
      async (repositoryScope) =>
        Boolean(
          await database.repository.findFirst({
            where: { id: repositoryId, ...visibleRepositoryWhere(repositoryScope) },
            select: { id: true },
          }),
        ),
      database,
    )
  }
  async function getRepositoryPermissionEvidence(
    viewer: ProductViewer,
    repositoryId: string,
    branchName?: string,
    knownGitHubRepositoryId?: bigint,
  ): Promise<{ permission: RepositoryPermission | null; accessRevision: number | null }> {
    const denied = { permission: null, accessRevision: null }
    const { revision } = await readGitHubRepositoryAccessState(prisma)
    const repository =
      knownGitHubRepositoryId === undefined
        ? await readScoped(viewer, (repositoryScope) =>
            prisma.repository.findFirst({
              where: { id: repositoryId, ...visibleRepositoryWhere(repositoryScope) },
              select: { githubRepositoryId: true, localPath: true },
            }),
          )
        : { githubRepositoryId: knownGitHubRepositoryId, localPath: null }
    if (!repository) return denied
    if (repository.localPath) {
      return viewer.sessionProvider === "local" && viewer.role === "ADMINISTRATOR"
        ? { permission: "admin", accessRevision: null }
        : denied
    }
    if (
      viewer.sessionProvider !== "github" ||
      !viewer.externalIdentityId ||
      !repository.githubRepositoryId ||
      !githubRepositoryCredentials
    ) {
      return denied
    }
    const identity = await findRepositoryPermissionSubject(
      prisma,
      viewer.externalIdentityId,
      viewer.membershipId,
    )
    if (!identity) return denied
    const permission = await readRepositoryPermission(
      {
        ...identity,
        credentials: githubRepositoryCredentials,
        githubRepositoryId: repository.githubRepositoryId,
        branchName,
      },
      requestGitHub,
    )
    if (
      !permission ||
      !(await repositoryIsVisible(prisma, repositoryId, viewer)) ||
      (await readGitHubRepositoryAccessState(prisma)).revision !== revision
    ) {
      return denied
    }
    return { permission, accessRevision: revision }
  }
  async function getRepositoryPermission(viewer: ProductViewer, repositoryId: string) {
    if (permissionOverride) return permissionOverride(viewer, repositoryId)
    return (await getRepositoryPermissionEvidence(viewer, repositoryId)).permission ?? "none"
  }
  async function branchExclusionsClient(repositoryId: string) {
    const repository = await prisma.repository.findFirst({
      where: { id: repositoryId, removedAt: null },
      select: { githubRepositoryId: true, localPath: true },
    })
    if (!repository)
      throw new BranchExclusionsError(404, "repository_not_found", "Repository not found.")
    if (repository.localPath !== null || !repository.githubRepositoryId)
      throw new BranchExclusionsError(
        422,
        "unsupported_repository",
        "Branch exclusion settings are available only for GitHub-connected repositories.",
      )
    if (!githubRepositoryCredentials)
      throw new BranchExclusionsError(
        503,
        "github_unavailable",
        "The GitHub App connection is unavailable.",
      )
    return createRepositorySettingsClient(
      {
        credentials: githubRepositoryCredentials,
        githubRepositoryId: repository.githubRepositoryId,
      },
      requestGitHub,
    )
  }
  async function isLocalAnalyticsAdministrator(
    viewer: Pick<AnalyticsViewer, "sessionProvider" | "role" | "userId" | "externalIdentityId">,
    repositoryId: string,
    database: Pick<Prisma.TransactionClient, "repository" | "externalIdentity"> = prisma,
  ) {
    if (
      !localAnalyticsAdministration ||
      viewer.sessionProvider !== "local" ||
      viewer.role !== "ADMINISTRATOR" ||
      !viewer.externalIdentityId
    )
      return false
    const repository = await database.repository.findFirst({
      where: {
        id: repositoryId,
        removedAt: null,
        githubRepositoryId: null,
        localPath: { not: null },
      },
      select: { id: true },
    })
    if (!repository) return false
    return Boolean(
      await database.externalIdentity.findFirst({
        where: { ...localDeveloperIdentity, id: viewer.externalIdentityId, userId: viewer.userId },
        select: { id: true },
      }),
    )
  }
  const analytics =
    analyticsSettings && createAnalyticsDestinationService(prisma, analyticsSettings)
  const authorizeReview =
    authorizeReviewMutation ??
    (async (
      transaction: Prisma.TransactionClient,
      sessionDigest: string,
      userId: string,
      repositoryId: string,
    ) => {
      await lockAuthority(transaction)
      const restored = await restoreSession(
        transaction,
        joinTransaction(transaction),
        sessionDigest,
      )
      if (restored?.userId !== userId) return false
      // Report a hidden repository as missing so members cannot probe for it.
      const repository = await findRepositoryReviewAccess(transaction, repositoryId)
      if (
        !authorizeRepositoryReview(restored, repository).canChange ||
        !(await repositoryIsVisible(transaction, repositoryId, restored))
      ) {
        throw new ReviewCommentError("not_found", "Repository not found.")
      }
      return true
    })
  // Hub serves screenshots under isolating headers; only the dist needs an isolated Build origin.
  const buildArtifactUrl: BuildArtifactUrl | undefined =
    applicationOrigin && artifactStorage
      ? (buildId, repositoryId, prototypeId, buildNumber, target) => {
          const buildPath = `/api/repositories/${repositoryId}/prototypes/${prototypeId}/builds/${buildNumber}`
          if (target !== "preview") {
            return new URL(`${buildPath}/screenshots/${target}`, applicationOrigin).toString()
          }
          if (!previewBaseOrigin) return null
          const url = new URL(`${buildPath}/access`, applicationOrigin)
          url.searchParams.set("target", target)
          url.searchParams.set(
            "preview_origin",
            createBuildPreviewOrigin(buildId, previewBaseOrigin),
          )
          return url.toString()
        }
      : undefined
  const reviewDirectory =
    githubReviewDirectory && createReviewSharingDirectory(prisma, githubReviewDirectory)
  const mentions = createReviewMentionDirectory(prisma, reviewDirectory)
  const reviewOptions = {
    deploymentReviewConsent,
    redaction: onReviewCommentDeleted ? { onDeleted: onReviewCommentDeleted, logger } : undefined,
    withDeleteLock: withReviewCommentDeleteLock,
    resolveMentions: (...args: Parameters<typeof mentions.resolve>) => mentions.resolve(...args),
  }
  const canvasAuthority = createCanvasAuthorization(prisma)
  function authorizeCanvasMutation(
    transaction: Prisma.TransactionClient,
    tokenDigest: string,
    userId: string,
    repositoryId: string,
    expectedAccessRevision?: number | null,
  ) {
    return authorizeCanvasReviewMutation(
      canvasAuthority,
      transaction,
      tokenDigest,
      userId,
      repositoryId,
      (viewer) => repositoryIsVisible(transaction, repositoryId, viewer),
      expectedAccessRevision,
    )
  }
  return {
    branchExclusions: {
      async authorizeAdministration(viewer, repositoryId) {
        if (!(await repositoryIsVisible(prisma, repositoryId, viewer)))
          throw new BranchExclusionsError(404, "repository_not_found", "Repository not found.")
        if (viewer.sessionProvider !== "github") return false
        return (await getRepositoryPermission(viewer, repositoryId)) === "admin"
      },
      async checkRateLimit(operation, subjectDigest) {
        const { allowed } = await reserveAuthenticationRateLimit(prisma, {
          operation,
          subjectDigest,
          auditFirstDenial: false,
          limit: operation === "branch-exclusions-read" ? 30 : 5,
          windowSeconds: 60,
        })
        return allowed
      },
      async read(repositoryId) {
        const client = await branchExclusionsClient(repositoryId)
        const [loaded, permissions] = await Promise.all([
          readBranchExclusions(client, repositoryId),
          client.probePermissions(),
        ])
        return { ...loaded.settings, permissions }
      },
      async propose(repositoryId, input, authorize, actorMembershipId) {
        let client: Awaited<ReturnType<typeof branchExclusionsClient>>
        try {
          client = await branchExclusionsClient(repositoryId)
        } catch (error) {
          if (
            error instanceof BranchExclusionsError ||
            error instanceof RepositorySettingsGitHubError
          )
            throw error
          throw new BranchExclusionsError(
            503,
            "proposal_not_started",
            "Hub could not prepare the proposal. No GitHub changes were made. Try again.",
          )
        }
        const result = await proposeBranchExclusions(client, repositoryId, input, authorize)
        try {
          await recordRepositoryAudit(prisma, {
            repositoryId,
            actorMembershipId,
            action: `repository.branch_exclusions.${result.state}`,
            targetId: repositoryId,
          })
        } catch {
          return {
            ...result,
            state: result.state === "uncertain" ? "uncertain" : "partial",
            message: `${result.message} Hub could not record the security audit. Check the linked proposal before trying again.`,
          }
        }
        return result
      },
    },
    getRepositoryPermission,
    async getVerifiedRepositoryPermission(viewer, repositoryId, knownGitHubRepositoryId) {
      if (permissionOverride) return permissionOverride(viewer, repositoryId)
      return (
        await getRepositoryPermissionEvidence(
          viewer,
          repositoryId,
          undefined,
          knownGitHubRepositoryId,
        )
      ).permission
    },
    templates: {
      findBuild: (viewer, repositoryId, buildId) =>
        readScoped(viewer, (repositoryScope) =>
          findDefaultTemplateBuild(prisma, repositoryId, repositoryScope, buildId),
        ),
      ...(artifactStorage ? { storage: artifactStorage } : {}),
    },
    welcome: {
      isHidden: (userId) => isWelcomeHidden(prisma, userId),
      hide: (sessionDigest, userId) =>
        prisma.$transaction(async (transaction) => {
          await lockAuthority(transaction)
          const current = await restoreSession(
            transaction,
            joinTransaction(transaction),
            sessionDigest,
          )
          if (current?.userId !== userId) return false
          await hideWelcome(transaction, userId)
          return true
        }),
    },
    analytics:
      analyticsSettings && analytics
        ? {
            applicationOrigin: analyticsSettings.applicationOrigin,
            localAdministration: localAnalyticsAdministration,
            isLocalAdministrator: isLocalAnalyticsAdministrator,
            hostedAuthorization:
              githubRepositoryCredentials || permissionOverride
                ? createHostedAnalyticsAuthorization(
                    prisma,
                    analytics,
                    analyticsSettings.encryptionKey,
                    {
                      getRepositoryPermission,
                      restoreSession: (transaction, digest) =>
                        restoreSession(transaction, joinTransaction(transaction), digest),
                    },
                  )
                : undefined,
            list: (repositoryId) => analytics.list(repositoryId),
            mutate: (actor, mutation, digest) =>
              analytics.mutate(actor, mutation, async (transaction) => {
                await lockAuthority(transaction)
                const viewer = await restoreSession(
                  transaction,
                  joinTransaction(transaction),
                  digest,
                )
                return (
                  viewer?.membershipId === actor.membershipId &&
                  (await isLocalAnalyticsAdministrator(viewer, actor.repositoryId, transaction))
                )
              }),
          }
        : undefined,
    reviewComments: createReviewCommentService(prisma, authorizeReview, reviewOptions),
    authorizeCanvasMutation,
    canvasReviewComments: createReviewCommentService(
      prisma,
      authorizeCanvasMutation,
      reviewOptions,
    ),
    searchReviewMentions: (...args) => mentions.search(...args),
    isPrototypeReviewable: async (repositoryId, prototypeId) =>
      Boolean(await findReviewRepository(prisma, repositoryId, prototypeId)),
    reviewInbox: createReviewInbox(prisma, {
      restore: async (transaction, digest) => {
        await lockAuthority(transaction)
        return restoreSession(transaction, joinTransaction(transaction), digest)
      },
      repositoryScope: async (database, viewer) =>
        visibleRepositoryWhere(await scope(viewer, database)),
      github: reviewDirectory,
    }),
    authorizeReviewAccess: async (repositoryId, actor, signal) => {
      const repository = await findRepositoryReviewAccess(prisma, repositoryId)
      const access = authorizeRepositoryReview(actor, repository)
      const denied = { canView: false, canChange: false }
      if (
        !repository ||
        !access.canView ||
        !(await repositoryIsVisible(prisma, repositoryId, actor))
      ) {
        return denied
      }
      if (!repository.localPath && actor.sessionProvider === "github" && reviewDirectory) {
        if (!actor.sessionDigest || !repository.githubRepositoryId) return denied
        const session = await findSessionGitHubSubject(prisma, actor.sessionDigest)
        const identity = session?.externalIdentity
        const githubId =
          identity?.provider === "github" && identity.issuer === "https://github.com"
            ? githubReviewId(`github:${identity.subject}`)
            : undefined
        if (!githubId) return denied
        try {
          if (
            !(await reviewDirectory.canRead(
              repository.githubRepositoryId,
              actor.login,
              githubId,
              signal,
            ))
          )
            return denied
        } catch {
          throw new ReviewCommentError(
            "unavailable",
            "GitHub could not check review access. Try again.",
          )
        }
        if (!(await repositoryIsVisible(prisma, repositoryId, actor))) return denied
      }
      return access
    },
    isRepositoryVisible: (viewer, repositoryId) =>
      repositoryIsVisible(prisma, repositoryId, viewer),
    listRepositories: async (viewer) => {
      await registerLocalRepositoriesForViewer(viewer)
      return readScoped(viewer, (repositoryScope) => listRepositories(prisma, repositoryScope))
    },
    findLocalPrototypeManagement: async (viewer, repositoryId) =>
      viewer.sessionProvider === "local" && viewer.role === "ADMINISTRATOR"
        ? findLocalPrototypeManagement(prisma, repositoryId)
        : null,
    findPrototypeManagement: async (viewer, repositoryId) => {
      if (!canWriteRepository(await getRepositoryPermission(viewer, repositoryId))) return null
      return findLocalPrototypeManagement(
        prisma,
        repositoryId,
        viewer.sessionProvider === "local" ? "local" : "github",
      )
    },
    findRepositoryIndex: (viewer, repositoryId, filters) =>
      readScoped(viewer, (repositoryScope) =>
        findRepositoryIndex(prisma, repositoryId, filters, repositoryScope, buildArtifactUrl),
      ),
    findPrototypeDetail: (viewer, repositoryId, prototypeId, buildNumber, buildPage) =>
      readScoped(viewer, (repositoryScope) =>
        findPrototypeDetail(
          prisma,
          repositoryId,
          prototypeId,
          buildNumber,
          buildPage,
          repositoryScope,
          buildArtifactUrl,
          canViewPrivatePreview(viewer, privatePreviewLocalSignIn)
            ? privatePreviewHubOrigin
            : undefined,
          privatePreviewInline,
        ),
      ),
    readPrototypeWithIntroduction: (input, prepare) =>
      readPrototypeWithIntroduction(input, {
        prepare,
        runTransaction: (operation) =>
          prisma.$transaction(
            async (transaction) => {
              await lockAuthority(transaction)
              const joined = joinTransaction(transaction)
              return operation({
                restoreSession: (digest) => restoreSession(transaction, joined, digest),
                lockPrototype: async (repositoryId, prototypeId, viewer) =>
                  (await repositoryIsVisible(transaction, repositoryId, viewer))
                    ? lockVisiblePrototype(transaction, repositoryId, prototypeId)
                    : null,
                findDetail: async (repositoryId, prototypeId, viewer, buildNumber) =>
                  findPrototypeDetail(
                    joined,
                    repositoryId,
                    prototypeId,
                    buildNumber,
                    undefined,
                    await scope(viewer, transaction),
                    buildArtifactUrl,
                    canViewPrivatePreview(viewer, privatePreviewLocalSignIn)
                      ? privatePreviewHubOrigin
                      : undefined,
                    privatePreviewInline,
                  ),
                recordIntroduction: (userId, prototypeId) =>
                  recordPrototypeIntroduction(transaction, userId, prototypeId),
              })
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
          ),
      }),
    findRepositoryAuthors: (viewer, repositoryId, filters) =>
      readScoped(viewer, (repositoryScope) =>
        findRepositoryAuthors(prisma, repositoryId, filters, repositoryScope),
      ),
    editPrototypeMetadata: async (input) => {
      const hostedTarget = await prisma.prototype.findFirst({
        where: {
          id: input.prototypeId,
          ...(input.listing ? {} : { registeredAt: null }),
          repository: {
            id: input.repositoryId,
            githubRepositoryId: { not: null },
            localPath: null,
          },
        },
        select: { branchName: true, registeredAt: true },
      })
      const initial = hostedTarget
        ? await restoreSession(prisma, prisma, input.sessionDigest)
        : null
      const listingPermission =
        hostedTarget && initial
          ? await getRepositoryPermissionEvidence(
              initial,
              input.repositoryId,
              hostedTarget.registeredAt ? undefined : hostedTarget.branchName,
            )
          : null
      return editPrototypeMetadata(input, {
        runTransaction: (operation) =>
          prisma.$transaction(
            async (transaction) => {
              const { revision } = await lockAuthority(transaction)
              // Keep these reads in this transaction so authority and prototype locks remain
              // held through the read-back.
              const joined = joinTransaction(transaction)
              return operation({
                restoreSession: (digest) => restoreSession(transaction, joined, digest),
                lockPrototype: async (repositoryId, prototypeId, viewer) => {
                  if (!(await repositoryIsVisible(transaction, repositoryId, viewer))) return null
                  const prototype = await lockEditablePrototype(
                    transaction,
                    repositoryId,
                    prototypeId,
                    input.listing,
                  )
                  if (
                    input.listing &&
                    prototype &&
                    !prototype.hosted &&
                    !(
                      prototype.local &&
                      viewer.sessionProvider === "local" &&
                      viewer.role === "ADMINISTRATOR"
                    )
                  )
                    return null
                  if (
                    prototype &&
                    prototype.hosted &&
                    (input.listing || !prototype.registeredAt) &&
                    (!listingPermission ||
                      !canWriteRepository(listingPermission.permission ?? "none") ||
                      listingPermission.accessRevision !== revision ||
                      hostedTarget?.branchName !== prototype.branchName ||
                      initial?.externalIdentityId !== viewer.externalIdentityId ||
                      initial?.role !== viewer.role)
                  ) {
                    throw new PrototypeMetadataError("not_found", "Prototype not found.")
                  }
                  if (prototype && !prototype.registeredAt) {
                    await recordRepositoryAudit(transaction, {
                      action: "prototype.registered",
                      actorMembershipId: viewer.membershipId,
                      repositoryId,
                      targetId: prototype.id,
                    })
                  }
                  return prototype
                },
                updatePrototype: async (id, data) => {
                  await updatePrototypeMetadata(transaction, id, data)
                  if (data.registeredAt) {
                    await recordAnalyticsEvent(transaction, {
                      repositoryId: input.repositoryId,
                      prototypeId: id,
                      eventName: "prototype_registered",
                    })
                  }
                },
                findDetail: async (repositoryId, prototypeId, viewer) =>
                  findPrototypeDetail(
                    joined,
                    repositoryId,
                    prototypeId,
                    undefined,
                    undefined,
                    await scope(viewer, transaction),
                    buildArtifactUrl,
                    canViewPrivatePreview(viewer, privatePreviewLocalSignIn)
                      ? privatePreviewHubOrigin
                      : undefined,
                    privatePreviewInline,
                  ),
              })
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
          ),
      })
    },
    findBuildPreviewTarget: (repositoryId, prototypeId, buildNumber, target) =>
      findBuildPreviewTarget(prisma, { repositoryId, prototypeId, buildNumber, target }),
    canDeletePrototype: async (viewer, repositoryId, prototypeId, readPermission) => {
      if (!(await repositoryIsVisible(prisma, repositoryId, viewer))) return false
      const prototype = await prisma.prototype.findFirst({
        where: {
          id: prototypeId,
          repositoryId,
          registeredAt: { not: null },
          branchDeletedAt: null,
          replica: false,
          repository: { removedAt: null },
        },
        select: {
          branchName: true,
          repository: {
            select: { defaultBranch: true, githubRepositoryId: true, localPath: true },
          },
        },
      })
      if (
        !prototype ||
        prototype.repository.defaultBranch === prototype.branchName ||
        isHubGeneratedBranch(prototype.branchName)
      )
        return false
      if (prototype.repository.localPath !== null)
        return viewer.sessionProvider === "local" && viewer.role === "ADMINISTRATOR"
      if (prototype.repository.githubRepositoryId === null) return false
      const permission = await (readPermission?.() ?? getRepositoryPermission(viewer, repositoryId))
      return canWriteRepository(permission ?? "none")
    },
    deletePrototype: async (input) => {
      const hostedTarget = await prisma.prototype.findFirst({
        where: {
          id: input.prototypeId,
          repository: {
            id: input.repositoryId,
            githubRepositoryId: { not: null },
            localPath: null,
          },
        },
        select: { id: true },
      })
      const initial = hostedTarget
        ? await restoreSession(prisma, prisma, input.sessionDigest)
        : null
      const permission =
        hostedTarget && initial
          ? await getRepositoryPermissionEvidence(initial, input.repositoryId)
          : null
      const target = await deletePrototype({
        githubCredentials: githubRepositoryCredentials,
        requestGitHub,
        authorize: () =>
          prisma.$transaction(
            async (transaction) => {
              const { revision } = await lockAuthority(transaction)
              const viewer = await restoreSession(
                transaction,
                joinTransaction(transaction),
                input.sessionDigest,
              )
              if (!viewer) throw new PrototypeDeletionError("not_signed_in", "Sign in to continue.")
              if (!(await repositoryIsVisible(transaction, input.repositoryId, viewer))) return null
              const prototype = await lockEditablePrototype(
                transaction,
                input.repositoryId,
                input.prototypeId,
                true,
              )
              if (!prototype?.registeredAt) return null
              // Deleting needs the same authority as editing listings, rechecked for this session.
              const authorized = prototype.local
                ? viewer.sessionProvider === "local" && viewer.role === "ADMINISTRATOR"
                : prototype.hosted &&
                  canWriteRepository(permission?.permission ?? "none") &&
                  permission?.accessRevision === revision &&
                  initial?.externalIdentityId === viewer.externalIdentityId &&
                  initial?.role === viewer.role
              if (!authorized) return null
              const repository = await transaction.repository.findUniqueOrThrow({
                where: { id: input.repositoryId },
                select: { githubRepositoryId: true, localPath: true },
              })
              return {
                prototypeId: prototype.id,
                repositoryId: input.repositoryId,
                branchName: prototype.branchName,
                name: prototype.name,
                actorMembershipId: viewer.membershipId,
                branchPresenceRevision: prototype.branchPresenceRevision,
                ...repository,
              }
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
          ),
        withBranchLock: async (target, operation) =>
          prisma.$transaction(
            async (transaction) => {
              await lockPrototypeBranchLifecycle(transaction, {
                repositoryScope:
                  target.githubRepositoryId === null
                    ? `local:${target.repositoryId}`
                    : `github:${target.githubRepositoryId}`,
                branchName: target.branchName,
              })
              const current = await transaction.prototype.findUnique({
                where: { id: target.prototypeId },
                select: {
                  repositoryId: true,
                  branchName: true,
                  branchDeletedAt: true,
                  branchPresenceRevision: true,
                },
              })
              if (
                !current ||
                current.repositoryId !== target.repositoryId ||
                current.branchName !== target.branchName ||
                current.branchDeletedAt ||
                current.branchPresenceRevision !== target.branchPresenceRevision
              ) {
                throw new PrototypeDeletionError("not_found", "Prototype not found.")
              }
              return operation({
                ...target,
                branchPresenceRevision: current.branchPresenceRevision,
              })
            },
            { timeout: prototypeBranchDeletionTimeoutMs },
          ),
        retire: (deleted) =>
          prisma.$transaction(async (transaction) => {
            const retirement = await retirePrototypeBranch(transaction, {
              ...deleted,
              ...(deleted.githubRepositoryId === null
                ? {}
                : { expectedBranchPresenceRevision: deleted.branchPresenceRevision }),
            })
            if (retirement === "conflict") {
              throw new PrototypeDeletionError(
                "conflict",
                "The branch was deleted, but the prototype changed before Hub could retire it. Refresh the page to see its current status.",
              )
            }
            const revokedShareLinkIds = await revokePrototypeExportLinks(
              transaction,
              deleted.prototypeId,
              new Date(),
            )
            await recordRepositoryAudit(transaction, {
              action: "prototype.deleted",
              actorMembershipId: deleted.actorMembershipId,
              repositoryId: deleted.repositoryId,
              targetId: deleted.prototypeId,
            })
            return revokedShareLinkIds
          }),
      })
      return {
        name: target.name,
        branchName: target.branchName,
        revokedShareLinkIds: target.revokedShareLinkIds,
      }
    },
    ...(artifactStorage
      ? {
          readBuildArtifact: async (
            buildId: string,
            path: string,
            reserveBytes: (byteLength: number) => boolean,
          ) => {
            const artifact = await findBuildArtifact(prisma, buildId, path)
            if (!artifact) return { status: "not-found" as const }
            if (!reserveBytes(artifact.byteLength)) return { status: "unavailable" as const }
            const stored = await artifactStorage.read(artifact.storageKey)
            if (stored.status !== "ok") {
              return {
                status: stored.status === "not-found" ? "not-found" : "unavailable",
              } as const
            }
            // A read larger than its reservation would exceed the shared allowance.
            return stored.bytes.byteLength > artifact.byteLength
              ? ({ status: "unavailable" } as const)
              : stored
          },
        }
      : {}),
  }
}
