import type { AuthenticationProofResult } from "../../../domains/authentication/types.ts"
import type { AuthorizationAttemptPurpose } from "../../../generated/prisma/enums.ts"
import type { RepositoryAnalyticsProof } from "../../../domains/analytics/hosted-authorization/types.ts"
import type { SecurityAuditListResult } from "../../../repositories/security-audits/list-security-audits/types.ts"

export interface RateLimitDependencies {
  checkRateLimit(
    operation: "start" | "callback",
    subjectDigest: string,
  ): Promise<{ allowed: boolean; auditFailed: boolean }>
}

export interface StartAuthenticationDependencies extends RateLimitDependencies {
  applicationOrigin: string
  secureCookie: boolean
  start(input?: { switchAccount?: boolean }): Promise<{
    authorizationUrl: string
    browserBinding: string
    expiresAt: Date
  }>
}

export interface StartAdministratorEnrollmentDependencies extends StartAuthenticationDependencies {
  verifyBootstrapSecret(submittedSecret: string): boolean
  writeBootstrapDenial(reason: "invalid_secret"): Promise<unknown>
}

export interface AuthenticationCallbackDependencies extends RateLimitDependencies {
  callbackIssuer?: string
  createGitHubRepositoryDenialNotice?(login: string): { expiresAt: Date; value: string }
  secureCookie: boolean
  complete(input: { browserBinding: string; code: string; state: string }): Promise<{
    purpose: AuthorizationAttemptPurpose
    sensitiveAuthorizationId?: string
    githubLogin?: string
    proof: AuthenticationProofResult
    providerAssignment?: {
      assignmentSubject: string | null
      issuedAt: Date
      providerRevisionId: string
      role: "MEMBER" | "ADMINISTRATOR" | null
    }
    repositoryAccess?: Array<{
      accessLevel: "READ" | "TRIAGE" | "WRITE" | "MAINTAIN" | "ADMIN"
      defaultBranch: string
      githubRepositoryId: number
      nameWithOwner: string
    }>
  }>
  verifyAdministratorAuthorization?(input: {
    authorizationAttemptId: string
    externalIdentityId: string
    providerAssignment?: {
      assignmentSubject: string | null
      issuedAt: Date
      providerRevisionId: string
      role: "MEMBER" | "ADMINISTRATOR" | null
    }
    sessionDigest: string
    sensitiveAuthorizationId: string
  }): Promise<
    | "CONNECT_COPILOT"
    | "DESIGNATE_ADMINISTRATORS"
    | "DISCONNECT_COPILOT"
    | "END_ALL_HUB_SESSIONS"
    | "REVOKE_ADMINISTRATOR"
    | null
  >
  /** Ends the sessions the browser presented, and the trusted session's replacement family. */
  replaceSessions(input: {
    previousDigest: string | null
    sessionId: string
    unchainedDigests: string[]
  }): Promise<void>
  /** Ends this sign-in's own session when its cookie cannot be delivered. */
  endSession(sessionDigest: string): Promise<boolean>
  admit(input: {
    proof: AuthenticationProofResult
    providerAssignment?: {
      assignmentSubject: string | null
      issuedAt: Date
      providerRevisionId: string
      role: "MEMBER" | "ADMINISTRATOR" | null
    }
    repositoryAccess?: Array<{
      accessLevel: "READ" | "TRIAGE" | "WRITE" | "MAINTAIN" | "ADMIN"
      defaultBranch: string
      githubRepositoryId: number
      nameWithOwner: string
    }>
    sessionDigest: string
    sessionId: string
  }): Promise<{
    expiresAt: Date
  }>
}

export interface CurrentSessionDependencies {
  findGitHubRepositoryAccessDenial?(sessionDigest: string): Promise<{ login: string | null } | null>
  readGitHubRepositoryDenialNotice?(value: string): { login: string } | null
  restore(sessionDigest: string): Promise<{
    externalIdentityId?: string | null
    membershipId: string
    userId: string
    provider: string
    sessionProvider: string | null
    login: string
    name: string | null
    role: "MEMBER" | "ADMINISTRATOR"
  } | null>
}

