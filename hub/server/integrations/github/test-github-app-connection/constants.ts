/**
 * Installation permissions Hub needs. Keep in sync with the setup page's App requirements; a test
 * compares them.
 */
export const requiredInstallationPermissions = [
  { key: "actions", label: "Actions", access: "read" },
  { key: "contents", label: "Contents", access: "write" },
  { key: "pull_requests", label: "Pull requests", access: "write" },
] as const

/** Only organization installations can grant and need member access. */
export const requiredOrganizationPermissions = [
  { key: "members", label: "Members", access: "read" },
] as const

export const permissionRank: Record<string, number> = { read: 1, write: 2, admin: 3 }
