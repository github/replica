import type { Prisma } from "../../../generated/prisma/client.ts"
import type { ArtifactStorage } from "../../../domains/artifacts/create-artifact-storage/types.ts"
import type { PrototypeMetadataChanges } from "../../../domains/prototypes/edit-prototype-metadata/index.ts"
import type { readPrototypeWithIntroduction } from "../../../domains/prototypes/read-prototype-with-introduction/index.ts"
import type {
  findRepositoryAuthors,
  RepositoryAuthorsFilters,
} from "../../../repositories/prototype-index/find-repository-authors/index.ts"
import type {
  findRepositoryIndex,
  RepositoryIndexFilters,
} from "../../../repositories/prototype-index/find-repository-index/index.ts"
import type { findPrototypeDetail } from "../../../repositories/prototype-index/find-prototype-detail/index.ts"
import type { findLocalPrototypeManagement } from "../../../repositories/prototype-index/find-local-prototype-management/index.ts"
import type { listRepositories } from "../../../repositories/prototype-index/list-repositories/index.ts"
import type {
  BuildPreviewTarget,
  findBuildPreviewTarget,
} from "../../../repositories/build-artifacts/find-build-preview-target/index.ts"
import type {
  ReviewCommentService,
  ReviewRouteActor,
} from "../../../domains/review-comments/types.ts"
import type { RepositoryReviewAccess } from "../../../domains/review-comments/authorize-repository-review/index.ts"
import type { ArtifactReadResult } from "../../../domains/artifacts/create-artifact-storage/types.ts"
import type { RepositoryPermission } from "../../../integrations/github/read-repository-permission/types.ts"
import type { findDefaultTemplateBuild } from "../../../repositories/build-artifacts/find-default-template-build/index.ts"
import type { AnalyticsRouteDependencies } from "../repositories/analytics/types.ts"
import type { createReviewInbox } from "../../../domains/review-comments/create-review-inbox/index.ts"
import type { createReviewMentionDirectory } from "../../../domains/review-comments/create-review-mention-directory/index.ts"
import type { BranchExclusionsRouteDependencies } from "../repositories/branch-exclusions/types.ts"

export interface ReviewAccessActor extends ReviewRouteActor, ProductViewer {
  provider: string
  sessionDigest?: string
}

export interface ReviewRouteDependencies {
  reviewComments: ReviewCommentService
  searchReviewMentions?: ReturnType<typeof createReviewMentionDirectory>["search"]
  isPrototypeReviewable?: (repositoryId: string, prototypeId: string) => Promise<boolean>
  authorizeReviewAccess(
    repositoryId: string,
    actor: ReviewAccessActor,
    signal?: AbortSignal,
  ): Promise<RepositoryReviewAccess>
}

/** The signed-in viewer whose repository access limits product reads. */
export interface ProductViewer {
  externalIdentityId?: string | null
  membershipId: string
  sessionProvider: string | null
  role: "MEMBER" | "ADMINISTRATOR"
}

