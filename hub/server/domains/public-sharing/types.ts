import type { Logger } from "pino"

import type { ShareLinkPage } from "../../repositories/public-sharing/list-share-links/index.ts"
import type { PublicShareExportStorage } from "../../integrations/azure-blob/create-public-share-export-storage/types.ts"

export type ShareLinkExpiration = "one_day" | "seven_days" | "thirty_days"

/** What the Share links page shows for an export link; legacy links have none. */
export type PublicShareExportStatus = "pending" | "ready" | "updating" | "failed" | "revoking"

export interface PublicShareExports {
  /** Origin of the public share reader that new links use. */
  origin: string
  storage: PublicShareExportStorage
  /** Enqueues export work; recovery re-enqueues anything this misses. */
  enqueue(shareLinkIds: string[]): Promise<void>
  logger: Pick<Logger, "warn">
}

export interface ShareLinkSummary {
  id: string
  publicId: string
  prototypeId: string
  buildId: string
  buildNumber: number
  label: string
  createdByLogin: string
  createdAt: Date
  expiresAt: Date
  revokedAt: Date | null
  backend: "legacy" | "export"
  exportStatus: PublicShareExportStatus | null
  hasPassword: boolean
}

export type GitHubRepositoryPermission = "none" | "read" | "triage" | "write" | "maintain" | "admin"

export interface HostedSharingTarget {
  repositoryId: string
  prototypeId: string
}

export interface HostedSharingViewer {
  userId: string
  sessionProvider: string | null
  externalIdentityId?: string | null
}

export interface HostedSharingApproval extends HostedSharingTarget {
  userId: string
  identity: { id: string; issuer: string; subject: string }
  permission: Exclude<GitHubRepositoryPermission, "none">
  policyRevision: number
  repositoryAccessRevision: number
}

export type SharePasswordRequirement = "required" | "optional"

export interface PublicSharingService {
  applicationOrigin: string
  /** Legacy links need the Build preview origin; without it they are not served. */
  previewBaseOrigin?: string
  /** Set when new links are public share exports on this reader origin. */
  publicShareOrigin?: string
  maximumDays: 1 | 7 | 30
  hosted?: {
    authorize(
      input: HostedSharingTarget & {
        viewer: HostedSharingViewer
        getRepositoryPermission(): Promise<GitHubRepositoryPermission>
        /**
         * `write`, the default, needs GitHub write access. `creator` also accepts lesser access,
         * for revoking the viewer's own links only.
         */
        require?: "write" | "creator"
      },
    ): Promise<HostedSharingApproval>
  }
  getSettings(): Promise<{
    enabled: boolean
    revision: number
    activeLinkCount: number
    /** Whether public links need a password; null when this Hub can't protect links with one. */
    passwordRequirement: SharePasswordRequirement | null
  }>
  /** Whether public links need a password; null when this Hub can't protect links with one. */
  getPasswordRequirement(): Promise<SharePasswordRequirement | null>
  /**
   * Requires public links to have a password, or allows links without one. Live links without a
   * password are rewritten, so the reader stops or resumes serving them.
   */
  changePasswordRequirement(input: {
    requirement: SharePasswordRequirement
    /** The administrator's Hub session, rechecked under lock before the change. */
    sessionDigest: string
  }): Promise<void>
  changeSettings(operation: "enable" | "disable"): Promise<{
    enabled: boolean
    revision: number
  }>
  /** Whether new links may be created, without counting existing links. */
  isEnabled(): Promise<boolean>
  /** With a page, lists only active links after its cursor, newest first. */
  listLinks(
    prototypeId: string,
    approval?: HostedSharingApproval,
    page?: ShareLinkPage,
  ): Promise<ShareLinkSummary[]>
  createLink(input: {
    repositoryId: string
    prototypeId: string
    buildNumber: number
    createdById: string
    createdByLogin: string
    label: string
    expiration: ShareLinkExpiration
    /**
     * Export links need a password of at least 16 characters unless optional passwords are
     * allowed. Legacy links refuse one.
     */
    password?: string
    actorMembershipId?: string
    approval?: HostedSharingApproval
  }): Promise<ShareLinkSummary>
  /**
   * Publishes the revoked policies of export links that another operation already revoked, such as
   * deleting their prototype. "revoking" means a worker finishes at least one of them.
   */
  publishRevocations(shareLinkIds: string[]): Promise<"revoked" | "revoking">
  revokeLink(input: {
    repositoryId: string
    prototypeId: string
    publicId: string
    actorMembershipId?: string
    approval?: HostedSharingApproval
  }): Promise<false | "revoked" | "revoking">
  /**
   * Replaces, adds or, when passwords are optional, removes an export link's password. "pending"
   * means a worker finishes it.
   */
  changePassword(input: {
    repositoryId: string
    prototypeId: string
    publicId: string
    password: string | null
    actorMembershipId?: string
    approval?: HostedSharingApproval
  }): Promise<"written" | "pending">
  /** Build numbers available for new links, newest first. */
  listShareableBuilds(input: { repositoryId: string; prototypeId: string }): Promise<number[]>
  /** Whether new links can share this Build; exports accept only private-preview Builds. */
  isShareableBuild(input: {
    repositoryId: string
    prototypeId: string
    buildNumber: number
  }): Promise<boolean>
  readPublicLink(publicId: string): Promise<
    | {
        state: "active"
        id: string
        buildId: string
        buildNumber: number
        expiresAt: Date
        label: string
        prototypeName: string
        startPage: string
      }
    | { state: "disabled" | "expired" | "revoked" | "unavailable" }
    | null
  >
  readAvailableLink(
    shareLinkId: string,
    buildId: string,
  ): Promise<{ expiresAt: Date; startPage: string; hosted?: true } | null>
}