export interface SignOutDependencies {
  applicationOrigin: string
  secureCookie: boolean
  end(sessionDigest: string): Promise<boolean>
}

export interface AuthenticationRouteDependencies {
  administrators?: AdministratorRouteDependencies
  currentSession: CurrentSessionDependencies
  entra?: ProviderAuthenticationRouteDependencies
  github?: ProviderAuthenticationRouteDependencies
  local?: ProviderAuthenticationRouteDependencies
  sessionRevocation?: SessionRevocationRouteDependencies
  signOut: SignOutDependencies
}

export interface ProviderAuthenticationRouteDependencies {
  repositoryAnalyticsProof?: RepositoryAnalyticsProof
  administratorAuthorization?: StartAdministratorAuthorizationDependencies
  administratorEnrollment: StartAdministratorEnrollmentDependencies
  callback: AuthenticationCallbackDependencies
  signIn: StartAuthenticationDependencies
}

export interface StartAdministratorAuthorizationDependencies extends RateLimitDependencies {
  applicationOrigin: string
  secureCookie: boolean
  start(input: {
    actorMembershipId: string
    expectedCopilotGeneration?: bigint
    externalIdentityId: string
    hubSessionId: string
    operation:
      | "CONNECT_COPILOT"
      | "DESIGNATE_ADMINISTRATORS"
      | "DISCONNECT_COPILOT"
      | "END_ALL_HUB_SESSIONS"
      | "REVOKE_ADMINISTRATOR"
    targetMembershipIds: string[]
  }): Promise<{
    authorizationId: string
    authorizationUrl: string
    browserBinding: string
    expiresAt: Date
  }>
}

export interface AdministratorRouteDependencies {
  applicationOrigin: string
  cancel(input: { authorizationId: string; hubSessionId: string }): Promise<boolean>
  cancelCopilot?(input: { authorizationId: string; hubSessionId: string }): Promise<boolean>
  continue(input: {
    authorizationId: string
    hubSessionId: string
    operation: "DESIGNATE_ADMINISTRATORS" | "REVOKE_ADMINISTRATOR"
    targetMembershipIds: string[]
  }): Promise<unknown>
  findSession(sessionDigest: string): Promise<{
    externalIdentityId: string
    id: string
    membershipId: string
    providerKey: string
  } | null>
  getAuthorization(input: { authorizationId: string; hubSessionId: string }): Promise<{
    expiresAt: Date
    operation:
      | "CONNECT_COPILOT"
      | "DESIGNATE_ADMINISTRATORS"
      | "DISCONNECT_COPILOT"
      | "END_ALL_HUB_SESSIONS"
      | "REVOKE_ADMINISTRATOR"
    targets: Array<{
      login: string | null
      membershipId: string
      name: string | null
      provider: string | null
    }>
    verifiedAt: Date
  } | null>
  list(input: {
    before?: { createdAt: Date; membershipId: string }
    limit?: number
  }): Promise<unknown>
  listSecurityAudits(input: {
    before?: { createdAt: Date; id: string }
    limit?: number
  }): Promise<SecurityAuditListResult>
  search(input: { limit?: number; query: string }): Promise<unknown>
  start: Partial<Record<"entra" | "github" | "local", StartAdministratorAuthorizationDependencies>>
}

export interface SessionRevocationRouteDependencies {
  applicationOrigin: string
  cancel(input: { authorizationId: string; hubSessionId: string }): Promise<boolean>
  continue(input: { authorizationId: string; hubSessionId: string }): Promise<{
    cancelledAuthorizationCount: number
    endedSessionCount: number
    revision: number
  }>
  findSession: AdministratorRouteDependencies["findSession"]
  getAuthorization: AdministratorRouteDependencies["getAuthorization"]
  getStatus(): Promise<{
    activeSessionCount: number
    pendingAuthenticationCount: number
    pendingSensitiveAuthorizationCount: number
    revision: number
  } | null>
  secureCookie: boolean
  start: AdministratorRouteDependencies["start"]
}