export interface ProductRouteDependencies {
  branchExclusions?: BranchExclusionsRouteDependencies
  analytics?: AnalyticsRouteDependencies
  /** Fresh, installation-bound permission. An unavailable or inaccessible grant can return none. */
  getRepositoryPermission?(
    viewer: ProductViewer,
    repositoryId: string,
  ): Promise<RepositoryPermission>
  /** Unlike the capability result, null is inconclusive and cannot revoke existing shares. */
  getVerifiedRepositoryPermission?(
    viewer: ProductViewer,
    repositoryId: string,
    /** Skips the repository lookup when the caller already matched this immutable identity. */
    knownGitHubRepositoryId?: bigint,
  ): Promise<RepositoryPermission | null>
  reviewComments?: ReviewCommentService
  /** The same review service, authorized by a canvas connection instead of a Hub session. */
  canvasReviewComments?: ReviewCommentService
  /**
   * Rechecks a canvas connection and the stored repository access inside a canvas write's
   * transaction, by the connection's access-token digest, optionally under the GitHub access
   * revision the request read its permission under.
   */
  authorizeCanvasMutation?(
    transaction: Prisma.TransactionClient,
    tokenDigest: string,
    userId: string,
    repositoryId: string,
    expectedAccessRevision?: number | null,
  ): Promise<boolean>
  searchReviewMentions?: ReviewRouteDependencies["searchReviewMentions"]
  isPrototypeReviewable?: ReviewRouteDependencies["isPrototypeReviewable"]
  reviewInbox?: ReturnType<typeof createReviewInbox>
  authorizeReviewAccess?(
    repositoryId: string,
    actor: ReviewAccessActor,
    signal?: AbortSignal,
  ): Promise<RepositoryReviewAccess>
  isRepositoryVisible(viewer: ProductViewer, repositoryId: string): Promise<boolean>
  listRepositories(viewer: ProductViewer): ReturnType<typeof listRepositories>
  findLocalPrototypeManagement?(
    this: void,
    viewer: ProductViewer,
    repositoryId: string,
  ): ReturnType<typeof findLocalPrototypeManagement>
  findPrototypeManagement?(
    this: void,
    viewer: ProductViewer,
    repositoryId: string,
  ): ReturnType<typeof findLocalPrototypeManagement>
  findRepositoryIndex(
    viewer: ProductViewer,
    repositoryId: string,
    filters: RepositoryIndexFilters,
  ): ReturnType<typeof findRepositoryIndex>
  findPrototypeDetail(
    viewer: ProductViewer,
    repositoryId: string,
    prototypeId: string,
    buildNumber?: number,
    buildPage?: Parameters<typeof findPrototypeDetail>[4],
  ): ReturnType<typeof findPrototypeDetail>
  readPrototypeWithIntroduction(
    input: Parameters<typeof readPrototypeWithIntroduction>[0],
    prepare: Parameters<typeof readPrototypeWithIntroduction>[1]["prepare"],
  ): ReturnType<typeof readPrototypeWithIntroduction>
  findRepositoryAuthors(
    viewer: ProductViewer,
    repositoryId: string,
    filters: RepositoryAuthorsFilters,
  ): ReturnType<typeof findRepositoryAuthors>
  editPrototypeMetadata(input: {
    changes: PrototypeMetadataChanges
    listing?: boolean
    prototypeId: string
    repositoryId: string
    sessionDigest: string
  }): Promise<NonNullable<Awaited<ReturnType<typeof findPrototypeDetail>>>>
  /** Whether this viewer may delete the prototype: it is listed and they can write the repository. */
  canDeletePrototype?(
    viewer: ProductViewer,
    repositoryId: string,
    prototypeId: string,
    readPermission?: () => Promise<RepositoryPermission | null>,
  ): Promise<boolean>
  /**
   * Deletes a listed prototype's branch and retires the prototype in Hub, revoking its export
   * links. Their revoked policies still need publishing.
   */
  deletePrototype?(input: {
    prototypeId: string
    repositoryId: string
    sessionDigest: string
  }): Promise<{ name: string | null; branchName: string; revokedShareLinkIds: string[] }>
  findBuildPreviewTarget(
    repositoryId: string,
    prototypeId: string,
    buildNumber: number,
    target: BuildPreviewTarget,
  ): ReturnType<typeof findBuildPreviewTarget>
  /**
   * Reads one stored file of a successful Build after reserving its recorded size; a refused
   * reservation reports the file as unavailable without reading storage.
   */
  readBuildArtifact?(
    this: void,
    buildId: string,
    path: string,
    reserveBytes: (byteLength: number) => boolean,
  ): Promise<ArtifactReadResult>
}

export interface WorkspaceProductRouteDependencies extends ProductRouteDependencies {
  templates?: {
    findBuild(
      viewer: ProductViewer,
      repositoryId: string,
      buildId?: string,
    ): ReturnType<typeof findDefaultTemplateBuild>
    /** Configured artifact storage, available even when Build previews are not hosted. */
    storage?: Pick<ArtifactStorage, "read">
  }
  welcome?: {
    isHidden(userId: string): Promise<boolean>
    hide(sessionDigest: string, userId: string): Promise<boolean>
  }
}
