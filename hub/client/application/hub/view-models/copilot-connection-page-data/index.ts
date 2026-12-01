import type { CopilotConnectionPageData } from "@pages/copilot-connection-page/types"
import type { CopilotConnectionStatus } from "@application/hub/copilot-connection-contracts/types"
import type { HubAdministrationWorkspaceData } from "@features/hub-administration-workspace/types"

export function copilotConnectionPageData(
  workspace: HubAdministrationWorkspaceData,
  status: CopilotConnectionStatus,
): CopilotConnectionPageData {
  const verification =
    "Hub checks your live administrator session again after Copilot answers, before saving the change."
  const reviewCommentConsent =
    "If deployment-wide review-comment consent is enabled, connecting or checking Copilot records your consent to learn from comments in every repository. Repository administrators can turn this off for their repository."
  return {
    administrationWorkspace: workspace,
    heading: "Copilot",
    description:
      "A Hub administrator connects Copilot once for this deployment. The operator-provided credential stays outside the database.",
    auditLabel: "Security audit",
    auditPath: "/settings/audit?scope=hub",
    repositoriesLabel: "Home",
    repositoriesPath: "/",
    signOutLabel: "Sign out",
    signOutPath: "/api/auth/session/sign-out",
    authenticityToken: "",
    notice: null,
    alert: null,
    emptyLabel: "Learnings stays off until a Hub administrator connects Copilot.",
    accessDenied: false,
    connected: status.connected,
    statusLabel: status.connected ? "Copilot is connected" : "Copilot is not connected",
    submitPath: "/settings/copilot",
    credentialLabel: status.configured
      ? null
      : "Configure a Copilot credential provider before connecting. Production deployments can use a GitHub App installation; simple deployments can explicitly select ambient CLI authentication or the environment-token provider.",
    connectedBy: status.connectedBy
      ? `${status.connectedBy.login ? `@${status.connectedBy.login}` : "A Hub administrator"} connected Copilot. Membership ${status.connectedBy.membershipId}.`
      : undefined,
    usageLabel: status.credentialIdentity
      ? `Copilot usage is billed to the ${status.credentialIdentity.organization} organization through GitHub App ${status.credentialIdentity.appId}. Organization model policy, budget, and installation revocation continue to apply.`
      : undefined,
    verifiedLabel: status.verifiedAt
      ? `Copilot last answered on ${new Date(status.verifiedAt).toISOString()}.`
      : undefined,
    refusedLabel: status.refusedAt
      ? `Copilot refused the configured credential on ${new Date(status.refusedAt).toISOString()}.`
      : null,
    connect: !status.configured
      ? null
      : {
          label: status.connected
            ? "Check Copilot connection"
            : status.verifiedAt
              ? "Check and connect Copilot"
              : "Connect Copilot",
          consequence: status.credentialIdentity
            ? `Hub asks Copilot to verify a fresh credential for the ${status.credentialIdentity.organization} organization through GitHub App ${status.credentialIdentity.appId}. Later learning runs may send review comment text without reviewer identity. The organization's Copilot model policy, budget, and App installation revocation continue to apply. ${reviewCommentConsent}`
            : `Hub asks Copilot to verify the configured credential. Later learning runs may send review comment text without reviewer identity. The available local providers attribute usage to the signed-in account or user-token identity. ${reviewCommentConsent}`,
          confirmLabel:
            "I understand this review-comment consent behavior and confirm connecting or checking Copilot for this Hub.",
          verification,
        },
    disconnect: status.savedConnection
      ? {
          label: "Disconnect Copilot",
          consequence:
            "Hub stops new Copilot-backed learning work. Existing learning stores and decisions remain unchanged.",
          confirmLabel: "I understand and confirm disconnecting Copilot for this Hub.",
          verification,
        }
      : undefined,
  }
}
