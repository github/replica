import type { SharingSettingsPageData } from "@pages/sharing-settings-page/types"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import type { ProductSharingSettings } from "@application/hub/product-contracts/types"

import { hubWorkspace } from "../hub-workspace"
import { resourcePath } from "../resource-path"

export function productSharingSettingsData(
  workspace: WorkspaceResponse,
  response: ProductSharingSettings,
  search: URLSearchParams,
): SharingSettingsPageData {
  const capabilities = workspace.capabilities
    ? {
        ...workspace.capabilities,
        administerHub: workspace.capabilities.administerHub && response.canAdminister,
      }
    : undefined
  const navigation = hubWorkspace({ ...workspace, capabilities }, search, "sharing")
  const sharingPath = resourcePath("/settings/sharing", {
    repositoryId: navigation.repository?.selectedRepositoryId ?? null,
  })
  const common = {
    heading: "Public sharing",
    description:
      "Control anonymous access to shared prototype Builds. This setting does not grant repository access.",
    auditLabel: "Security audit",
    auditPath: navigation.securityAuditPath ?? null,
    sharingSettingsLabel: "Public sharing",
    sharingSettingsPath: sharingPath,
    repositoriesLabel: "Repositories",
    repositoriesPath: "/repositories",
    signOutLabel: "Sign out",
    signOutPath: "/api/auth/session/sign-out",
    notice: null,
    alert: null,
  }
  if (!response.canAdminister) {
    return {
      ...common,
      accessDenied: true,
      authenticatedWorkspace: navigation,
      emptyLabel: "Only Hub administrators can view or change deployment sharing settings.",
    }
  }
  return {
    ...common,
    administrationWorkspace: { ...navigation, selectedSection: "sharing" },
    accessDenied: false,
    emptyLabel:
      "No public access is permitted until a Hub administrator explicitly enables sharing.",
    statusLabel: response.enabled ? "Public sharing is enabled" : "Public sharing is disabled",
    operation: response.enabled ? "disable" : "enable",
    submitPath: sharingPath,
    submitLabel: response.enabled ? "Disable public sharing" : "Enable public sharing",
    consequence: response.enabled
      ? "All existing share links will be permanently revoked, including open previews and pending handoffs. Enabling later permits new links only."
      : "Anyone with a new share link can view its fixed Build without signing in. Previously revoked links stay revoked.",
    confirmLabel: "I understand and confirm this deployment-wide change.",
    verification:
      "Hub checks your current administrator session again before applying this deployment-wide change.",
    ...(response.deploymentControlled
      ? {
          deploymentLabel:
            "This Hub's deployment turns public sharing on or off. Hub administrators choose whether public links need a password.",
        }
      : {}),
    ...(response.passwordRequirement
      ? { passwordRequirement: passwordRequirementData(response.passwordRequirement) }
      : {}),
  }
}

function passwordRequirementData(requirement: "required" | "optional") {
  const required = requirement === "required"
  return {
    heading: "Public link passwords",
    statusLabel: required
      ? "Public links need a password."
      : "Public links can be created without a password.",
    description:
      "Hub fills in a generated password for each new link. A password must have at least 16 characters.",
    operation: required ? ("allow_optional_passwords" as const) : ("require_passwords" as const),
    submitLabel: required ? "Allow links without a password" : "Require passwords",
    consequence: required
      ? "People can then create public links without a password and remove passwords from existing links. Existing links without a password open again. Anyone with such a link can open it."
      : "Existing links without a password stop opening until their owners add one. Their data is kept, and allowing links without a password later reopens them.",
    confirmLabel: "I understand and confirm this deployment-wide change.",
  }
}
